# 설치, 한 단계씩

[English](../INSTALL.md) · **한국어**

서버를 한 번도 만들어 본 적이 없다고 가정하고 썼습니다. 위에서 아래로 따라 하세요. 각 단계마다 다음으로
넘어가기 전에 무엇이 보여야 하는지 적어 두었습니다. 30분쯤 걸리고, 대부분은 기다리는 시간입니다.

> 안내를 받고 싶다면, 명령을 실행할 수 있는 AI 도우미로 이 폴더를 열고
> *"이거 설치하는 거 도와줘. AGENTS.md 를 따라서 해 줘."* 라고 말하세요.

**끝나면:** 휴대폰 홈 화면에 Receipts 앱이 생깁니다. 열어서 영수증을 찍으면 정리됩니다. 사진과 숫자는
내 컴퓨터에 있습니다.

1. [컴퓨터 고르기](#1-컴퓨터-고르기)
2. [컴퓨터 준비](#2-컴퓨터-준비)
3. [Gemini 키 만들기](#3-gemini-키-만들기)
4. [설치](#4-설치)
5. [휴대폰에 올리기](#5-휴대폰에-올리기)
6. [첫 영수증 스캔](#6-첫-영수증-스캔)
7. [백업 켜기](#7-백업-켜기)

---

## 1. 컴퓨터 고르기

Receipts 는 **항상 켜져 있는** 컴퓨터가 필요합니다. 앱을 열 때마다 휴대폰이 그 컴퓨터와 통신하기
때문입니다. 아래 중 아무거나 됩니다. 64비트 리눅스, 메모리 2GB, 디스크 몇 GB면 충분합니다.

| | 이런 분께 | 비용 | 알아둘 점 |
|---|---|---|---|
| **라즈베리 파이 4 또는 5** (2GB 이상) | 대부분의 집. 조용하고 작고 전기를 거의 안 씁니다. | 한 번에 8~15만 원 | 좋은 전원 어댑터를 쓰세요. 오래 쓰려면 SD 카드보다 SSD가 안전합니다. |
| **안 쓰는 노트북 / 미니 PC** | 이미 갖고 있을 때. | 무료 | Ubuntu 나 Debian 을 설치합니다. 덮개를 닫아도 잠들지 않게 설정합니다. |
| **NAS** (Synology, QNAP 등) | 집에 이미 NAS가 있을 때. | 무료 | Docker(Compose 포함)와 SSH 접속이 되어야 합니다. 직접 시험해 보지는 못했습니다. |
| **임대 서버 (VPS)** | 집에 기기를 두고 싶지 않을 때. 집 인터넷이 끊겨도 됩니다. | 월 5천~8천 원 | 영수증이 데이터 센터에 있게 됩니다. **반드시** Tailscale(5A 단계)로만 접속하고, 앱 포트를 인터넷에 열지 마세요. |

잘 모르겠다면: **집에 두고 싶으면 라즈베리 파이, 아니면 VPS.** 메모리 2GB, Ubuntu 24.04 인 가장 작은
VPS면 충분합니다.

윈도우나 맥 컴퓨터는 [2분 데모](../../README.ko.md#2분-만에-구경하기-계정-없이-가상-데이터)에는 괜찮지만,
설치 프로그램은 리눅스용이고 잠드는 노트북은 이 용도에 맞지 않습니다.

이 프로젝트는 라즈베리 파이 4, Raspberry Pi OS(64비트)에서 개발하고 시험했습니다.

## 2. 컴퓨터 준비

최종적으로 **그 컴퓨터에서** 명령을 입력해야 합니다. 보통은 평소 쓰는 컴퓨터에서 SSH로 접속해서 합니다.

### 라즈베리 파이

1. 평소 쓰는 컴퓨터에 **Raspberry Pi Imager** 를 설치합니다 (<https://www.raspberrypi.com/software/>).
2. 파이 모델, **Raspberry Pi OS (64-bit)** ("Lite"면 충분), SD 카드나 SSD를 고릅니다.
3. 설정을 바꾸겠냐고 물으면 "예"를 누르고: 호스트 이름(예: `receipts`), 사용자 이름과 비밀번호,
   (랜선을 안 쓰면) 와이파이를 넣고, *Services* 에서 **Enable SSH** 를 체크합니다.
4. 카드를 굽고, 파이에 꽂고, 전원을 연결하고 2분 기다립니다.

### 안 쓰는 노트북 / 미니 PC

USB로 **Ubuntu Server 24.04** 나 **Debian 12/13** (64비트)을 설치합니다. 설치 중 "Install OpenSSH server"
를 체크하세요. 노트북은 덮개를 닫아도 잠들지 않게 합니다:

```sh
sudo sed -i 's/^#\?HandleLidSwitch=.*/HandleLidSwitch=ignore/' /etc/systemd/logind.conf
sudo systemctl restart systemd-logind
```

### VPS

메모리 2GB, **Ubuntu 24.04** 인 가장 작은 서버를 만듭니다. 주소와 로그인 방법은 업체가 알려 줍니다.
방화벽 기능이 있으면 **SSH(22번 포트)만** 허용하세요. 다른 것은 열 필요가 없습니다. Tailscale 은 열린
포트가 필요 없습니다.

### 접속하기

평소 쓰는 컴퓨터에서 터미널(윈도우: *PowerShell*, 맥: *터미널*)을 열고, 내 사용자 이름과 컴퓨터의
이름이나 주소로:

```sh
ssh yourname@receipts.local
```

정한 비밀번호를 입력하고(입력하는 동안 아무것도 안 보입니다) Enter.

**보여야 하는 것:** `$` 로 끝나는 프롬프트. 이제부터는 전부 여기에 입력합니다.

## 3. Gemini 키 만들기

Gemini 는 사진을 읽는 Google 서비스입니다. 내 키로 사용합니다.

1. <https://aistudio.google.com/apikey> 를 열고 Google 계정으로 로그인합니다.
2. **Create API key** 를 누릅니다.
3. 키(긴 영문·숫자 한 줄)를 복사하고 페이지는 열어 둡니다. 4단계에서 붙여 넣습니다.

만드는 것은 무료이고, 가정의 영수증 정도는 무료 등급으로 충분합니다. 무료 등급에서는 Google이 보낸 내용을
제품 개선에 쓸 수 있습니다. 원하지 않으면 키에 결제를 설정하세요(영수증 한 장에 1원도 안 듭니다).

키는 비밀번호처럼 다루세요. 채팅, 메일, 스크린샷에 넣지 마세요.

## 4. 설치

2단계의 컴퓨터에서:

```sh
sudo apt update && sudo apt install -y git curl
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
./install.sh
```

무슨 일이 일어나고 무엇을 묻는지:

| 화면에 나오는 말 | 할 일 |
|---|---|
| *Docker is not installed. Install Docker now?* | `y` 를 입력합니다. Docker 는 앱의 각 부분을 실행하는 프로그램입니다. 로그아웃 후 다시 로그인하라고 하면 그렇게 하고 `./install.sh` 를 한 번 더 실행합니다. |
| *Your time zone [Asia/Seoul]:* | 맞으면 Enter, 아니면 내 시간대를 입력합니다. |
| *Downloading and building* | 기다립니다. 라즈베리 파이에서는 처음에 5~10분. |
| *Your name, as the app will show it* | 이름이나 별명. |
| *Username to sign in with* | 짧게, 영문 소문자로. Enter 를 누르면 제안된 값을 씁니다. |
| *Password* (두 번) | 8자 이상. 입력하는 동안 안 보입니다. 휴대폰에서 입력할 비밀번호입니다. |
| *Add a second person?* | 같이 사는 사람이 있으면 `y`. 그 사람의 이름과 사용자 이름을 넣고, 비밀번호는 본인이 직접 입력하게 하세요. "Will they use the app on their own phone?" 에 *no* 라고 하면 "돈을 낸 사람"으로만 표시됩니다. |
| *Gemini API key* | 3단계의 키를 붙여 넣고(안 보입니다) Enter. |

**끝 무렵에 보여야 하는 것:**

```
  [ok] Google accepted the key. Model: ...
Done.
  People: ...
  Scanning receipts: on
```

그리고 `Installed.` 로 시작하는 상자.

메시지와 함께 멈추면 읽어 보세요. 무엇을 하면 되는지 적혀 있습니다. `./install.sh` 는 다시 실행해도
언제나 안전합니다. `./scripts/doctor.sh` 는 전체를 점검하고 빠진 것을 알려 줍니다.

## 5. 휴대폰에 올리기

지금은 앱이 그 컴퓨터 안에서만 응답합니다. 휴대폰이 어떻게 접속할지 고르세요.

### A. 어디서나, 비공개, https - Tailscale (추천)

Tailscale 은 내 기기들을 하나의 사설 네트워크로 묶어 주는 무료 서비스입니다. 집에서도 회사에서도 해외에서도
휴대폰으로 앱에 접속할 수 있고, 다른 사람은 접속할 수 없습니다. 진짜 `https` 주소도 생기는데, 휴대폰이 앱으로
제대로 설치하려면 이것이 필요합니다.

1. <https://tailscale.com> 에서 **계정을 만듭니다** (무료 "Personal" 플랜. Google, Apple, Microsoft,
   GitHub 계정으로 로그인).
2. **컴퓨터에서** Tailscale 을 설치하고 계정에 연결합니다:
   ```sh
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   ```
   링크가 출력됩니다. 브라우저에서 열고 기기를 승인합니다.
3. **Tailscale 관리 콘솔**에서 <https://login.tailscale.com/admin/dns> 를 엽니다:
   **MagicDNS** 가 꺼져 있으면 켜고, 아래쪽의 **Enable HTTPS** 를 누릅니다.
4. **다시 컴퓨터에서:**
   ```sh
   ./scripts/https-tailscale.sh
   ```
   **보여야 하는 것:** `https://receipts.tail1234.ts.net` 같은 내 주소가 적힌 상자.
5. **각 휴대폰에서:** App Store 나 Play 스토어에서 **Tailscale** 앱을 설치하고, 같은 계정으로 로그인하고,
   켭니다. 그다음 상자에 나온 주소를 Safari(아이폰)나 Chrome(안드로이드)에서 엽니다.

**두 번째 사람**은 한 번 내 사설 네트워크에 들어와야 합니다. 관리 콘솔에서 사용자로 *초대*하거나
(Users -> Invite), 이 기기만 그 사람의 Tailscale 계정과 *공유*합니다(Machines -> 기기의 `...` 메뉴 -> Share).
그런 다음 그 사람도 Tailscale 앱을 설치하고 로그인해서 같은 주소를 엽니다.

### B. 집에서만, 와이파이로

어디에도 계정이 필요 없지만, 휴대폰이 집 와이파이에 연결되어 있을 때만 되고 `https` 가 아닙니다.
**VPS 에서는 쓰지 마세요.**

```sh
./scripts/home-wifi.sh
```

**보여야 하는 것:** `http://192.168.1.50:9090` 같은 주소가 적힌 상자. 각 휴대폰에서 엽니다.

B로 시작했다가 나중에 A로 바꿀 수 있습니다: `./scripts/home-wifi.sh --off` 를 실행한 뒤 A를 하세요.

### 홈 화면에 추가

주소를 열고 4단계의 사용자 이름과 비밀번호로 로그인한 다음:

- **아이폰 (Safari):** 공유 버튼 -> **홈 화면에 추가** -> 추가.
- **안드로이드 (Chrome):** 점 세 개 메뉴 -> **홈 화면에 추가** 또는 **앱 설치**.

이제부터는 다른 앱처럼 아이콘으로 엽니다.

## 6. 첫 영수증 스캔

1. 큰 **+** 를 누르고 **Scan receipt** 를 고릅니다.
2. 영수증 전체를 평평하게, 밝은 곳에서 찍습니다. 긴 영수증은 위에서 아래로 조금씩 겹치게 여러 장 찍습니다.
3. 누가 냈는지 고르고 보냅니다. 읽는 데 몇 초에서 1분 걸립니다.
4. 영수증을 열어 한 번 봅니다. 품목이나 합계가 틀렸으면 거기서 고칩니다.

더 자세한 내용: [앱 사용법](USING.md).

## 7. 백업 켜기

명령 하나로 매일 밤 백업합니다:

```sh
./scripts/backup-every-night.sh
```

백업은 앱 옆의 `backups` 폴더에 쌓입니다. 디스크는 고장 날 수 있으니 가끔 그 폴더를 다른 곳에 복사해
두세요. 방법과 되돌리는 방법은 [BACKUP.md](BACKUP.md) 에 있습니다.

---

## 나중에

- **업데이트:** `./scripts/update.sh` (먼저 백업합니다).
- **점검:** `./scripts/doctor.sh`.
- **두 번째 사람을 나중에 추가하거나 Gemini 키 바꾸기:** `./scripts/setup.sh`.
- **비밀번호를 잊었을 때:** `./scripts/reset-password.sh`.
- **이름, 아이콘, 카테고리, 통화, 지도 바꾸기:** [CUSTOMIZE.md](CUSTOMIZE.md).
- **문제가 생겼을 때:** [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
- **전부 멈추기:** `receipts` 폴더에서 `docker compose down`. 다시 시작: `docker compose up -d`.
  컴퓨터가 재시작되면 자동으로 다시 켜집니다.
- **완전히 지우기:** `docker compose down` 후 `receipts` 폴더를 삭제합니다(안의 `data` 폴더는 `sudo` 가
  필요합니다). 영수증도 함께 지워집니다.
