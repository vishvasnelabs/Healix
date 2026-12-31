# HEALIX — Architecture Reference (2026-12-26, v1.0)

Source-verified architecture documentation for **HEALIX** (technical codebase name **swarm**).
Built from the source snapshot in `../Code/swarm` (HEALIX-source-2026-12-26.zip).

## Read this first

| File | What it is |
|---|---|
| `HEALIX-Architecture-2026-12-26.html` | The full architecture book — dark, self-contained, 12 SVG diagrams + explanations + appendices. Open in any browser. |
| `HEALIX-Architecture-2026-12-26.pdf` | Print / presentation export of the same book (16.67in × 17.4in pages, one section per page). |
| `diagrams/NN-*.svg` | Editable vector sources for every diagram (Inkscape, Figma, Illustrator, browser). Same graphics inlined in the HTML. |
| `tools/build.py` | Regenerates all SVGs + HTML from Python (single command, no dependencies). |
| `tools/svgkit.py`, `tools/diagrams_*.py` | Drawing primitives and the 12 diagram definitions (coordinates + labels). |
| `mermaid/` | Text-diagram mirrors of the main views for quick edits on GitHub / mermaid.live. |
| `poster/HEALIX-System-Architecture-2026-12-26.{svg,html,png,pdf}` | **Reference-style light poster** (2400 × 1680, one sheet): 12 pastel band panels A–L, key grid, red trust-band controls, micro-footer — modelled on the supplied "System architecture" reference sheet. Editable SVG + PNG 4800 × 3360 + 1-page PDF 25 × 17.5 in. |
| `tools/build_poster.py` | Regenerates the reference-style poster (SVG + HTML wrapper). |

Rebuild the poster:

```sh
cd ~/Desktop/HEALIX_2026-12-26/Architecture/tools && python3 build_poster.py
cd ../poster && "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --force-device-scale-factor=2 --window-size=2400,1680 \
  --screenshot="$PWD/HEALIX-System-Architecture-2026-12-26.png" \
  "file://$PWD/HEALIX-System-Architecture-2026-12-26.html"
```

Poster bands: **A** clients & entry points · **B** HTTP API & request path · **C** detection & telemetry · **D** diagnosis & patch pipeline · **E** delivery, approvals & production · **F** orchestration, autonomy & workers · **G** agent roster · **H** data & stores (PostgreSQL) · **I** config & defaults · **J** external integrations & host tools · **K** deployment & environments · **L** trust boundaries & security controls.

Regenerate all outputs:

```sh
cd ~/Desktop/HEALIX_2026-12-26/Architecture/tools && python3 build.py
```

Rebuild the PDF (Chrome headless):

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --print-to-pdf="$HOME/Desktop/HEALIX_2026-12-26/Architecture/HEALIX-Architecture-2026-12-26.pdf" \
  --no-pdf-header-footer "file://$HOME/Desktop/HEALIX_2026-12-26/Architecture/HEALIX-Architecture-2026-12-26.html"
```

## Diagram index

| # | File | Title |
|---|---|---|
| 01 | `diagrams/01-system-overview.svg` | Overall system architecture — monolith, loops, agents, DB, external integrations |
| 02 | `diagrams/02-agent-architecture.svg` | AI agent architecture — 9 agents, Orchestrator, factory, shared ledger |
| 03 | `diagrams/03-backend-modules.svg` | Backend architecture — 28 modules with actual import lists |
| 04 | `diagrams/04-runtime-processes.svg` | Runtime process model — HTTP path, Sentinel, workers, Autopilot in one PID |
| 05 | `diagrams/05-database-er.svg` | Database ER diagram — all 26 tables and their FKs |
| 06 | `diagrams/06-data-flows.svg` | Data write flows — writer × table-group matrix |
| 07 | `diagrams/07-incident-lifecycle.svg` | End-to-end workflow flowchart — detect → promote / rollback |
| 08 | `diagrams/08-lifecycle-sequence.svg` | Lifecycle sequence diagram — 13 lifelines, numbered messages with DB writes |
| 09 | `diagrams/09-deployment-topology.svg` | Deployment architecture — local Mac stack, documented host, targets |
| 10 | `diagrams/10-security-architecture.svg` | Security architecture — perimeter, tenancy, gates, kill switch, audit + gaps |
| 11 | `diagrams/11-auth-request-flow.svg` | Request authorisation flow — basicOk → contextFor → scope |
| 12 | `diagrams/12-api-surface.svg` | API surface map — all route groups and console pages |

## Accuracy notes

- Read from the actual source: `Code/swarm/src/*.mjs`, `db/schema.sql`, `db/migrations/001–013`, `public/*.html`, `docs/*`.
- Verified against the live local instance (PostgreSQL 19 + Node monolith on 127.0.0.1:3300, 2026-12-26):
  - 26 tables (the brief said 24 — the schema has 26), 21 FK constraints, 15 console pages, 28 modules, 9 seeded agents.
  - `GET /api/health` ok; `POST /api/probe` 3/3 subjects healthy; all console pages rendered without JS errors.
  - `acceptance-signals.mjs`: 11 passed / 1 failed (journalctl unavailable on macOS); `acceptance-product.mjs`: 14 passed / 0 failed.
- Labelled as implemented / needs config / partial / gap / documented-only throughout; see the "Implementation status" page in the HTML.
- Bugs in the archive fixed locally before docs were finalised: seed + connect + drills/acceptance `org_id` inserts, and the scrubbed `Bearer ${MODEL_KEY()}` interpolation in `worker.mjs`.
- Colour system: cyan = frontend/console, emerald = backend, blue = AI agent, violet = PostgreSQL, amber = external/decision, rose = security/gate/stop, slate = host tools.
