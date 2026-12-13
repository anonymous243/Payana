#!/usr/bin/env bash
# Payana Cron Execution Utility for Railway / External Schedulers
# Usage: ./scripts/run-cron.sh <expire-holds|reconcile-refunds>
set -euo pipefail

ROUTE="${1:-expire-holds}"
APP_URL="${NEXT_PUBLIC_APP_URL:-https://payana.in}"

if [ -z "${CRON_SECRET:-}" ]; then
  echo "Error: CRON_SECRET environment variable is required." >&2
  exit 1
fi

echo "Invoking https://${APP_URL#https://}/api/cron/${ROUTE} via authenticated header..."
curl -fsS -X POST "${APP_URL}/api/cron/${ROUTE}" \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  -H "Content-Type: application/json"
echo ""

