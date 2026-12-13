# Payana cron runner

Railway cron service (`payana-cron`) that POSTs to the app's job endpoints with the
`x-cron-secret` header. Schedule: every 5 minutes (`railway.json`).

| Job | Frequency |
|---|---|
| `/api/cron/expire-holds` | every 5 min |
| `/api/cron/reconcile-refunds` | every 10 min |
| `/api/cron/complete-bookings` | hourly |

Variables on the `payana-cron` service:
- `CRON_SECRET=${{payana.CRON_SECRET}}` (Railway reference; never copy the value)
- `APP_URL=https://payana.in`

Deploy: from the repo root folder that is linked to the Railway project,
`railway up ops/cron-runner --service payana-cron --path-as-root`.
Each job writes a heartbeat to `cron_runs`; `/admin/health` flags stale jobs.
