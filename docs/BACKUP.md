# Backups and moving to another machine

**English** · [한국어](ko/BACKUP.md)

Your receipts exist in one place: the `data` folder on your machine. Disks and SD cards die. Set up
backups on the first day.

## Make a backup

```sh
./scripts/backup.sh
```

**You should see** `backup ok: .../backups/2026-01-31_0415 (...)`.

Every night, by itself, at 04:15:

```sh
./scripts/backup-every-night.sh
```

The newest 14 are kept. To keep them somewhere else, give a folder (for example a USB disk that is
plugged into the machine):

```sh
./scripts/backup-every-night.sh /mnt/usb/receipts-backups
```

Switch it off with `./scripts/backup-every-night.sh --off`. See the last run with
`systemctl status receipts-backup.timer`.

## What is in a backup

A folder named by date and time, with five files:

| File | What |
|---|---|
| `receipt-wrangler.dump` | Every receipt, line, category and account. |
| `receipt-wrangler-roles.sql` | The database's users. |
| `receipt-wrangler-files.tar.gz` | The receipt photos. |
| `app-data.sqlite` | What the app itself keeps: budget, fixed costs, payments between you, where shops are, simple product names, your pictures. Sign-ins are left out. |
| `settings.tar.gz` | Your `.env` (with your secrets), the `custom` folder and the `wrangler` folder. |

**A backup contains your secrets and your receipts, unencrypted.** Keep it as private as the machine
itself. Never upload a backup to a public place, and never attach one to a request for help.

## Keep a copy somewhere else

A backup on the same disk doesn't help when that disk dies. Copy the `backups` folder to another
place now and then. From your everyday computer:

```sh
scp -r yourname@receipts.local:receipts/backups ./receipts-backups
```

If you put copies in a cloud drive, encrypt them first, for example:

```sh
tar cz -C backups 2026-01-31_0415 | gpg --symmetric --cipher-algo AES256 -o receipts-2026-01-31.tar.gz.gpg
```

Choose a passphrase you will still know in three years, and write it down on paper.

## Bring a backup back (same machine)

This **replaces** the receipts, photos and app data on the machine with what the backup holds.

```sh
./scripts/restore.sh backups/2026-01-31_0415
```

It asks you to type `RESTORE`. Afterwards everyone signs in again.

## Move to another machine

1. On the new machine, do steps 1 and 2 of [INSTALL.md](INSTALL.md), then get the project:
   ```sh
   git clone https://github.com/nickchinaski/receipts-home.git receipts
   cd receipts
   ```
2. Copy your newest backup folder into `receipts/backups/` on the new machine (with `scp`, or a USB
   stick).
3. Take your settings out of the backup. This must come **before** the installer, so that the new
   machine uses your original secrets (they unlock the stored Gemini key):
   ```sh
   tar xzf backups/2026-01-31_0415/settings.tar.gz
   ```
4. Start everything, without the questions:
   ```sh
   ./install.sh --no-setup
   ```
5. Bring the data back:
   ```sh
   ./scripts/restore.sh backups/2026-01-31_0415
   ```
6. Set up access again (`./scripts/https-tailscale.sh` or `./scripts/home-wifi.sh`). With Tailscale
   the new machine gets a new address unless you give it the old machine's name in the Tailscale
   admin console; phones then open the new address and add it to the home screen again.
7. `./scripts/doctor.sh`, then `./scripts/backup-every-night.sh`.

Switch the old machine off only when the new one shows all your receipts.

## Test your backup once

A backup you have never restored is a hope, not a backup. Once, on any computer with Docker, do the
"move to another machine" steps with a copy and look at the result. Ten minutes, and you will know
it works.
