# Shared by the scripts in this folder. Not meant to be run on its own.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

say()  { printf '%s\n' "$*"; }
ok()   { printf '  [ok] %s\n' "$*"; }
warn() { printf '  [!!] %s\n' "$*" >&2; }
die()  { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
step() { printf '\n%s\n' "$*"; }

# Sets DOCKER to "docker" or "sudo docker", whichever works here.
# Returns 1 if Docker is missing, 2 if it can't be used, 3 if Docker Compose v2 is missing.
DOCKER=""
find_docker() {
  command -v docker >/dev/null 2>&1 || return 1
  if docker info >/dev/null 2>&1; then
    DOCKER="docker"
  elif sudo docker info >/dev/null 2>&1; then
    DOCKER="sudo docker"
  else
    return 2
  fi
  $DOCKER compose version >/dev/null 2>&1 || return 3
}

need_docker() {
  find_docker && return 0
  case $? in
    1) die "Docker is not installed. Run ./install.sh first." ;;
    2) die "Docker is installed but can't be used. Is it running?  sudo systemctl start docker" ;;
    *) die "Docker Compose is missing. On Debian, Ubuntu or Raspberry Pi OS:  sudo apt install docker-compose-plugin" ;;
  esac
}

dc() { $DOCKER compose "$@"; }

# Reads one setting from .env (the last one wins, as Docker Compose does).
env_get() {
  [ -f .env ] || return 0
  sed -n "s/^$1=//p" .env | tail -n 1
}

# Writes one setting to .env, replacing the line if it is there. The file stays private.
env_set() {
  local key="$1" value="$2" tmp line found=0
  tmp="$(mktemp "$ROOT/.env.XXXXXX")"
  chmod 600 "$tmp"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "$key="*) [ "$found" = 1 ] || printf '%s=%s\n' "$key" "$value"; found=1 ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < .env > "$tmp"
  [ "$found" = 1 ] || printf '%s=%s\n' "$key" "$value" >> "$tmp"
  mv "$tmp" .env
}

random_hex() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# The address this machine itself uses to reach the two web pages.
local_host() {
  local bind
  bind="$(env_get BIND_ADDRESS)"
  case "$bind" in ""|0.0.0.0|"::") echo 127.0.0.1 ;; *) echo "$bind" ;; esac
}
app_url()      { echo "http://$(local_host):$(env_get APP_PORT | grep . || echo 9090)"; }
wrangler_url() { echo "http://$(local_host):$(env_get WRANGLER_PORT | grep . || echo 9082)"; }

# wait_code URL "200 401" SECONDS -> waits until the page answers with one of these codes.
wait_code() {
  local url="$1" wanted="$2" left="${3:-180}" code
  while [ "$left" -gt 0 ]; do
    code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$url" 2>/dev/null || true)"
    case " $wanted " in *" $code "*) return 0 ;; esac
    sleep 3
    left=$((left - 3))
  done
  return 1
}

# Runs SQL from standard input in Receipt Wrangler's database, as its owner. Prints bare values.
db_sql() { dc exec -T db psql -q -U wrangler -d wrangler -At -v ON_ERROR_STOP=1 "$@"; }
