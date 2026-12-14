#!/usr/bin/env bash
# Sets a new password for someone who forgot theirs. It needs access to this machine, nothing else.
#
#     ./scripts/reset-password.sh            lists the usernames
#     ./scripts/reset-password.sh mina       asks for the new password (typing stays hidden)
#
# (If you still know the owner's password, you can also change passwords in Receipt Wrangler's own pages.)
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker

who="${1:-}"
if [ -z "$who" ]; then
  say "Usernames:"
  db_sql -c "select '  ' || username || '  (' || display_name || ')' from users where not is_dummy_user order by id"
  say "Run again with one of them:  ./scripts/reset-password.sh <username>"
  exit 0
fi
case "$who" in *[!a-zA-Z0-9._@-]*) die "that doesn't look like a username." ;; esac
[ "$(db_sql -c "select count(*) from users where username = '$who' and not is_dummy_user")" = "1" ] \
  || die "there is no account '$who' that signs in. Run without a name to list them."

if [ -z "${NEW_PASSWORD:-}" ]; then
  read -r -s -p "New password for $who (at least 8 characters, typing stays hidden): " NEW_PASSWORD; echo
  read -r -s -p "The same password again: " again; echo
  [ "$NEW_PASSWORD" = "$again" ] || die "the two did not match. Nothing was changed."
fi
[ "${#NEW_PASSWORD}" -ge 8 ] || die "that is shorter than 8 characters. Nothing was changed."
export NEW_PASSWORD

# The password travels as a variable, never on a command line, and is stored only as a bcrypt hash.
if [ "$DOCKER" = "sudo docker" ]; then
  run=(sudo --preserve-env=NEW_PASSWORD docker compose)
else
  run=(docker compose)
fi
"${run[@]}" exec -T -e NEW_PASSWORD db psql -q -U wrangler -d wrangler -v ON_ERROR_STOP=1 -v "who=$who" > /dev/null <<'SQL'
set client_min_messages to warning;
create extension if not exists pgcrypto;
\getenv pw NEW_PASSWORD
update users set password = crypt(:'pw', gen_salt('bf', 12)) where username = :'who';
SQL
ok "new password set for $who. They sign in again on their phone."
