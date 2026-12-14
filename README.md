# Receipts

**English** · [한국어](README.ko.md)

A small private app for the money a household spends. Photograph a paper receipt, and a few seconds
later it is filed: shop, date, every line, the right category, who paid. It runs on a computer you
own (a Raspberry Pi is enough) and your phones use it like any other app.

<p>
  <img src="docs/img/home.png" width="190" alt="Home: spent this month, budget left, who owes whom">
  <img src="docs/img/spending.png" width="190" alt="Spending: every receipt and expense, searchable">
  <img src="docs/img/stats.png" width="190" alt="Stats: budget, day by day, by category, by shop">
  <img src="docs/img/prices.png" width="190" alt="Prices: what each product cost, shop by shop">
</p>

*(The pictures show the built-in demo with made-up people and receipts.)*

## What it does

- **Scan a receipt** with the phone camera. Long receipts can be taken in several photos and are joined.
  Google's Gemini reads them; you only fix what looks wrong.
- **Add an expense by hand** when there is no receipt: a taxi, a haircut, the rent.
- **Fixed costs** (rent, phone, subscriptions) are added by themselves every month.
- **Who owes whom**: shared spending is split in half, "just mine" stays out, and a payment between
  you settles it. No second app needed for splitting.
- **Budget** for the month, in total and per category.
- **Stats**: day by day, by category, by shop, by person, any period. Export to a spreadsheet (CSV).
- **Prices**: what you paid for each product, shop by shop, and where it was cheapest.
- **Map** of where the money went.
- **Checks**: a total that doesn't match its lines, a date in the future, the same receipt twice.
- Search in English or Korean. Light and dark. Works as a home-screen app on iPhone and Android.

It is built for one or two people who share a home. The screens are in English. Reading is tuned for
**Korean receipts in won**, and you can change that (currency, time zone, categories and even the
reading instructions): see [docs/CUSTOMIZE.md](docs/CUSTOMIZE.md).

## Try it in two minutes (no account, made-up data)

On any computer with [Docker](https://docs.docker.com/get-docker/):

```sh
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
docker compose -f docker-compose.demo.yml up --build
```

Open <http://localhost:9091>. Nothing is saved; stop it with `Ctrl+C`.

## Install it for real

You need:

1. **A computer that stays on** - a Raspberry Pi 4 or 5, an old laptop, a mini PC, a NAS, or a small
   rented server (VPS). 2 GB of memory or more, 64-bit Linux.
   [Which one should I pick?](docs/INSTALL.md#1-pick-the-computer)
2. **A Google Gemini API key** - free to create, it is what reads the photos.
3. **About 30 minutes.**

Then, on that computer:

```sh
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
./install.sh
```

The installer checks the machine, installs Docker if you let it, creates fresh random secrets, starts
everything and asks a handful of questions (your name, a password, the Gemini key). When it is done,
one more command puts the app on your phones:

```sh
./scripts/https-tailscale.sh     # from anywhere, private, with https (recommended)
./scripts/home-wifi.sh           # or: only on your home Wi-Fi
```

**The full walk-through, written for people who have never done this, is
[docs/INSTALL.md](docs/INSTALL.md).**

### Let an AI assistant walk you through it

This repository has a guide written for AI assistants: [AGENTS.md](AGENTS.md). Open the folder in an
assistant that can read files and run commands (Claude Code, Codex, Cursor, Gemini CLI...) and say:

> Help me install this. Follow AGENTS.md.

It will check your machine, run the steps, explain what it is doing and tell you exactly what to
click when something needs you (creating the Gemini key, signing in to Tailscale). You type passwords
and keys yourself, into the terminal - never into the chat.

## Everyday commands

| | |
|---|---|
| `./scripts/doctor.sh` | Is everything all right? Plain-language check-up. Prints no secrets. |
| `./scripts/setup.sh` | Add the second person, add or replace the Gemini key. |
| `./scripts/backup.sh` | Make a backup now. `./scripts/backup-every-night.sh` makes one every night. |
| `./scripts/restore.sh <folder>` | Bring a backup back. |
| `./scripts/update.sh` | Backup, then update to the newest version. |
| `./scripts/reset-password.sh` | When someone forgot their password. |

## Guides

- [Install, step by step](docs/INSTALL.md)
- [Using the app](docs/USING.md)
- [Make it yours: name, icon, categories, currency, map](docs/CUSTOMIZE.md)
- [Backups and moving to another machine](docs/BACKUP.md)
- [When something doesn't work](docs/TROUBLESHOOTING.md)
- [How it is built and what leaves your machine](docs/ARCHITECTURE.md)

## Your data

Everything is stored on your own machine, in the `data` folder. Two things go out, and only these:

- **The receipt photo goes to Google Gemini** to be read, with your own API key. On Google's free
  tier, Google may use what you send to improve its products; on a paid key it does not. Read
  [Google's terms](https://ai.google.dev/gemini-api/terms) and decide.
- **Shop names you look up for the map** go to OpenStreetMap, or to Kakao if you add Kakao keys.

There is no account with us, no telemetry, no server of ours. There is no "us": it is your copy.

## Built on

- [Receipt Wrangler](https://receiptwrangler.io) stores the receipts and talks to Gemini. This
  project adds the phone app on top of it and the scripts that set both up together.
- PostgreSQL, Redis, FastAPI. Map tiles and place search by
  [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.

## License

[MIT](LICENSE). Use it, change it, share it. It comes without any warranty: keep backups.
