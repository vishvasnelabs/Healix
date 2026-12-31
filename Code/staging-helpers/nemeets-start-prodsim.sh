#!/bin/sh
set -e
BASE="$HOME/Desktop/HEALIX_2026-12-26/Staging"
set -a; . "$BASE/nemeets-staging.env"; set +a
cd "$BASE/Nemeets_ProdSim_2026-12-29/Code/backend"
exec "$BASE/Nemeets_Backend_Staging_2026-12-29/Code/backend/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8001
