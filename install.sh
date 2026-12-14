#!/usr/bin/env bash
# Receipts - installer. Run it once, in this folder:
#
#     ./install.sh
#
# It checks the machine, creates .env with fresh random secrets, downloads and starts everything,
# and then asks a few questions (your name, a password, your Gemini key).
# Running it again is safe: it keeps what is there and only adds what is missing.
#
#   --no-setup     start everything but skip the questions (run ./scripts/setup.sh later)
#   --unattended   no questions at all; answers come from RECEIPTS_* variables (see app/tools/setup.py)
set -euo pipefail
. "$(dirname "$0")/scripts/lib.sh"

UNATTENDED=0
SETUP=1
for arg in "$@"; do
  case "$arg" in
    --unattended) UNATTENDED=1 ;;
    --no-setup) SETUP=0 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $arg  (try ./install.sh --help)" ;;
  esac
done

confirm() {
  [ "$UNATTENDED" = 0 ] || return 1
  local answer
  read -r -p "  $1 (y/N) " answer || return 1
  case "$answer" in y|Y|yes|Yes) return 0 ;; *) return 1 ;; esac
}

say "Receipts - install"

# ---------------------------------------------------------------- 1
step "1/7  Checking this machine"
case "$(uname -s)" in
  Linux) ;;
  *) die "this installer is for Linux (a Raspberry Pi, a mini PC, a server). See docs/INSTALL.md for other systems." ;;
esac
case "$(uname -m)" in
  aarch64|arm64|x86_64|amd64) ok "64-bit $(uname -m)" ;;
  *) die "a 64-bit system is needed, this one is $(uname -m). On a Raspberry Pi, install the 64-bit Raspberry Pi OS." ;;
esac
command -v curl >/dev/null 2>&1 || die "curl is missing. Install it:  sudo apt install curl"

if ! find_docker; then
  case $? in
    1)
      say "  Docker is not installed. It is the program that runs the app's parts."
      if confirm "Install Docker now with Docker's own script (https://get.docker.com)?"; then
        curl -fsSL https://get.docker.com | sudo sh
        sudo usermod -aG docker "$USER" 2>/dev/null || true
        find_docker || die "Docker was installed but isn't usable yet. Log out, log in again, then run ./install.sh once more."
      else
        die "Docker is needed. Install it (https://docs.docker.com/engine/install/), then run ./install.sh again."
      fi ;;
    2) die "Docker is installed but can't be used. Is it running?  sudo systemctl start docker" ;;
    *) die "Docker Compose is missing. On Debian, Ubuntu or Raspberry Pi OS:  sudo apt install docker-compose-plugin" ;;
  esac
fi
ok "$($DOCKER --version | cut -d, -f1), $($DOCKER compose version | head -n 1)"

mem_mb="$(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo 2>/dev/null || echo 0)"
if [ "$mem_mb" -gt 0 ] && [ "$mem_mb" -lt 1800 ]; then
  warn "only ${mem_mb} MB of memory. It may work, but 2 GB or more is recommended."
fi
free_mb="$(df -Pm "$ROOT" | awk 'NR == 2 {print $4}')"
if [ "${free_mb:-0}" -lt 5000 ]; then
  warn "only ${free_mb} MB of free disk space here. 5 GB or more is recommended."
fi

# ---------------------------------------------------------------- 2
step "2/7  Settings (.env)"
if [ ! -f .env ]; then
  ( umask 077; cp .env.example .env )
  for key in DB_PASSWORD ENCRYPTION_KEY SECRET_KEY APP_DB_PASS; do
    env_set "$key" "$(random_hex)"
  done
  zone="$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || true)"
  case "$zone" in ""|UTC|Etc/*) zone="$(env_get TZ_NAME)" ;; esac
  if [ "$UNATTENDED" = 0 ]; then
    read -r -p "  Your time zone [$zone]: " typed || true
    zone="${typed:-$zone}"
  fi
  env_set TZ_NAME "$zone"
  ok "created .env with new random secrets (time zone $zone)"
else
  for key in DB_PASSWORD ENCRYPTION_KEY SECRET_KEY APP_DB_PASS; do
    if [ -z "$(env_get "$key")" ]; then
      [ ! -d data/postgres ] || die "$key is empty in .env, but there is already data in ./data. Put the original value back (it is in your backup's settings.tar.gz)."
      env_set "$key" "$(random_hex)"
    fi
  done
  ok "keeping the .env that is here"
fi
chmod 600 .env

# ---------------------------------------------------------------- 3
step "3/7  Folders for your data (./data)"
mkdir -p data/postgres data/wrangler/data data/wrangler/logs data/app custom 2>/dev/null \
  || sudo mkdir -p data/postgres data/wrangler/data data/wrangler/logs data/app custom
# The app runs as its own unprivileged user (number 10001) and keeps its files private.
if [ "$(stat -c %u data/app)" != "10001" ]; then
  chown 10001:10001 data/app 2>/dev/null || sudo chown 10001:10001 data/app
fi
chmod 700 data/app 2>/dev/null || sudo chmod 700 data/app
ok "ready"

# ---------------------------------------------------------------- 4
step "4/7  Downloading and building (several minutes the first time)"
dc pull --quiet db redis wrangler
dc build --quiet app
ok "done"

# ---------------------------------------------------------------- 5
step "5/7  Starting Receipt Wrangler"
dc up -d db redis wrangler
wait_code "$(wrangler_url)/api/featureConfig" "200" 300 \
  || die "Receipt Wrangler did not start. Look at its log:  $DOCKER compose logs --tail 40 wrangler"
ok "Receipt Wrangler answers on $(wrangler_url)"

# ---------------------------------------------------------------- 6
step "6/7  A read-only database user for the app"
tries=40
until [ "$(db_sql -c "select to_regclass('public.system_tasks') is not null and to_regclass('public.file_data') is not null" 2>/dev/null)" = "t" ]; do
  tries=$((tries - 1))
  [ "$tries" -gt 0 ] || die "Receipt Wrangler's tables did not appear. Look at its log:  $DOCKER compose logs --tail 40 wrangler"
  sleep 3
done
{ printf '\\set pw %s\n' "$(env_get APP_DB_PASS)"; cat scripts/app-db-role.sql; } | db_sql > /dev/null
ok "the app can read receipts and can change nothing in the database"

# ---------------------------------------------------------------- 7
step "7/7  Starting the app"
dc up -d app
wait_code "$(app_url)/api/me" "401" 120 \
  || die "the app did not start. Look at its log:  $DOCKER compose logs --tail 40 app"
ok "the app answers on $(app_url)"

if [ "$SETUP" = 1 ]; then
  if [ "$UNATTENDED" = 1 ]; then ./scripts/setup.sh --unattended; else ./scripts/setup.sh; fi
else
  say ""
  say "Skipped the questions."
  say "  New installation: run ./scripts/setup.sh before anyone uses it. Until then Receipt Wrangler"
  say "  still has its starter password."
  say "  Bringing a backup to this machine: go on with ./scripts/restore.sh <backup folder>."
fi

cat <<EOF

--------------------------------------------------------------------
Installed. Right now the app only answers on this machine itself:
    $(app_url)

Next: let your phones reach it. Pick one.

  A) From anywhere, with https (recommended) - needs a free Tailscale account:
       ./scripts/https-tailscale.sh

  B) Only at home on your Wi-Fi, without https:
       ./scripts/home-wifi.sh

Then, on each phone: open the address the script prints, sign in,
and add the page to the home screen. docs/INSTALL.md has pictures-in-words
for every step.  Check everything any time with:  ./scripts/doctor.sh
--------------------------------------------------------------------
EOF
