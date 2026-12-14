# 문제가 생겼을 때

[English](../TROUBLESHOOTING.md) · **한국어**

Receipts 가 돌아가는 컴퓨터에서 여기부터 시작하세요:

```sh
cd receipts
./scripts/doctor.sh
```

모든 부분을 점검하고 문제에는 `[!!]` 표시와 함께 해결 방법을 알려 줍니다. 비밀번호나 키는 출력하지
않으므로, 도와주는 사람에게 결과를 보여 줘도 됩니다.

**`.env`, 백업, Gemini 키, 비밀번호는 채팅, 게시판, 이슈에 절대 붙여 넣지 마세요.**

---

## 휴대폰에서

**"Can't reach home" (집에 연결할 수 없음)**

1. Tailscale 을 쓴다면: 휴대폰의 Tailscale 앱을 엽니다. 켜져 있고 로그인되어 있나요?
2. 컴퓨터가 켜져 있나요? 내 컴퓨터에서 접속되나요(`ssh ...`)?
3. 그 컴퓨터에서: `./scripts/doctor.sh`. 실행 중이 아닌 부분이 있으면: `docker compose up -d`.
4. 집 와이파이 방식이라면: 휴대폰이 집 와이파이에 연결되어 있나요? 컴퓨터의 주소가 바뀌었나요?
   `./scripts/home-wifi.sh` 를 다시 실행하면 현재 주소가 나옵니다.

**사용자 이름이나 비밀번호가 안 맞는다고 할 때**

사용자 이름은 영문 소문자입니다. 열 번 틀리면 10분 기다려야 합니다. 잊었다면 컴퓨터에서
`./scripts/reset-password.sh`.

**https 주소가 안 열릴 때**

- 컴퓨터에서 `sudo tailscale serve status` 에 내 주소가 나와야 합니다. 없으면
  `./scripts/https-tailscale.sh` 를 다시 실행하세요.
- Tailscale 관리 콘솔의 DNS: MagicDNS 켜짐, HTTPS 사용 설정됨.
- 맨 처음에는 인증서가 만들어지느라 1분까지 걸립니다. 다시 시도하세요.
- 두 번째 사람은 내 Tailscale 네트워크에 들어와 있어야 합니다: 초대하거나 기기를 공유하세요.

**이름이나 아이콘이 안 바뀔 때**

휴대폰이 예전 것을 기억하고 있습니다. 홈 화면에서 앱을 지우고 다시 추가하세요.

**홈 화면에 추가했는데 웹 페이지처럼 열릴 때**

https 가 아니면 그렇습니다. Tailscale 방식을 쓰세요 ([INSTALL.md, 5A 단계](INSTALL.md#a-어디서나-비공개-https---tailscale-추천)).

## 스캔

**스캔이 실패하거나 끝나지 않을 때**

`./scripts/doctor.sh` 가 최근 일주일 동안 실패한 스캔과 Google 이 알려 준 이유를 보여 줍니다:

| 이유에 들어 있는 말 | 뜻 | 할 일 |
|---|---|---|
| `API key not valid` | 키가 틀렸거나 삭제됨. | `./scripts/setup.sh` 를 실행하고 새 키를 붙여 넣습니다. |
| `429`, `quota`, `rate` | 무료 등급의 현재 한도. | 몇 분 기다리거나, 키에 결제를 설정합니다. |
| `404`, `not found`, `model` | Google 이 그 모델 이름을 없앰. | 모델을 바꿉니다: [CUSTOMIZE.md](CUSTOMIZE.md#gemini-모델). |
| `503`, `overloaded` | Google 이 바쁨. | 나중에 다시. |

**"Scanning is off"** - 아직 키가 없습니다: `./scripts/setup.sh`.

**숫자가 틀렸을 때**

영수증을 열어서 고치세요. 대부분의 오독은 앱의 확인 기능이 표시해 줍니다. 더 잘 읽히게 하려면:
영수증을 평평하게, 밝은 곳에서, 휴대폰 그림자 없이, 모서리가 다 보이게, 긴 것은 겹쳐서 여러 장.

## 설치

**Docker 실행 시 `permission denied`** - 로그아웃 후 다시 로그인하고 `./install.sh` 를 다시 실행하세요.
(방금 `docker` 그룹에 추가되었고, 새로 로그인해야 적용됩니다.)

**`port is already allocated` / `address already in use`** - 다른 프로그램이 그 포트를 쓰고 있습니다.
`.env` 에서 `APP_PORT` 나 `WRANGLER_PORT` 를 바꾸고 `./install.sh`.

**빌드가 아주 느리거나 컴퓨터가 멈출 때** - 메모리가 2GB 미만입니다. 다른 프로그램을 끄거나 메모리가 더 큰
컴퓨터를 쓰세요.

**`Receipt Wrangler did not start`** - 이유 보기: `docker compose logs --tail 40 wrangler`. 느린 디스크에서는
첫 시작에 몇 분 걸릴 수 있습니다. `./install.sh` 를 다시 실행하세요.

**`the app can't read the receipts database`** - `./install.sh` 를 다시 실행하면 고쳐집니다.

## 업데이트 후

`./scripts/update.sh` 는 먼저 백업합니다. 무언가 망가졌다면:

1. `./scripts/doctor.sh` 와 로그: `docker compose logs --tail 60 app`, `docker compose logs --tail 60 wrangler`.
2. Receipt Wrangler 는 별도 프로젝트이고 이 앱은 그 데이터베이스를 읽기 때문에, Receipt Wrangler 새 버전에는
   이 앱의 새 버전이 필요할 수 있습니다. 쓰던 Receipt Wrangler 버전으로 돌아가려면 `.env` 에 적고 적용합니다:
   ```
   WRANGLER_IMAGE=noah231515/receipt-wrangler:<쓰던 버전 태그>
   ```
   ```sh
   docker compose up -d
   ```
3. 데이터 자체가 이상해 보이면 업데이트 전에 만든 백업을 되돌리세요: [BACKUP.md](BACKUP.md).

## 지도

**카카오 키를 넣었는데 지도가 회색** - 앱을 여는 주소가 JavaScript 키에 등록되지 않았거나, 애플리케이션에서
카카오맵 API 가 켜져 있지 않습니다. [CUSTOMIZE.md](CUSTOMIZE.md#카카오맵과-가게-검색-한국) 를 보세요.

**가게를 못 찾을 때** - 카카오 키가 없으면 OpenStreetMap 으로 검색하는데, 한국의 작은 가게는 잘 모릅니다.
주소로 검색하거나 카카오 키를 넣으세요.

## 컴퓨터

**디스크가 가득 찼을 때** - `df -h .` 로 남은 공간을 봅니다. 사진이 대부분이고 그다음이 백업입니다(14개 보관.
백업 스크립트에 다른 폴더를 지정하면 다른 곳에 저장합니다).

**정전 후** - 전부 자동으로 다시 시작됩니다. 아니라면: `docker compose up -d`.

**로그**

```sh
docker compose ps
docker compose logs --tail 60 app
docker compose logs --tail 60 wrangler
```

## 도움 요청하기

GitHub 에 이슈를 열고: 무엇을 했는지, 무엇을 기대했는지, 무슨 일이 일어났는지, 그리고
`./scripts/doctor.sh` 의 출력을 적어 주세요(이름, 사용자 이름, Tailscale 주소가 나오니 원하면 가리세요).
`.env`, 키, 비밀번호, 백업, 실제 영수증은 절대 넣지 마세요.
