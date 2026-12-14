# When something doesn't work

**English** · [한국어](ko/TROUBLESHOOTING.md)

Start here, on the machine that runs Receipts:

```sh
cd receipts
./scripts/doctor.sh
```

It checks every part and marks problems with `[!!]`, each with what to do. It prints no passwords
or keys, so you can show its output to whoever is helping you.

**Never paste `.env`, a backup, your Gemini key or a password** into a chat, a forum or an issue.

---

## On the phone

**"Can't reach home"**

1. With Tailscale: open the Tailscale app on the phone. Is it switched on and signed in?
2. Is the machine on? Can you reach it from your computer (`ssh ...`)?
3. On the machine: `./scripts/doctor.sh`. If a part is not running: `docker compose up -d`.
4. With home Wi-Fi access: is the phone on the home Wi-Fi? Did the machine's address change? Run
   `./scripts/home-wifi.sh` again to see the current address.

**The username or password isn't accepted**

Usernames are in small letters. After ten wrong tries the app makes you wait ten minutes. Forgotten:
on the machine, `./scripts/reset-password.sh`.

**The https address doesn't open**

- On the machine: `sudo tailscale serve status` should list your address. If not, run
  `./scripts/https-tailscale.sh` again.
- In the Tailscale admin console, under DNS: MagicDNS on, HTTPS enabled.
- The very first time, the certificate takes up to a minute. Try again.
- The second person must be in your Tailscale network: invite them, or share the machine with them.

**The name or icon didn't change**

The phone keeps the old ones. Remove the app from the home screen and add it again.

**It was added to the home screen but opens like a web page**

That happens without https. Use Tailscale access ([INSTALL.md, step 5A](INSTALL.md#a-from-anywhere-private-with-https---tailscale-recommended)).

## Scanning

**A scan fails, or never finishes**

`./scripts/doctor.sh` lists the scans that failed in the last week with Google's reason:

| Reason contains | Meaning | What to do |
|---|---|---|
| `API key not valid` | The key is wrong or was deleted. | `./scripts/setup.sh` and paste a new key. |
| `429`, `quota`, `rate` | The free tier's limit for now. | Wait a few minutes, or set up billing on the key. |
| `404`, `not found`, `model` | Google retired that model name. | Change the model: [CUSTOMIZE.md](CUSTOMIZE.md#the-gemini-model). |
| `503`, `overloaded` | Google is busy. | Try again later. |

**"Scanning is off"** - no key yet: `./scripts/setup.sh`.

**The numbers are wrong**

Open the receipt and fix it; the app's checks flag most misreads. For better reads: flat receipt,
good light, no shadow of the phone, all edges visible, several overlapping photos for a long one.

## Installing

**`permission denied` when running Docker** - log out, log in again, run `./install.sh` again. (You
were just added to the `docker` group and that takes a new login.)

**`port is already allocated` / `address already in use`** - something else uses that port. Change
`APP_PORT` or `WRANGLER_PORT` in `.env`, then `./install.sh`.

**The build is very slow or the machine freezes** - less than 2 GB of memory. Close what else runs
there, or use a machine with more.

**`Receipt Wrangler did not start`** - look at why: `docker compose logs --tail 40 wrangler`. On the
first start it can take a few minutes on a slow disk: run `./install.sh` again.

**`the app can't read the receipts database`** - run `./install.sh` again; it repairs that.

## After an update

`./scripts/update.sh` makes a backup first. If something broke:

1. `./scripts/doctor.sh` and the logs: `docker compose logs --tail 60 app`, `docker compose logs --tail 60 wrangler`.
2. Receipt Wrangler is a separate project and this app reads its database, so a new Receipt Wrangler
   version can need a new version of this app. To go back to the Receipt Wrangler version you had,
   set it in `.env` and apply:
   ```
   WRANGLER_IMAGE=noah231515/receipt-wrangler:<the version tag you had>
   ```
   ```sh
   docker compose up -d
   ```
3. If the data itself looks wrong, restore the backup made before the update: [BACKUP.md](BACKUP.md).

## The map

**Grey map with Kakao keys** - the address you open the app at is not registered for the JavaScript
key, or the Kakao Map API is not switched on for the application. See
[CUSTOMIZE.md](CUSTOMIZE.md#kakao-map-and-shop-search-korea).

**A shop is not found** - without Kakao keys the search uses OpenStreetMap, which knows few small
Korean shops. Search by address instead, or add Kakao keys.

## The machine

**Disk full** - `df -h .` shows the space left. Photos are the bulk; backups come second (14 are
kept; pass another folder to the backup script to store them elsewhere).

**After a power cut** - everything starts again by itself. If not: `docker compose up -d`.

**Logs**

```sh
docker compose ps
docker compose logs --tail 60 app
docker compose logs --tail 60 wrangler
```

## Asking for help

Open an issue on GitHub with: what you did, what you expected, what happened, and the output of
`./scripts/doctor.sh` (it shows names, usernames and your Tailscale address: blank them if you prefer). Never include `.env`, keys,
passwords, backups or real receipts.
