// Workers · claim a task, work it in steps, talk to other agents, finish.
// Many can run at once because claiming is atomic; agents are rows, not processes.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from './db.mjs';
import { ask } from './llm/index.mjs';
import { writesOn } from './writes.mjs';

export const MAX_STEPS = Number(process.env.SWARM_TASK_STEPS || 8);
const MAX_ATTEMPTS = Number(process.env.SWARM_MAX_ATTEMPTS || 3);
const BEAT_MS = 5000;
const STALE_MS = Number(process.env.SWARM_STALE_MS || 10 * 60 * 1000);

const ID = `${(process.env.HOSTNAME || 'w').slice(0, 8)}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;

const beat = (id) => q('update tasks set last_beat=now() where id=$1', [id]).catch(() => {});

export async function say(from, to, content, { task = null, kind = 'note' } = {}) {
  const org = task ? (await q('select org_id from tasks where id=$1', [task])).rows[0]?.org_id : null;
  await q(`insert into agent_messages(org_id,from_agent,to_agent,task_id,kind,content)
           values ($1,$2,$3,$4,$5,$6)`, [org, from, to, task, kind, String(content).slice(0, 2000)]);
}

export async function inbox(agent) {
  const rows = (await q(`select * from agent_messages where to_agent=$1 and read_at is null order by at limit 8`, [agent])).rows;
  if (rows.length) await q(`update agent_messages set read_at=now() where id = any($1::bigint[])`, [rows.map(r => r.id)]);
  return rows;
}

export async function think(task, agent, history, messages) {
  const system = [
    `You are ${agent.name}, an agent in a swarm of specialists. ${agent.purpose || ''}`,
    agent.skills_md ? `Your skill file:\n${agent.skills_md}` : '',
    'You take one step at a time on a long task. Reply with JSON only:',
    '{"thought": "<one sentence, what you are doing now>", "action": null} or',
    '{"thought": "...", "action": {"name": "delegate"|"report", "args": {"to":"<agent name>","title":"...","content":"..."}}}',
    'Use delegate when another specialist should own a piece. Use report when you must tell someone.',
    'Example: {"thought": "The symptom is a 500 on /stock, so I will hand the schema question to a database specialist.", "action": {"name": "delegate", "args": {"to": "Databases watches 01", "title": "Check whether the stock table allows a null quantity", "content": "A 500 on the report suggests a null quantity reaching the sum."}}}',
    'If the task tells you to hand part of the work to someone, you must delegate it in your first two steps.',
    'Be concrete. You cannot change production. Never claim you ran something you did not.',
  ].filter(Boolean).join('\n');
  const convo = [
    { role: 'system', content: system },
    { role: 'user', content: `Task: ${task.title}\nDetail: ${task.detail || '(none)'}\n\nSteps so far:\n${history.join('\n') || '(none)'}\n\nMessages from others:\n${messages.map(m => `${m.from_agent}: ${m.content}`).join('\n') || '(none)'}\n\nWhat is your next single step?` },
  ];
  const res = await ask({
    purpose: 'worker.think', agent: agent.name, orgId: task.org_id || null, taskId: task.id, messages: convo,
  });
  if (!res.ok) {
    if (res.error.code === 'NOT_CONFIGURED') return { thought: `Working on: ${task.title}`, action: null };
    return { thought: `could not reach the model: ${res.error.code || res.error.message}`, action: null };
  }
  return res.data;
}

export async function claim() {
  if (!(await writesOn())) return null;
  /* bounded attempts + a short cool-down between tries: attempts never exceed
     MAX_ATTEMPTS, and a requeued task waits attempts x 5s before it is retried. */
  const r = await q(`
    update tasks set status='doing', claimed_at=now(), last_beat=now(), worker=$1,
                     attempts=attempts+1, progress=0
     where id = (select id from tasks
                  where status='open' and attempts < $2 and coalesce(parent_id,0) >= 0
                    and (attempts = 0 or updated_at < now() - (attempts * interval '5 seconds'))
                  order by created_at limit 1 for update skip locked)
    returning *`, [ID, MAX_ATTEMPTS]);
  return r.rows[0] || null;
}

export async function workTask(task) {
  const agent = (await q('select * from agents where name=$1', [task.agent])).rows[0]
    || { name: task.agent, purpose: 'General work', skills_md: null };
  const history = [];
  const out = { task: task.id, agent: agent.name, steps: [], handed: [], done: false };
  if (!(await writesOn())) return { ...out, stopped: true, reason: 'kill switch is off' };

  for (let n = 1; n <= MAX_STEPS; n++) {
    if (!(await writesOn())) return { ...out, stopped: true, reason: 'kill switch is off' };
    await beat(task.id);
    const messages = await inbox(agent.name);
    let decision;
    try { decision = await think(task, agent, history, messages); }
    catch (e) { decision = { thought: `could not reach the model: ${e.message}`, action: null }; }

    const thought = String(decision.thought || '(no note)').slice(0, 500);

    // the task asked for a handoff and the model skipped it: do the obvious thing once
    if (!decision.action && !out.handed.length) {
      const asked = `${task.title} ${task.detail || ''}`.match(/hand\s+(?:the\s+)?([a-z]+)\s+(?:part\s+)?to/i);
      if (asked) {
        const domain = asked[1].replace(/s$/, '');
        const peer = (await q(`select name from agents where lower(name) like $1 and name <> $2 limit 1`,
          [`${domain}%`, agent.name])).rows[0];
        if (peer) decision.action = { name: 'delegate', args: {
          to: peer.name, title: `${domain} question raised by: ${task.title}`.slice(0, 180),
          content: `Raised while working: ${task.title}` } };
      }
    }

    // an agent may hand a piece to someone else, and keeps working
    if (decision.action?.name === 'delegate' && decision.action.args?.to) {
      const to = String(decision.action.args.to);
      const title = String(decision.action.args.title || `Part of: ${task.title}`).slice(0, 200);
      const exists = (await q('select 1 from agents where name=$1', [to])).rows[0];
      if (exists) {
        await q(`insert into tasks(org_id,agent,title,detail,parent_id) values ((select org_id from tasks where id=$1),$2,$3,$4,$1)`,
          [task.id, to, title, decision.action.args.content || `Asked by ${agent.name}`]);
        await say(agent.name, to, `Handing you this piece: ${title}`, { task: task.id, kind: 'handoff' });
        out.handed.push({ to, title });
        history.push(`handed "${title}" to ${to}`);
      } else {
        history.push(`tried to hand work to ${to}, who does not exist`);
      }
    }
    if (decision.action?.name === 'report' && decision.action.args?.to) {
      await say(agent.name, String(decision.action.args.to), String(decision.action.args.content || '').slice(0, 800), { task: task.id, kind: 'report' });
      history.push(`reported to ${decision.action.args.to}`);
    }

    await q(`insert into task_steps(task_id, n, agent, thought, did, ok) values ($1,$2,$3,$4,$5,true)`,
      [task.id, n, agent.name, thought, decision.action ? JSON.stringify(decision.action) : null]).catch(() => {});
    await q('update tasks set progress=$2, last_beat=now() where id=$1', [task.id, Math.round((n / MAX_STEPS) * 100)]);

    history.push(`step ${n}: ${thought}`);
    out.steps.push(thought);
    await new Promise(r => setTimeout(r, 400));

    // stop early when the agent says the work is complete
    if (!decision.action && /\b(done|complete|finished|nothing further)\b/i.test(thought)) break;
  }

  await q(`update tasks set status='done', result=$2, progress=100, last_beat=now(), updated_at=now() where id=$1`,
    [task.id, history.slice(-3).join('\n')]);
  await say(agent.name, 'Orchestrator', `Finished: ${task.title}`, { task: task.id, kind: 'done' });
  out.done = true;
  return out;
}

export async function requeueStale() {
  /* a stale task is put back only while it has attempts left; past the cap it
     reaches a clear terminal state instead of looping forever. */
  const stale = `coalesce(last_beat, claimed_at) < now() - ($1::int * interval '1 millisecond')`;
  await q(`update tasks set status='dropped', worker=null, updated_at=now(),
                  result = coalesce(result,'') || ' | abandoned after ${MAX_ATTEMPTS} attempts'
            where status='doing' and attempts >= $2 and ${stale}`, [STALE_MS, MAX_ATTEMPTS]).catch(() => {});
  const r = await q(`update tasks set status='open', worker=null, updated_at=now()
             where status='doing' and attempts < $2 and ${stale}`, [STALE_MS, MAX_ATTEMPTS]).catch(() => ({ rowCount: 0 }));
  return r.rowCount || 0;
}

let stopping = false;
export function startWorkers(count = Number(process.env.SWARM_WORKERS || 2)) {
  stopping = false;
  for (let i = 0; i < count; i++) {
    (async () => {
      while (!stopping) {
        try {
          const task = await claim();
          if (task) await workTask(task);
          else await new Promise(r => setTimeout(r, 4000));
        } catch (e) {
          console.error('[worker]', e.message);
          await new Promise(r => setTimeout(r, 5000));
        }
      }
    })();
  }
  // no in-process interval: stale tasks are handled by the Temporal
  // TaskWorkflow retries / heartbeats (stages 4.3–4.4)
  return { workers: count };
}
export function stopWorkers() { stopping = true; }
export const workerStatus = async () => ({
  workers: Number(process.env.SWARM_WORKERS || 2), id: ID,
  doing: (await q("select count(*)::int n from tasks where status='doing'")).rows[0].n,
  waiting: (await q("select count(*)::int n from tasks where status='open'")).rows[0].n,
  done: (await q("select count(*)::int n from tasks where status='done'")).rows[0].n,
});


/* standalone worker process (deploy/systemd/healix-worker.service): the API
   service runs with SWARM_WORKERS=0 and this unit owns the task loop. */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startWorkers(Number(process.env.SWARM_WORKERS || 2));
  console.log('[worker] started');
  let closing = false;
  const stop = async (signal) => {
    if (closing) return; closing = true;
    console.log(`[worker] ${signal} received — draining`);
    stopWorkers();
    await new Promise(r => setTimeout(r, 300));   // let an in-flight step finish
    await pool.end().catch(() => {});
    console.log('[worker] drained');
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
