# Install, step by step

**English** · [한국어](ko/INSTALL.md)

This guide assumes you have never set up a server. Follow it from top to bottom; each step says what
you should see before you go on. It takes about half an hour, most of it waiting.

> Prefer to be guided? Open this folder in an AI assistant that can run commands and say
> *"Help me install this. Follow AGENTS.md."*

**What you will have at the end:** an app called Receipts on your phone's home screen. You open it,
photograph a receipt, and it is filed. The photos and numbers live on a computer of yours.

The steps:

1. [Pick the computer](#1-pick-the-computer)
2. [Get it ready](#2-get-the-computer-ready)
3. [Create your Gemini key](#3-create-your-gemini-key)
4. [Install](#4-install)
5. [Put it on your phones](#5-put-it-on-your-phones)
6. [Scan your first receipt](#6-scan-your-first-receipt)
7. [Switch on backups](#7-switch-on-backups)

---

## 1. Pick the computer

Receipts needs a computer that is **always on**, because your phone talks to it every time you open
the app. Any of these works. All it needs is 64-bit Linux, 2 GB of memory and a few GB of disk.

| | Good for | Cost | Keep in mind |
|---|---|---|---|
| **Raspberry Pi 4 or 5** (2 GB or more) | Most homes. Silent, tiny, uses about as much power as a phone charger. | About $60-100 once | Use a good power supply. An SSD is safer than an SD card for years of use. |
| **An old laptop or mini PC** | You already own one. | Free | Install Ubuntu or Debian on it. Set it to not sleep when the lid closes. |
| **A NAS** (Synology, QNAP...) | You already run one at home. | Free | It must be able to run Docker with Compose and let you in over SSH. Not tested by us. |
| **A rented server (VPS)** | No hardware at home; works even when your home internet is down. | About $4-6 a month | Your receipts live in a data centre. Reach it **only** through Tailscale (step 5A) and never open the app's ports to the internet. |

Not sure? **Raspberry Pi if you want a thing at home, VPS if you don't.** A VPS with 2 GB of memory
and Ubuntu 24.04 from any well-known provider (Hetzner, DigitalOcean, Vultr, Oracle's free tier...) is
enough.

A Windows or Mac computer is fine for the [two-minute demo](../README.md#try-it-in-two-minutes-no-account-made-up-data),
but the installer is for Linux, and a laptop that sleeps is a poor home for this.

This project is developed and tested on a Raspberry Pi 4 with Raspberry Pi OS (64-bit).

## 2. Get the computer ready

You need to end up typing commands **on that computer**. Usually you do that from your everyday
computer, over SSH.

### Raspberry Pi

1. On your everyday computer install **Raspberry Pi Imager** (<https://www.raspberrypi.com/software/>).
2. Choose your Pi model, then **Raspberry Pi OS (64-bit)** - the "Lite" one is enough - and your
   SD card or SSD.
3. When it asks to customise the settings, say yes and set: a hostname (for example `receipts`),
   a username and a password, your Wi-Fi if you don't use a cable, and under *Services* tick
   **Enable SSH**.
4. Write the card, put it in the Pi, plug the Pi in and wait two minutes.

### Old laptop or mini PC

Install **Ubuntu Server 24.04** or **Debian 12/13** (64-bit) from a USB stick. During the install,
tick "Install OpenSSH server". On a laptop, stop it sleeping when the lid closes:

```sh
sudo sed -i 's/^#\?HandleLidSwitch=.*/HandleLidSwitch=ignore/' /etc/systemd/logind.conf
sudo systemctl restart systemd-logind
```

### VPS

Create the smallest server with 2 GB of memory and **Ubuntu 24.04**. The provider shows you its
address and how to log in. If the provider offers a firewall, allow **only SSH (port 22)** in.
Nothing else needs to be open: Tailscale does not need any open port.

### Connect to it

On your everyday computer open a terminal (Windows: *PowerShell*; Mac: *Terminal*) and type, with
your own username and the machine's name or address:

```sh
ssh yourname@receipts.local
```

Type the password you chose (nothing shows while you type) and press Enter.

**You should see** a prompt ending in `$`. Everything from here on is typed there.

## 3. Create your Gemini key

Gemini is the Google service that reads the photos. You use it with your own key.

1. Open <https://aistudio.google.com/apikey> and sign in with a Google account.
2. Press **Create API key**.
3. Copy the key (a long line of letters and digits) and keep the page open. You paste it in step 4.

It is free to create. The free tier is enough for a household's receipts. On the free tier Google may
use what you send to improve its products; if you don't want that, set up billing on the key (a
receipt costs a fraction of a cent).

Treat the key like a password: don't put it in chats, mails or screenshots.

## 4. Install

On the computer from step 2:

```sh
sudo apt update && sudo apt install -y git curl
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
./install.sh
```

What happens, and what it asks:

| It says | What to do |
|---|---|
| *Docker is not installed. Install Docker now?* | Type `y`. Docker is the program that runs the app's parts. If it then asks you to log out and in again, do that and run `./install.sh` once more. |
| *Your time zone [Asia/Seoul]:* | Press Enter if it is right, or type yours (for example `Europe/Rome`). |
| *Downloading and building* | Wait. Five to ten minutes on a Raspberry Pi the first time. |
| *Your name, as the app will show it* | Your first name or a nickname. |
| *Username to sign in with* | Short, small letters. Press Enter to accept the suggestion. |
| *Password* (twice) | At least 8 characters. Nothing shows while you type. This is the password you will type on your phone. |
| *Add a second person?* | `y` if you share the home. Give their name and username, and let them type their own password. Answer *no* to "Will they use the app on their own phone?" if they should only appear as someone who paid. |
| *Gemini API key* | Paste the key from step 3 (nothing shows) and press Enter. |

**You should see**, near the end:

```
  [ok] Google accepted the key. Model: ...
Done.
  People: ...
  Scanning receipts: on
```

and then a box that starts with `Installed.`

If something stops with a message, read it: it says what to do. Running `./install.sh` again is
always safe. `./scripts/doctor.sh` checks everything and tells you what is missing.

## 5. Put it on your phones

Right now the app only answers on the computer itself. Choose how your phones will reach it.

### A. From anywhere, private, with https - Tailscale (recommended)

Tailscale is a free service that links your own devices into a private network. Your phone reaches
the app from home, from work or abroad, and nobody else can. It also gives the app a real `https`
address, which phones need to install it properly as an app.

1. **Create an account** at <https://tailscale.com> (free "Personal" plan; you sign in with Google,
   Apple, Microsoft or GitHub).
2. **On the computer**, install Tailscale and connect it to your account:
   ```sh
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```
   It prints a link. Open it in a browser and approve the machine.
3. **In the Tailscale admin console**, open <https://login.tailscale.com/admin/dns>:
   switch on **MagicDNS** if it is off, and further down press **Enable HTTPS**.
4. **Back on the computer:**
   ```sh
   ./scripts/https-tailscale.sh
   ```
   **You should see** a box with your address, like `https://receipts.tail1234.ts.net`.
5. **On each phone:** install the **Tailscale** app from the App Store or Play Store, sign in with
   the same account, switch it on. Then open the address from the box in Safari (iPhone) or Chrome
   (Android).

**The second person** needs to be let into your private network once. In the admin console either
*invite* them as a user (Users -> Invite), or *share* just this machine with their own Tailscale
account (Machines -> the machine's `...` menu -> Share). Then they install the Tailscale app, sign
in and open the same address.

### B. Only at home, on your Wi-Fi

No account anywhere, but the app works only while the phone is on your home Wi-Fi, without `https`.
**Do not use this on a VPS.**

```sh
./scripts/home-wifi.sh
```

**You should see** a box with an address like `http://192.168.1.50:9090`. Open it on each phone.

You can start with B and switch to A later: run `./scripts/home-wifi.sh --off`, then do A.

### Add it to the home screen

Open the address, sign in with the username and password from step 4, then:

- **iPhone (Safari):** the Share button -> **Add to Home Screen** -> Add.
- **Android (Chrome):** the three-dot menu -> **Add to Home screen** or **Install app**.

From now on, open it from its icon like any other app.

## 6. Scan your first receipt

1. Press the big **+** and choose **Scan receipt**.
2. Take a photo of the whole receipt, flat and in good light. For a long one, take several photos
   from top to bottom, overlapping a little.
3. Choose who paid and send it. Reading takes from a few seconds to a minute.
4. Open the receipt and look at it once. If a line or the total is off, fix it there.

More in [Using the app](USING.md).

## 7. Switch on backups

One command makes a backup every night:

```sh
./scripts/backup-every-night.sh
```

The backups sit in the `backups` folder, next to the app. A disk can die, so copy that folder to
another place now and then. [docs/BACKUP.md](BACKUP.md) explains how, and how to bring a backup back.

---

## Later

- **Update:** `./scripts/update.sh` (it makes a backup first).
- **Check-up:** `./scripts/doctor.sh`.
- **Add the second person later, or change the Gemini key:** `./scripts/setup.sh`.
- **Forgotten password:** `./scripts/reset-password.sh`.
- **Change the name, icon, categories, currency, map:** [CUSTOMIZE.md](CUSTOMIZE.md).
- **Something doesn't work:** [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
- **Stop everything:** `docker compose down` in the `receipts` folder. Start again: `docker compose up -d`.
  It also starts by itself when the computer restarts.
- **Remove it completely:** `docker compose down`, then delete the `receipts` folder (the `data`
  folder inside needs `sudo` to delete). That deletes your receipts too.
