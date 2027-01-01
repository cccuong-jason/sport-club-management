#!/bin/sh
# Entry point of the worker image (ADR 0042). The first argument picks the program; the rest
# are passed on. TypeScript runs through tsx, a production dependency of the worker.
#   worker (default)      the long-running worker: queues and scheduler
#   crawl ...             the crawl CLI, e.g. crawl --area hcmc-district-7 --source osm --dry-run
#   coverage ...          the crawl coverage report CLI
#   judge ...             one LLM judge run now, e.g. judge --limit 50 --area ha-noi
#   migrate               bootstrap roles and extensions, then apply migrations (idempotent)
#   db-check              report missing extensions, roles and migrations (exit 1 on a problem)
#   db-bootstrap ...      grant roles to service logins (docs/engineering/deployment.md)
#   staff ...             ops portal staff roles, e.g. staff grant --email a@b.vn --role admin
#   external-games ...    games from other sites: external-games on | off | status
#   browser-check         launch the bundled Chromium once and exit
#   anything else         run as a command (node, sh, ...)
set -eu

cd /repo/apps/worker
cmd="${1:-worker}"
[ "$#" -gt 0 ] && shift

run_ts() {
  exec node --import tsx "$@"
}

case "$cmd" in
  worker) run_ts src/main.ts "$@" ;;
  crawl) run_ts src/crawl.ts "$@" ;;
  coverage) run_ts src/coverage-main.ts "$@" ;;
  judge) run_ts src/judge.ts "$@" ;;
  migrate) run_ts /repo/packages/core/scripts/migrate.ts "$@" ;;
  db-check) run_ts /repo/packages/core/scripts/db-check.ts "$@" ;;
  db-bootstrap) run_ts /repo/packages/core/scripts/db-bootstrap.ts "$@" ;;
  staff) run_ts /repo/packages/core/scripts/staff.ts "$@" ;;
  external-games) run_ts /repo/packages/core/scripts/external-games.ts "$@" ;;
  browser-check)
    exec node --input-type=module -e "
      const { chromium } = await import('playwright-core')
      const browser = await chromium.launch()
      const version = browser.version()
      const page = await browser.newPage()
      await page.setContent('<p id=ok>ok</p>')
      const text = await page.textContent('#ok')
      await browser.close()
      if (text !== 'ok') process.exit(1)
      console.log(JSON.stringify({ event: 'browser_check', chromium: version }))
    "
    ;;
  *) exec "$cmd" "$@" ;;
esac
