// Supervisor · runs a staged build as a local child process.
// On a server this is systemd's job; on a laptop there is no init to ask, so the
// swarm keeps its own record of what it started and stops it when it is replaced.

import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = process.env.SWARM_STATE_DIR || path.join(process.env.HOME || '.', '.swarm');

const stateFile = (slug) => path.join(ROOT, 'processes', `${slug}.json`);

async function readState(slug) {
  try { return JSON.parse(await fs.readFile(stateFile(slug), 'utf8')); }
  catch { return null; }
}

async function writeState(slug, state) {
  await fs.mkdir(path.join(ROOT, 'processes'), { recursive: true });
  await fs.writeFile(stateFile(slug), JSON.stringify(state, null, 2));
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

async function portOpen(port) {
  return new Promise((resolve) => {
    import('node:net').then(({ connect }) => {
      const s = connect({ port, host: '127.0.0.1' }, () => { s.end(); resolve(true); });
      s.on('error', () => resolve(false));
      s.setTimeout(500, () => { s.destroy(); resolve(false); });
    });
  });
}

async function waitPort(port, deadlineMs = 30000, childPid = null) {
  const until = Date.now() + deadlineMs;
  while (Date.now() < until) {
    if (childPid && !alive(childPid)) return false;
    if (await portOpen(port)) return true;
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

async function waitPortClosed(port, deadlineMs = 8000) {
  const until = Date.now() + deadlineMs;
  while (Date.now() < until) {
    if (!(await portOpen(port))) return true;
    await new Promise(r => setTimeout(r, 150));
  }
  return !(await portOpen(port));
}

async function killPortOwners(port) {
  try {
    const { execFile } = await import('node:child_process');
    const pids = await new Promise((resolve) => {
      execFile('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'], (err, out) => {
        resolve(String(out || '').split(/\s+/).filter(Boolean).map(Number).filter(Boolean));
      });
    });
    for (const pid of pids) {
      try { process.kill(pid, 'SIGTERM'); } catch {}
    }
    await new Promise(r => setTimeout(r, 500));
    for (const pid of pids) {
      if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    }
    return pids.length;
  } catch { return 0; }
}

export async function stop(slug) {
  const st = await readState(slug);
  if (!st?.pid) return { stopped: false, reason: 'nothing recorded' };
  if (alive(st.pid)) {
    try { process.kill(-st.pid, 'SIGTERM'); } catch { try { process.kill(st.pid, 'SIGTERM'); } catch {} }
    for (let i = 0; i < 30 && alive(st.pid); i++) await new Promise(r => setTimeout(r, 100));
    if (alive(st.pid)) { try { process.kill(-st.pid, 'SIGKILL'); } catch { try { process.kill(st.pid, 'SIGKILL'); } catch {} } }
  }
  // A replacement must bind the same port immediately; wait for the old listener
  // to actually disappear instead of accepting a stale TCP connection.
  if (st.port) {
    if (!(await waitPortClosed(st.port, 6000))) {
      await killPortOwners(st.port);
      await waitPortClosed(st.port, 4000);
    }
  }
  await writeState(slug, { ...st, pid: null, stoppedAt: new Date().toISOString() });
  return { stopped: true, pid: st.pid };
}

export async function start({ slug, cwd, cmd, port, env = {}, logDir }) {
  await stop(slug);
  if (port && !(await waitPortClosed(Number(port), 6000))) {
    await killPortOwners(Number(port));
    await waitPortClosed(Number(port), 4000);
  }

  const dir = logDir || path.join(ROOT, 'logs');
  await fs.mkdir(dir, { recursive: true });
  const logFile = path.join(dir, `${slug}.log`);
  const out = await fs.open(logFile, 'a');

  const child = spawn('/bin/sh', ['-c', cmd], {
    cwd,
    detached: true,                       // its own process group, so stop() is clean
    stdio: ['ignore', out.fd, out.fd],
    env: { ...process.env, ...env, PORT: String(port) },
  });
  child.unref();
  await out.close();

  let listening = await waitPort(port, Number(process.env.SWARM_PORT_WAIT_MS || 30000), child.pid);
  if (listening && !alive(child.pid)) listening = false;
  const state = {
    slug, pid: child.pid, port, cmd, cwd,
    startedAt: new Date().toISOString(), listening, logFile,
  };
  await writeState(slug, state);
  if (!listening) { await stop(slug); return { ...state, listening: false }; }
  return state;
}

export async function status(slug) {
  const st = await readState(slug);
  if (!st) return { running: false };
  return { ...st, running: Boolean(st.pid && alive(st.pid)) };
}

export async function stopAll() {
  const dir = path.join(ROOT, 'processes');
  const files = await fs.readdir(dir).catch(() => []);
  const out = [];
  for (const f of files.filter(f => f.endsWith('.json'))) out.push(await stop(f.replace('.json', '')));
  return out;
}

export const stateRoot = ROOT;
