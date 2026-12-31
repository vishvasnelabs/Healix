# HEALIX — Self-Healing AI Swarm

Operator console and autonomous incident-repair platform: Node.js ESM API, PostgreSQL ledger, Temporal workflows, local observability, Firebase console authentication, evaluation suite and runbooks.

## Folder contents

- `Code/swarm — application source, migrations, tests, public console assets, scripts, deploy configs and docs`
- `Code/start-healix.sh and Code/staging-helpers — launchers used during the Mac-hosted pilot`
- `Architecture — architecture book, diagrams, poster and generator tools`
- `Documents — explainer, handover pack, operator training guide and project summary`
- `Reports — acceptance, performance, accuracy, hypercare and go-live reports`
- `Assets — supporting training assets (non-secret)`

## Sources consolidated

- `Desktop/HEALIX_2026-12-26/Code/swarm`
- `Desktop/HEALIX_2026-12-26/{Architecture,Assets,Documents,Reports}`

## Not included (kept safely in the original location)

- Staging/ runtime copies, staging databases, `.env`, pid/log files and the Nemeets staging clone (the live Nemeets backend source is under Nemeet_Mobile_2026-12-31).
- Backups/HEALIX_Local_Baseline_2026-12-30 database dumps and source archive; node_modules; local operational logs and secrets.
- Personal screen recordings and unrelated loose Desktop files.

## GitHub upload notes

- This folder is a clean copy made on 2026-12-31; the original project files were not modified, moved, or deleted.
- Secrets, credentials, private keys, local databases, model weights, caches and large binary recordings are excluded.
- Existing nested `.git` directories were not copied. Initialise a fresh repository when you are ready to upload:

```bash
cd "this project folder"
git init
git add .
git commit -m "Initial public upload"
git remote add origin <your-repository-url>
git push -u origin main
```
