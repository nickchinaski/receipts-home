# Make it yours

**English** · [한국어](ko/CUSTOMIZE.md)

Most settings live in one file, `.env`, in the project folder. Open it with `nano .env`, change a
line, save (`Ctrl+O`, Enter, `Ctrl+X`), then apply:

```sh
docker compose up -d
```

Never share `.env`: its first four lines are your secrets.

## Name

```
APP_NAME=Our Home
```

It shows on the sign-in page, in the browser tab and under the icon. A phone that already has the
app on its home screen keeps the old name until you remove the icon and add it again.

## Icon

Put a square picture named `icon.png` (or `icon.jpg`, `icon.webp`), 512 pixels or larger, in the
`custom` folder. Then:

```sh
docker compose restart app
```

The picture is cropped to its centre square. Phones show the new icon after you remove the app from
the home screen and add it again. Delete the file and restart to go back to the built-in icon.
Everything in `custom` stays on your machine: git ignores it.

## Your picture

In the app: your picture at the top right -> **Your picture**. Choose an emoji or keep your initial.
Each person sets their own.

## People and names

People are accounts in Receipt Wrangler.

- **Add the second person:** `./scripts/setup.sh`.
- **Change a displayed name or a password:** open Receipt Wrangler (the app's menu -> Advanced, or
  the address the access script printed), sign in as the owner, and look for Users in its settings.
- **Forgotten password:** `./scripts/reset-password.sh`.

The app is designed and tested for one or two people sharing everything in one group.

## Categories

The installer creates eleven: Groceries, Household supplies, Eating out, Cafe & snacks, Personal
care, Health & pharmacy, Home & furniture, Clothing, Transport, Entertainment, Other.

Change them in Receipt Wrangler, under Categories. Gemini chooses among whatever is there, guided by each
category's description, so write a clear description. Two things to know:

- Those eleven names have their own colour and icon in the app. A category with another name works
  the same but shows with a neutral colour and icon.
- To start from your own list on a **new** install, edit `wrangler/categories.json` before running
  `./install.sh`.

## Currency and time zone

```
CURRENCY_SYMBOL=₩
TZ_NAME=Asia/Seoul
```

After changing either, run `docker compose up -d` and then `./scripts/setup.sh`, which gives Receipt
Wrangler the same values.

Amounts are **whole numbers**. The app was made for Korean won, which has no cents. Yen works the
same way. Currencies with cents (dollar, euro) are not properly supported yet.

## Receipts from another country

What Gemini is told to do is in `wrangler/prompt.txt`. It describes Korean receipts: where the
total is, how discounts are printed, keeping the Korean product name and adding an English one. Edit
it for your country's receipts, then run `./scripts/setup.sh`: it stores the new text.

Change it carefully and keep the output fields as they are, because the app depends on them. Scan
a few receipts after each change and compare.

Shop names are shortened by `app/server/stores.py`, a list of Korean chains ("이마트" becomes
"Emart"). Add your own chains there and rebuild with `docker compose up -d --build app`.

## The Gemini model

The model that reads the photos is set once, by the setup step, from `GEMINI_MODEL` in `.env`. To
change it later: in Receipt Wrangler's settings open Receipt Processing Settings, then "Gemini
(Receipts app)", and change its model. A larger model reads long receipts more carefully and takes longer.

## Kakao map and shop search (Korea)

Without keys the map and the shop search use OpenStreetMap, which knows few small Korean shops.
With Kakao keys, shops are found by name and the map is Kakao's.

1. Sign in at <https://developers.kakao.com> and create an application.
2. In the application's settings find its keys. Put the **REST API key** and the **JavaScript key**
   in `.env`:
   ```
   KAKAO_REST_KEY=...
   KAKAO_JS_KEY=...
   ```
3. For the JavaScript key, register the address you open the app at (for example
   `https://receipts.tail1234.ts.net`) as an allowed web site domain.
4. Switch on the **Kakao Map** API for the application (카카오맵 -> 사용 설정 ON).
5. `docker compose up -d`

If the map stays grey, step 3 or 4 is missing. `./scripts/doctor.sh` shows whether the keys are set.

## Addresses and ports

```
BIND_ADDRESS=127.0.0.1
APP_PORT=9090
WRANGLER_PORT=9082
```

Change a port if something else on the machine already uses it, then run the access script again
(`./scripts/https-tailscale.sh` or `./scripts/home-wifi.sh`). Leave `BIND_ADDRESS` to those scripts.

## Links in the menu

`LINK_WRANGLER` (set by the access script) and `LINK_ANALYSIS` (your own Metabase or similar, if
you run one) add entries under **Advanced** in the app's menu.

## Changing the app itself

The app is plain Python (FastAPI) and plain JavaScript, with no build step: see
[ARCHITECTURE.md](ARCHITECTURE.md). After editing, `docker compose up -d --build app`.
To look at your changes with made-up data: `docker compose -f docker-compose.demo.yml up --build`.
