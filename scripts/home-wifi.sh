#!/usr/bin/env bash
# Lets the devices on your home network reach the app, without https and without any account elsewhere.
#
#     ./scripts/home-wifi.sh          open it to the home network
#     ./scripts/home-wifi.sh --off    back to "this machine only"
#
# Good to know before choosing this:
#   - it only works while the phone is on the same Wi-Fi
#   - anyone on that Wi-Fi can open the sign-in page (they still need a username and password)
#   - without https the phone won't install it as a full app, and "where am I" on the map stays off
#   - NEVER do this on a server on the internet (a VPS): use ./scripts/https-tailscale.sh there
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker
[ -f .env ] || die "there is no .env yet. Run ./install.sh first."

if [ "${1:-}" = "--off" ]; then
  env_set BIND_ADDRESS 127.0.0.1
  dc up -d wrangler app > /dev/null
  ok "back to this machine only"
  exit 0
fi

address="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$address" ] || die "could not find this machine's address on the network."
case "$address" in
  10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;;
  *) die "this machine's address ($address) is not a home-network address: it looks like a server on the internet.
  Opening the app there without https would expose it to everyone. Use ./scripts/https-tailscale.sh instead." ;;
esac

APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-9090}"
WRANGLER_PORT="$(env_get WRANGLER_PORT)"; WRANGLER_PORT="${WRANGLER_PORT:-9082}"
env_set BIND_ADDRESS 0.0.0.0
env_set COOKIE_SECURE auto
env_set LINK_WRANGLER "http://$address:$WRANGLER_PORT"
dc up -d wrangler app > /dev/null
wait_code "http://127.0.0.1:$APP_PORT/api/me" "401" 120 || warn "the app has not answered yet; give it a minute."

cat <<EOF

--------------------------------------------------------------------
On each phone, while it is on your home Wi-Fi, open:

    http://$address:$APP_PORT

Sign in and add the page to the home screen.
Receipt Wrangler's own pages (categories, accounts):  http://$address:$WRANGLER_PORT

Tip: give this machine a fixed address in your router (often called
"DHCP reservation"), or the address above can change after a restart.
To undo:  ./scripts/home-wifi.sh --off
--------------------------------------------------------------------
EOF
