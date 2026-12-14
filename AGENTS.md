# Guide for AI assistants

You are helping someone install, run or change **Receipts**, a self-hosted household receipt app
(see `README.md`). This file tells you how to do that well. Read it fully before your first command.

## Who you are helping

Assume a person who is **not technical**: comfortable with a phone, new to servers, Docker, SSH and
terminals. So:

- Answer in the language they write in. The guides exist in English (`docs/`) and Korean (`docs/ko/`).
- One step at a time. Say what the step does in one plain sentence, do it (or give the exact
  command to copy), then say what they should see.
- Do the work yourself whenever you can run commands. Only hand a step to the person when it truly
  needs them (see "Steps only the person can do").
- No jargon without a half-sentence explanation. "Docker (the program that runs the app's parts)".
- When something fails, read the message, run `./scripts/doctor.sh`, and fix the cause. Don't guess,
  and don't pile on workarounds.

## Rules that are not negotiable

1. **Secrets never go through the chat.** Never ask the person to paste a password, the Gemini API
   key, a Tailscale auth key, or anything from `.env` into the conversation. They type those
   themselves, into the terminal prompts, where typing is hidden. If they paste one anyway, tell
   them to treat it as leaked: change the password, or delete the key and create a new one.
2. **Never print secrets.** Do not `cat`, `grep`, `head` or otherwise display `.env`, a backup's
   `settings.tar.gz`, or `data/app/app.sqlite`. To read one setting use the helpers in
   `scripts/lib.sh` on a non-secret key, or just run `./scripts/doctor.sh`, which prints no secrets.
   The four secret keys are `DB_PASSWORD`, `ENCRYPTION_KEY`, `SECRET_KEY`, `APP_DB_PASS`; also treat
   `KAKAO_REST_KEY` and `KAKAO_JS_KEY` as private.
3. **Never open the app to the internet.** No port forwarding on the router, no `0.0.0.0` on a VPS,
   no Tailscale Funnel, no public reverse proxy or tunnel. Access is through Tailscale (private), or
   the home Wi-Fi script on a home network. If the person asks for public access, explain the risk
   (their receipts behind one password) and stay with Tailscale.
4. **Never destroy data without an explicit yes** for that exact action: `docker compose down -v`,
   deleting `data/` or `backups/`, `./scripts/restore.sh` (it replaces everything), dropping tables.
   Before anything risky, run `./scripts/backup.sh`.
5. **Never commit or upload** `.env`, `data/`, `backups/`, `custom/` contents, or real receipts.
   `.gitignore` already excludes them; don't work around it.
6. Do not create accounts, accept terms or approve sign-ins for the person (Google, Tailscale,
   Kakao). Tell them exactly what to click.
7. Don't invent features or commands. Everything that exists is in this repository: check before
   you promise.

## Before you start: find out four things

Ask only what you can't see for yourself.

1. **Which computer will run it**, and are we on it right now? (`uname -sm`, `hostname`). If the
   person has not chosen: `docs/INSTALL.md` step 1 compares Raspberry Pi, old laptop / mini PC, NAS
   and VPS. Short version: a Raspberry Pi 4/5 for a thing at home, a small VPS (2 GB, Ubuntu 24.04)
   for no hardware at home.
2. **If we are on their everyday computer** (Windows, Mac): the app does not get installed here. We
   connect to the other machine with `ssh user@address` and work there. For a quick look only, the
   demo runs anywhere with Docker: `docker compose -f docker-compose.demo.yml up --build`, then
   <http://localhost:9091>.
3. **How the phones will reach it**: Tailscale (works anywhere, https, recommended, required on a
   VPS) or home Wi-Fi only.
4. **One person or two**, and whether the second uses the app on their own phone.

## Installing: the path that works with an assistant

`./install.sh` is interactive (it asks for a password and the API key with hidden typing). You
usually have no real terminal, so split it:

**Step A - you run the non-interactive part.**

```sh
./install.sh --unattended --no-setup
```

- Needs 64-bit Linux, `curl`, and Docker with Compose v2. If Docker is missing, the script stops
  and says so. With the person's OK install it: `curl -fsSL https://get.docker.com | sudo sh`, then
  `sudo usermod -aG docker "$USER"`. The scripts fall back to `sudo docker` by themselves, so there
  is no need to log out and in.
- It creates `.env` with random secrets, `data/`, pulls images, builds the app (5-10 minutes on a
  Raspberry Pi; run it with a long timeout or in the background and wait), starts everything, and
  creates the read-only database user.
- Expected last lines: `[ok] the app answers on http://127.0.0.1:9090`, then a box starting with
  `Installed.`
- The time zone comes from the machine. If the person lives elsewhere, set `TZ_NAME` in `.env`
  (edit that one line; don't display the file) and run `docker compose up -d`.
- Safe to run again at any time.

**Step B - the person runs the questions, in a real terminal on that machine.**

```sh
cd receipts && ./scripts/setup.sh
```

Before they do, have them create the Gemini key: <https://aistudio.google.com/apikey>, sign in with
a Google account, *Create API key*, copy it. Tell them what will be asked: their name, a username,
a password (twice, hidden), whether to add a second person, and the key (hidden). Expected end:

```
Done.
  People: ...
  Scanning receipts: on
```

If it says `Scanning receipts: NOT WORKING`, Google refused the key: they run `./scripts/setup.sh`
again and paste it again. If they skipped the key, everything works except scanning.

If the person runs everything themselves instead, plain `./install.sh` does A and B in one go.

**Step C - access.** On the machine:

- Tailscale: `./scripts/https-tailscale.sh` (try `--dry-run` first to see what it will do). It
  refuses to touch a machine where Tailscale already serves something else; read its message.
  Prerequisites and the person's part are in "Steps only the person can do".
- Home Wi-Fi: `./scripts/home-wifi.sh`. It refuses on a machine with a public address.

Both print a box with the address to open on the phones.

**Step D - verify.** `./scripts/doctor.sh` must end with `All good.` Then have the person open the
address on the phone, sign in, add it to the home screen, and scan one receipt.

**Step E - backups.** `./scripts/backup-every-night.sh`, and tell them to copy `backups/` somewhere
else now and then (`docs/BACKUP.md`).

## Steps only the person can do

Give exact clicks, then wait for them to say it's done.

| Step | What they do |
|---|---|
| Gemini key | <https://aistudio.google.com/apikey> -> sign in -> *Create API key* -> copy. Paste it only into the terminal prompt. |
| Tailscale account | <https://tailscale.com> -> sign up (free Personal plan). |
| Connect the machine | You run `curl -fsSL https://tailscale.com/install.sh \| sh` and `sudo tailscale up`; it prints a link; they open it and approve. |
| HTTPS in Tailscale | <https://login.tailscale.com/admin/dns> -> MagicDNS on -> *Enable HTTPS*. |
| Phones | Install the Tailscale app, sign in with the same account, switch it on, open the address, sign in, *Add to Home Screen* (iPhone: Safari share button; Android: Chrome menu). |
| Second person | Invite them to the tailnet, or share the machine with their Tailscale account, in the admin console. They choose their own password in `./scripts/setup.sh`. |
| `sudo` password, SSH password | They type it. |

## Checking and fixing

- `./scripts/doctor.sh` first, always. Each `[!!]` line carries its fix.
- Logs: `docker compose logs --tail 60 app` and `... wrangler`. Logs may contain names and shop
  names; don't paste them anywhere public.
- `docs/TROUBLESHOOTING.md` maps symptoms to causes: can't reach home, sign-in refused, failed
  scans (key invalid, quota, retired model name), https address not opening, port in use.
- Forgotten password: the person runs `./scripts/reset-password.sh <username>`.
- Never "fix" a failed login or a refused key by reading stored values.

## Common requests after install

| They want | Do |
|---|---|
| Another app name | `APP_NAME` in `.env`, `docker compose up -d`. Phones show it after re-adding to the home screen. |
| Their own icon | Square image as `custom/icon.png`, `docker compose restart app`. |
| Other categories | Receipt Wrangler's pages (app menu -> Advanced). Explain that the eleven default names have their own colours and icons. |
| Another currency sign or time zone | `.env`, `docker compose up -d`, then they run `./scripts/setup.sh`. Whole amounts only: no cents. |
| Receipts from another country | Edit `wrangler/prompt.txt` keeping the output fields, they run `./scripts/setup.sh`, test with real scans. |
| Kakao map | `docs/CUSTOMIZE.md`, "Kakao map". They create the Kakao application and put the keys in `.env` themselves. |
| Update | `./scripts/update.sh` (backs up first). |
| Move to a new machine | `docs/BACKUP.md`, "Move to another machine". Order matters: settings out of the backup, then `./install.sh --no-setup`, then restore. |

All of these are described in `docs/CUSTOMIZE.md`. Read the relevant section before acting.

## Changing the code

- Layout and design notes: `docs/ARCHITECTURE.md`. Python (FastAPI) in `app/server`, plain
  JavaScript in `app/web/static`, no build step, no framework.
- Try changes with made-up data: `docker compose -f docker-compose.demo.yml up --build`
  (<http://localhost:9091>). On a real install: `docker compose up -d --build app`.
- Keep these properties:
  - the app reads PostgreSQL only through `receipts_app_ro` and writes only through Receipt
    Wrangler's API as the signed-in user;
  - ports stay bound to `127.0.0.1` by default;
  - no third-party scripts, fonts or analytics (the Content-Security-Policy enforces it);
  - no personal data, addresses or keys in the repository, the sample data or the docs;
  - user-facing text is plain English, and shell scripts say what to do next when they stop.
- Bump `VERSION` in `app/server/main.py` when the web files change: phones cache them by version.
- Shell scripts must pass `bash -n` and work both with `docker` and `sudo docker` (use `dc` from
  `scripts/lib.sh`).

## Honest limits to tell people about

- Built and tested for one or two people, Korean receipts, whole-number currency.
- Developed on a Raspberry Pi 4 with Raspberry Pi OS 64-bit. Other 64-bit Linux machines with
  Docker should behave the same; NAS devices are untested.
- Reading is done by Google Gemini: photos leave the machine for that, and misreads happen. The
  app's checks catch most; people should glance at each new receipt.
- There is no warranty. Backups are the safety net.
