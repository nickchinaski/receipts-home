# How it is built

## The parts

```
 phone (home-screen app)
      |  https, inside your Tailscale network      (or http on your home Wi-Fi)
      v
 +-----------------------------  your machine, Docker Compose  -----------------------------+
 |                                                                                          |
 |   app  (this project: FastAPI + plain JavaScript)        port 9090, 127.0.0.1 only       |
 |     |  reads receipts straight from the database, read-only                              |
 |     |  writes (scan, edit, delete) through Receipt Wrangler's API, as the signed-in user |
 |     v                                                                                    |
 |   wrangler  (Receipt Wrangler: accounts, receipts, photos, the call to Gemini)  port 9082|
 |     |                                                                                    |
 |   db (PostgreSQL)      redis (Receipt Wrangler's job queue)                              |
 +------------------------------------------------------------------------------------------+
      |
      v   receipt photo + reading instructions, with your API key
 Google Gemini
```

Four containers, one `docker-compose.yml`:

| Service | Image | Keeps its data in |
|---|---|---|
| `db` | `postgres:17-alpine` | `data/postgres` |
| `redis` | `redis:alpine` | nothing kept |
| `wrangler` | `noah231515/receipt-wrangler` | `data/wrangler` (photos, logs) |
| `app` | built from `app/` | `data/app/app.sqlite` |

[Receipt Wrangler](https://receiptwrangler.io) is a separate open-source project. It owns the
accounts, the receipts and the conversation with Gemini. This project is the phone app in front of
it, plus the scripts that install and look after both.

## Why two stores

- **PostgreSQL belongs to Receipt Wrangler.** The app reads it with a database user,
  `receipts_app_ro`, that can only `select` and only the columns it needs (see
  `scripts/app-db-role.sql`): it cannot see password hashes or API keys and cannot change anything.
- **`app.sqlite` belongs to the app.** Things Receipt Wrangler has no place for: sign-in sessions,
  budgets, fixed costs, payments between people, which receipts are "just mine", where shops are on
  the map, simple product names, emoji pictures.

Everything the app changes in Receipt Wrangler goes through Receipt Wrangler's own API with the
signed-in person's token, so Receipt Wrangler's rules and permissions apply.

## Signing in

The app has no passwords of its own. The sign-in form hands the username and password to Receipt
Wrangler once and gets tokens back. The phone receives a random cookie (`HttpOnly`, `SameSite=Lax`,
`Secure` over https); the server keeps only that cookie's hash, with the tokens, in `app.sqlite`,
in a folder only the app's own unprivileged user can read. Ten wrong tries from a device make it
wait ten minutes. Sessions end 30 days after their last use.

## What leaves your machine

| What | Goes to | When |
|---|---|---|
| The receipt photo and the reading instructions | Google Gemini, with your key | Each scan |
| The words you search a shop by; map tile requests | OpenStreetMap (Nominatim, tiles), fetched by the server, not by the phone | Using the map |
| The same, plus the phone loading Kakao's map script | Kakao | Only if you set Kakao keys |
| Docker images, this repository | Docker Hub, GitHub | Installing and updating |

Nothing else. No analytics, no error reporting, no fonts or scripts from other sites: the page's
Content-Security-Policy allows only the app itself (and Kakao's map when you enable it).

## Exposure

- Both web ports listen on `127.0.0.1` unless you run `scripts/home-wifi.sh`.
- `scripts/https-tailscale.sh` uses `tailscale serve`, which publishes them **inside your tailnet
  only**. It never uses Tailscale Funnel and nothing is reachable from the public internet.
- Receipt Wrangler ships with a starter account whose password is `admin`. The installer replaces
  it before anything else, and `scripts/doctor.sh` warns loudly if it still works.
- `.env` holds four generated secrets: the database password, Receipt Wrangler's encryption key
  (protects the stored Gemini key) and signing key, and the read-only user's password. The file is
  created with owner-only permissions and is in `.gitignore`.

## The app's code

```
app/
  Dockerfile
  server/
    main.py        the web server: every /api/... route, sign-in, security headers
    data.py        turns database rows into what the screens show (totals, balance, prices, checks)
    repo.py        the read-only SQL
    rw.py          the client for Receipt Wrangler's API, and app.sqlite
    stitch.py      joins several photos of one long receipt
    stores.py      Korean shop names -> short English names
    sample.py      the made-up household used by the demo
    make_icons.py  draws the built-in icon; turns custom/icon.png into icons
  tools/setup.py   the questions asked by scripts/setup.sh
  web/
    index.html, sw.js
    static/        app.js (screens), charts.js, map.js, icons.js, util.js, app.css
```

No framework and no build step on the web side: the browser loads the files as they are. Charts are
drawn as SVG by `charts.js`; the map is drawn by `map.js` on tiles the server passes through.

## Working on it

```sh
docker compose -f docker-compose.demo.yml up --build     # http://localhost:9091, made-up data
```

The demo runs the same app with `DEV_SAMPLE=1`: no Receipt Wrangler, no database, no sign-in, data
from `sample.py` kept in memory. Good for every screen except scanning.

After a change on a real install: `docker compose up -d --build app`.

## What it does not do

- More than one household per install.
- Currencies with cents.
- Bank or card connections of any kind. Everything comes from a photo or from your typing.
