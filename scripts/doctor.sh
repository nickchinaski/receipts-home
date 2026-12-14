#!/usr/bin/env bash
# Checks the whole installation and says, in plain words, what is fine and what is not.
# It changes nothing and prints no passwords or keys, so its output is safe to show to
# whoever is helping you (a friend, an AI assistant, an issue on GitHub).
#
#     ./scripts/doctor.sh
set -uo pipefail
. "$(dirname "$0")/lib.sh"

problems=0
bad() { printf '  [!!] %s\n' "$*"; problems=$((problems + 1)); }
info() { printf '       %s\n' "$*"; }

say "Receipts - check-up ($(date '+%Y-%m-%d %H:%M'))"

step "Machine"
ok "$(uname -sm), $(awk '/MemTotal/ {printf "%.1f GB memory", $2 / 1048576}' /proc/meminfo 2>/dev/null), $(df -Ph "$ROOT" | awk 'NR == 2 {print $4 " free disk"}')"
if ! find_docker; then
  bad "Docker is missing or can't be used. Run ./install.sh"
  say ""; say "1 problem found."; exit 1
fi
ok "$($DOCKER --version | cut -d, -f1)"

step "Settings"
if [ ! -f .env ]; then
  bad "there is no .env file. Run ./install.sh"
  say ""; say "1 problem found."; exit 1
fi
missing=""
for key in DB_PASSWORD ENCRYPTION_KEY SECRET_KEY APP_DB_PASS; do
  [ -n "$(env_get "$key")" ] || missing="$missing $key"
done
if [ -n "$missing" ]; then bad "empty in .env:$missing"; else ok ".env has its four secrets"; fi
info "app name: $(env_get APP_NAME), time zone: $(env_get TZ_NAME), currency sign: $(env_get CURRENCY_SYMBOL)"
info "Kakao map: $([ -n "$(env_get KAKAO_JS_KEY)" ] && echo on || echo "off (OpenStreetMap)"), Kakao shop search: $([ -n "$(env_get KAKAO_REST_KEY)" ] && echo on || echo "off (OpenStreetMap)")"

step "Parts"
running="$(dc ps --status running --format '{{.Service}}' 2>/dev/null)"
for service in db redis wrangler app; do
  if printf '%s\n' "$running" | grep -qx "$service"; then ok "$service is running"; else bad "$service is NOT running. Start everything:  $DOCKER compose up -d   (log:  $DOCKER compose logs --tail 40 $service)"; fi
done

step "Receipt Wrangler"
feature="$(curl -s -m 10 "$(wrangler_url)/api/featureConfig" 2>/dev/null || true)"
if [ -z "$feature" ]; then
  bad "no answer on $(wrangler_url)"
else
  ok "answers on $(wrangler_url)"
  case "$feature" in
    *'"aiPoweredReceipts":true'*) ok "a reader (Gemini) is set: scanning is on" ;;
    *) bad "no Gemini key yet: scanning is off. Add one:  ./scripts/setup.sh" ;;
  esac
  starter="$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin"}' "$(wrangler_url)/api/login/" 2>/dev/null || true)"
  if [ "$starter" = "200" ]; then
    bad "the starter account (admin / admin) still works. Anyone who can reach it can get in. Run now:  ./scripts/setup.sh"
  else
    ok "the starter password has been replaced"
  fi
fi

if printf '%s\n' "$running" | grep -qx db; then
  people="$(db_sql -c "select string_agg(u.display_name || case when u.is_dummy_user then ' (pays only)' else ' (' || u.username || ')' end, ', ' order by u.id) from users u" 2>/dev/null || true)"
  info "people: ${people:-none}"
  home="$(db_sql -c "select g.name || ': ' || count(m.user_id) || ' member(s)' from groups g join group_members m on m.group_id = g.id where not coalesce(g.is_all_group, false) group by g.id, g.name order by count(m.user_id) desc, g.id limit 1" 2>/dev/null || true)"
  info "household group: ${home:-none}"
  info "categories: $(db_sql -c 'select count(*) from categories' 2>/dev/null || echo '?'), receipts: $(db_sql -c 'select count(*) from receipts' 2>/dev/null || echo '?')"
  if [ "$(db_sql -c "select count(*) from prompts where name = 'Receipts app'" 2>/dev/null || echo 0)" = "0" ]; then
    bad "the reading instructions are missing. Run:  ./scripts/setup.sh"
  else
    ok "reading instructions are stored"
  fi
  failed="$(db_sql -F ' | ' -c "select to_char(started_at, 'YYYY-MM-DD HH24:MI'), left(replace(coalesce(result_description, ''), E'\n', ' '), 150) from system_tasks where type = 'QUICK_SCAN' and status = 'FAILED' and started_at > now() - interval '7 days' order by id desc limit 3" 2>/dev/null || true)"
  if [ -n "$failed" ]; then
    info "scans that failed in the last 7 days (newest first):"
    printf '%s\n' "$failed" | sed 's/^/         /'
  fi
fi

step "The app"
code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$(app_url)/api/me" 2>/dev/null || true)"
if [ "$code" = "401" ] || [ "$code" = "200" ]; then
  version="$(curl -s -m 10 "$(app_url)/" | sed -n 's/.*app\.js?v=\([0-9.]*\).*/\1/p' | head -n 1)"
  ok "answers on $(app_url) (version ${version:-?})"
else
  bad "no answer on $(app_url) (got '${code:-nothing}'). Log:  $DOCKER compose logs --tail 40 app"
fi
if printf '%s\n' "$running" | grep -qx app; then
  reads="$(dc exec -T app python -c '
import os, psycopg
try:
    with psycopg.connect(host=os.environ["DB_HOST"], dbname=os.environ["DB_NAME"], user=os.environ["DB_USER"], password=os.environ["APP_DB_PASS"], connect_timeout=5) as c:
        print("ok", c.execute("select count(*) from receipts").fetchone()[0])
except Exception as exc:
    print("failed", type(exc).__name__)
' 2>/dev/null || true)"
  case "$reads" in
    ok*) ok "the app can read the receipts database" ;;
    *) bad "the app can't read the receipts database (${reads:-no answer}). Run ./install.sh again: it repairs this." ;;
  esac
fi

step "How phones reach it"
case "$(env_get BIND_ADDRESS)" in
  ""|127.0.0.1) info "listening on this machine only (right for Tailscale)" ;;
  *) info "listening on the network: http://$(hostname -I 2>/dev/null | awk '{print $1}'):$(env_get APP_PORT)" ;;
esac
if command -v tailscale >/dev/null 2>&1; then
  served="$( (tailscale serve status 2>/dev/null || sudo -n tailscale serve status 2>/dev/null || true) | grep -E '^https://' | head -n 3)"
  if [ -n "$served" ]; then printf '%s\n' "$served" | sed 's/^/       Tailscale serves: /'; else info "Tailscale is installed but serves nothing yet:  ./scripts/https-tailscale.sh"; fi
else
  info "Tailscale is not installed (needed only for https from anywhere:  ./scripts/https-tailscale.sh)"
fi

step "Backups"
newest="$(find "${BACKUP_DIR:-$ROOT/backups}" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??_????' 2>/dev/null | sort | tail -n 1)"
if [ -n "$newest" ]; then
  info "newest: $(basename "$newest")"
else
  info "none found in ${BACKUP_DIR:-$ROOT/backups}. Make one:  ./scripts/backup.sh   (every night:  ./scripts/backup-every-night.sh)"
fi

say ""
if [ "$problems" = 0 ]; then
  say "All good."
else
  say "$problems problem(s) found: see the [!!] lines above. docs/TROUBLESHOOTING.md has more."
  exit 1
fi
