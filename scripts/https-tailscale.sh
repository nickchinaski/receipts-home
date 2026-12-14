#!/usr/bin/env bash
# Lets your phones reach the app from anywhere, over https, through Tailscale.
# Nothing is opened to the internet: only devices signed in to your own Tailscale network get in.
#
#     ./scripts/https-tailscale.sh            do it
#     ./scripts/https-tailscale.sh --dry-run  only show what it would do
#     ./scripts/https-tailscale.sh --force    also when Tailscale already serves something else here
#
# Before running it (docs/INSTALL.md, step 4, walks through these):
#   1. a free account at https://tailscale.com and Tailscale installed on this machine and on your phones
#   2. in the Tailscale admin console, under DNS: MagicDNS on, and "HTTPS Certificates" enabled
set -euo pipefail
. "$(dirname "$0")/lib.sh"

DRY=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $arg" ;;
  esac
done

need_docker
[ -f .env ] || die "there is no .env yet. Run ./install.sh first."
command -v tailscale >/dev/null 2>&1 || die "Tailscale is not installed on this machine.
  Install it:   curl -fsSL https://tailscale.com/install.sh | sh
  Sign in:      sudo tailscale up
  Then run this script again."

APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-9090}"
WRANGLER_PORT="$(env_get WRANGLER_PORT)"; WRANGLER_PORT="${WRANGLER_PORT:-9082}"

# This machine's name inside your Tailscale network, e.g. receipts.tail1234.ts.net
status="$(sudo tailscale status --json 2>/dev/null)" || die "Tailscale isn't running. Try:  sudo tailscale up"
read -r state name < <(printf '%s' "$status" | dc --progress quiet run --rm --no-deps -T app python -c '
import json, sys
s = json.load(sys.stdin)
print(s.get("BackendState") or "-", ((s.get("Self") or {}).get("DNSName") or "-").rstrip("."))') || true
[ "${state:-}" = "Running" ] || die "Tailscale is installed but not signed in (state: ${state:-unknown}). Run:  sudo tailscale up"
case "${name:-}" in
  *.ts.net) ;;
  *) die "this machine has no Tailscale name yet. In the admin console (https://login.tailscale.com/admin/dns)
  turn on MagicDNS and enable HTTPS Certificates, then run this again." ;;
esac

# Don't take over an address Tailscale already serves for something else.
current="$(sudo tailscale serve status 2>&1 || true)"
others="$(printf '%s\n' "$current" | grep -E 'proxy ' | grep -v -E "127\.0\.0\.1:($APP_PORT|$WRANGLER_PORT)\b" || true)"
if [ -n "$others" ] && [ "$FORCE" = 0 ]; then
  say "Tailscale on this machine already serves something else:"
  printf '%s\n' "$current" | sed 's/^/    /'
  die "left untouched. If https ports 443 and 10000 are free to take over, run again with --force."
fi

run() {
  if [ "$DRY" = 1 ]; then say "  would run: $*"; else "$@"; fi
}

step "Serving over https, inside your Tailscale network only"
run sudo tailscale serve --bg --https=443 "http://127.0.0.1:$APP_PORT"
run sudo tailscale serve --bg --https=10000 "http://127.0.0.1:$WRANGLER_PORT"

if [ "$DRY" = 1 ]; then
  say "  would set in .env: COOKIE_SECURE=1, LINK_WRANGLER=https://$name:10000"
  say "  would restart the app"
  exit 0
fi

env_set COOKIE_SECURE 1
env_set LINK_WRANGLER "https://$name:10000"
dc up -d app > /dev/null
ok "settings saved, app restarted"

step "Checking https://$name (the first time, the certificate is made now: up to a minute)"
if wait_code "https://$name/api/me" "401" 120; then
  ok "it answers"
else
  warn "no answer yet. If 'HTTPS Certificates' was only just enabled, wait a minute and open the address in a browser."
fi
[ -z "$(env_get KAKAO_JS_KEY)" ] || warn "Kakao map: add https://$name as a site for your JavaScript key (docs/CUSTOMIZE.md)."

cat <<EOF

--------------------------------------------------------------------
On each phone:
  1. Install the Tailscale app and sign in to the same Tailscale network
     (for a second person: invite them, or share this machine with them,
     from https://login.tailscale.com/admin/machines).
  2. Open   https://$name
  3. Sign in, then add it to the home screen:
       iPhone (Safari):  Share button  ->  "Add to Home Screen"
       Android (Chrome): menu (three dots)  ->  "Add to Home screen" / "Install app"

Receipt Wrangler's own pages (categories, accounts):  https://$name:10000
--------------------------------------------------------------------
EOF
