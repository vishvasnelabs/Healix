# Swarm quickstart

Swarm watches a system, works out what broke, writes a fix, proves it on a
rehearsal machine, and opens a pull request. It cannot merge, and it cannot
release.

## 1. Watch something (two minutes)

```bash
curl -X POST https://swarm.example.com/api/subjects \
  -H 'content-type: application/json' \
  -d '{
    "slug": "billing-api",
    "name": "Billing API",
    "health_url": "https://billing.example.com/health",
    "expect_marker": "ok",
    "tier": "T0"
  }'
```

The first probe runs within a minute. A failing check opens one incident — not
one per probe.

## 2. Give it a repository (T1)

```bash
curl -X POST .../api/subjects \
  -d '{"slug":"billing-api","repo":"acme/billing","tier":"T1", ...}'
```

Then index it once:

```bash
curl -X POST '.../api/index?subject=billing-api'
```

Diagnosis now names a file, a symbol and the commit that last touched it.

## 3. Give it a rehearsal machine (T2)

Add a `deploy` block to the subject:

```json
"deploy": {
  "target_dir": "/srv/rehearsal/billing",
  "unit": "billing-stage.service",
  "env_file": "/srv/rehearsal/billing.env",
  "entry": "src/server.js",
  "port": 3401,
  "health": "http://127.0.0.1:3401/health",
  "marker": "ok",
  "replay": ["/", "/api/orders"]
}
```

Every patch is then deployed there, replayed, and rolled back automatically if a
path regresses.

## 4. Keys and webhooks

```bash
curl -X POST .../api/keys -d '{"name":"ci","scopes":["read"]}'      # shown once
curl -X POST .../api/hooks -d '{"url":"https://example.com/hook"}'   # secret shown once
```

Deliveries are signed with `x-swarm-signature: sha256=<hmac>`. Verify against the
raw body before trusting it.

## 5. The kill switch

```bash
curl -X POST .../api/swarm/writes -d '{"on":false}'
```

Stops every branch, deploy and outbound call within one probe interval. It
survives a restart.

## What it will never do

Touch sign-in, billing, migrations, secrets or tenancy. Send anything outward on
its own authority. Merge a pull request. Release to production.
