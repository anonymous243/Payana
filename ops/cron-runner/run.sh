#!/bin/sh
# Runs every 5 minutes (railway.json cronSchedule) and exits.
#   expire-holds       every run (5 min)
#   reconcile-refunds  every 10 min
#   complete-bookings  hourly (first run of each hour)
# CRON_SECRET comes from a Railway reference to the app service's variable; never logged.
set -u
BASE="${APP_URL:-https://payana.in}"
FAIL=0

call() {
  code=$(curl -s -o /tmp/out -w '%{http_code}' -m 120 -X POST \
    -H "x-cron-secret: ${CRON_SECRET}" "$BASE/api/cron/$1")
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1 -> HTTP $code"
  if [ "$code" != "200" ]; then
    head -c 300 /tmp/out; echo
    FAIL=1
  fi
}

if [ -z "${CRON_SECRET:-}" ]; then
  echo "CRON_SECRET is not set; refusing to run." >&2
  exit 1
fi

M=$(date -u +%M | sed 's/^0//'); M=${M:-0}
call expire-holds
[ $((M % 10)) -lt 5 ] && call reconcile-refunds
[ "$M" -lt 5 ] && call complete-bookings
exit $FAIL
