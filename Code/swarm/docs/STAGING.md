# Staging

A rehearsal target is either a **local process** (a laptop) or a **systemd unit** (a server).
The manifest says which with `target`.

Orilee's rehearsal machine lives on the same host as the product, for now.

## Local target

```json
{ "target": "local", "target_dir": "~/.swarm/stage/orders-fixture",
  "start_cmd": "node src/server.mjs", "port": 3410,
  "health": "http://127.0.0.1:3410/health", "marker": "ok",
  "replay": ["/orders", "/report", "/version"] }
```

`src/supervisor.mjs` starts the build in its own process group, records the pid under
`SWARM_STATE_DIR/processes/<slug>.json`, waits for the port, and stops it before a
replacement starts. Rollback restores the previous directory and restarts it.
Nothing needs root and nothing needs an init system.

## What exists on PA

| Piece | Where |
|---|---|
| Tree | `/home/ubuntu/rehearsal/orilee` — source copy, `node_modules` and `.next` symlinked to the live build |
| Env | `/home/ubuntu/rehearsal/orilee.env` (600) — live `.env` with `DATABASE_URL` → `orilee_staging`, `PORT=3400`, dev auth off |
| Unit | `swarm-orilee-stage.service` — `next start -p 3400 -H 127.0.0.1`, `MemoryMax=420M`, `Restart=no` |
| Database | `orilee_staging`, cloned from `orilee`, then scrambled |
| Manifest | `subjects.deploy` for `slug='orilee'` |

Measured: 124 MB resident, `/login` 200 in ~100 ms, `/api/session` 401.

## What was scrambled

`people.name`, `users.email`, `users.name`, `invitations.email` and `invitations.token`
are replaced with `@example.invalid` pseudonyms; every invitation is expired.
Verified: zero real emails remain in those tables. Work items, goals and tasks are
kept — the point is realistic data, not empty data.

## What this machine can and cannot do

`free -m` reports ~1.6 GB available. A production build of this monorepo needs
about 2.5 GB. So the rehearsal **deploys a prebuilt tree** (`source.type = "copy"`,
with `link_next`), and `herald` **refuses to build** rather than attempting one:

```
refusing to build: 1608 MB available, 2560 MB required (heap 2048 MB)
```

That means staging proves **deploy, health-gate, canary and rollback** on the real
product. It cannot prove a *compiled* change. To close that gap, build in CI and
have herald fetch the artefact instead of a tarball of source.

## Proven on the real product

| Drill | Result |
|---|---|
| Deploy current `main` | `deployed`, health 1893 ms, canary clean on `/login`, `/`, `/api/session` |
| Manual rollback | `rolled_back` in **2 s**, health 200 afterwards |
| Canary contradiction (`/api/session` expected 200, got 401) | `rolled_back` in **15 s**, staging serving again |
| Live product throughout | `200` on `:3200`, never restarted |

## Rules

- The staging database is disposable. Re-clone and re-scramble whenever it drifts.
- Never point the staging env at the production database: check
  `grep DATABASE_URL /home/ubuntu/rehearsal/orilee.env` before a deploy.
- Keep the cap at 420 MB. The host has ~1.6 GB free and the product lives there too.
