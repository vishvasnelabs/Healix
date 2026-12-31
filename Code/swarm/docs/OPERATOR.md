# Operator runbook

## Morning (two minutes)

1. Open the console. Green dots and an empty incident list means nothing needs you.
2. Read any incident in the room before reading logs. If the evidence does not let
   you disagree with the conclusion, the room is broken — fix that first.
3. Check the rehearsal list: a `rolled_back` row is the system working, not failing.

## When something is wrong

**Press the kill switch first.** `/api/swarm/writes {"on":false}` or the button in
the header. Investigate second. There is no penalty for a false alarm.

### R1 · Strange patches
1. Kill switch on.
2. Read the last twenty steps on the incident, in order.
3. Check Warden findings on the most recent patch.
4. Retire the agent that produced the bad step (`update agents set status='retired'`).
5. Record it in the incident. Do not delete it.

### R2 · Deploy stuck in building
1. Check the advisory lock; a killed run leaves it.
2. Release it only when no build is alive.
3. Re-run; the manifest is idempotent.
4. Two failures → mark the incident needs_human.

### R3 · Rollback failed
1. Deploy the last known-good sha from the manifest by hand.
2. Verify health on every check.
3. Mark the patch abandoned, annotate why.
4. Open a follow-up incident for the rollback mechanism itself.

### R4 · Cost climbing faster than incidents
1. Break cost down by agent (`/api/reports/cost`).
2. Check step counts per incident against the ceiling.
3. Raise the confidence floor for that fault class.

### R5 · Ledger restore
1. Stop the service.
2. Restore the latest dump into a fresh database.
3. Integrity check: incidents, steps, latest SLO sample.
4. Start; confirm the board renders and the probe loop resumes without duplicates.

## Weekly

- Read the SLA report (`/api/reports/sla?days=7`).
- Challenge one diagnosis that looked wrong.
- Re-run the drill suites: `node scripts/acceptance-*.mjs`.
- Look at the roster: anything on probation that should be retired, anything
  retired that should be reinstated.

## Handover

Folder, not a conversation: this file, `QUICKSTART.md`, the policy file, the
subject manifests, the pilot report, and the last thirty days of incidents
exported as one file.
