# Receipts

[English](README.md) · **한국어**

집에서 쓰는 돈을 관리하는 작은 개인용 앱입니다. 종이 영수증을 사진으로 찍으면 몇 초 뒤에 가게, 날짜,
품목 하나하나, 카테고리, 누가 냈는지까지 정리됩니다. 내가 가진 컴퓨터(라즈베리 파이면 충분합니다)에서
돌아가고, 휴대폰에서는 다른 앱처럼 씁니다.

<p>
  <img src="docs/img/home.png" width="190" alt="홈: 이번 달 지출, 남은 예산, 정산">
  <img src="docs/img/spending.png" width="190" alt="지출: 모든 영수증과 지출, 검색 가능">
  <img src="docs/img/stats.png" width="190" alt="통계: 예산, 일별, 카테고리별, 가게별">
  <img src="docs/img/prices.png" width="190" alt="가격: 상품별로 가게마다 얼마였는지">
</p>

*(화면은 가상의 사람과 영수증이 들어 있는 데모입니다.)*

> 앱 화면의 글자는 영어입니다. 검색은 한국어로도 되고, 영수증 읽기는 **한국 영수증(원화)** 에 맞춰져 있습니다.

## 무엇을 하나요

- **영수증 스캔**: 휴대폰 카메라로 찍습니다. 긴 영수증은 여러 장으로 나눠 찍으면 이어 붙입니다.
  Google Gemini가 읽고, 틀린 곳만 고치면 됩니다.
- **직접 입력**: 영수증이 없을 때(택시, 미용실, 월세).
- **고정 지출**: 월세, 통신비, 구독료는 매달 자동으로 들어갑니다.
- **정산**: 함께 쓴 돈은 반씩 나누고, "내 것만"은 정산에서 빠집니다. 서로 주고받은 돈을 기록하면
  정산이 끝납니다. 더치페이 앱이 따로 필요 없습니다.
- **예산**: 한 달 전체와 카테고리별.
- **통계**: 일별, 카테고리별, 가게별, 사람별, 원하는 기간. 스프레드시트(CSV)로 내보내기.
- **가격**: 상품마다 어느 가게에서 얼마였는지, 어디가 가장 쌌는지.
- **지도**: 돈을 어디서 썼는지.
- **확인**: 합계가 품목과 안 맞는 영수증, 미래 날짜, 두 번 들어간 영수증을 알려 줍니다.
- 영어·한국어 검색, 라이트/다크, 아이폰과 안드로이드 홈 화면 앱.

한집에 사는 한두 명을 위해 만들었습니다. 통화 기호, 시간대, 카테고리, 읽기 지시문까지 바꿀 수 있습니다:
[docs/ko/CUSTOMIZE.md](docs/ko/CUSTOMIZE.md).

## 2분 만에 구경하기 (계정 없이, 가상 데이터)

[Docker](https://docs.docker.com/get-docker/)가 있는 아무 컴퓨터에서:

```sh
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
docker compose -f docker-compose.demo.yml up --build
```

<http://localhost:9091> 을 엽니다. 아무것도 저장되지 않습니다. `Ctrl+C` 로 끕니다.

## 실제로 설치하기

필요한 것:

1. **항상 켜져 있는 컴퓨터** - 라즈베리 파이 4/5, 안 쓰는 노트북, 미니 PC, NAS, 또는 작은 임대 서버(VPS).
   메모리 2GB 이상, 64비트 리눅스. [어떤 걸 고를까요?](docs/ko/INSTALL.md#1-컴퓨터-고르기)
2. **Google Gemini API 키** - 무료로 만들 수 있고, 사진을 읽는 데 씁니다.
3. **30분 정도.**

그 컴퓨터에서:

```sh
git clone https://github.com/nickchinaski/receipts-home.git receipts
cd receipts
./install.sh
```

설치 프로그램이 컴퓨터를 확인하고, 허락하면 Docker를 설치하고, 무작위 비밀값을 만들고, 전부 시작한 뒤
몇 가지를 묻습니다(이름, 비밀번호, Gemini 키). 끝나면 명령 하나로 휴대폰에 올립니다:

```sh
./scripts/https-tailscale.sh     # 어디서나, 비공개, https (추천)
./scripts/home-wifi.sh           # 또는: 집 와이파이에서만
```

**처음 해 보는 분을 위한 전체 안내는 [docs/ko/INSTALL.md](docs/ko/INSTALL.md) 에 있습니다.**

### AI 도우미에게 맡기기

이 저장소에는 AI 도우미용 안내서 [AGENTS.md](AGENTS.md) 가 있습니다. 파일을 읽고 명령을 실행할 수 있는
도우미(Claude Code, Codex, Cursor, Gemini CLI 등)로 이 폴더를 열고 이렇게 말하세요:

> 이거 설치하는 거 도와줘. AGENTS.md 를 따라서 해 줘.

컴퓨터를 확인하고, 단계를 실행하고, 무엇을 하는지 설명하고, 직접 해야 하는 부분(Gemini 키 만들기,
Tailscale 로그인)은 어디를 누르면 되는지 알려 줍니다. 비밀번호와 키는 채팅이 아니라 터미널에 직접 입력합니다.

## 자주 쓰는 명령

| | |
|---|---|
| `./scripts/doctor.sh` | 다 괜찮은지 점검합니다. 비밀값은 출력하지 않습니다. |
| `./scripts/setup.sh` | 두 번째 사람 추가, Gemini 키 추가/교체. |
| `./scripts/backup.sh` | 지금 백업. `./scripts/backup-every-night.sh` 는 매일 밤 자동 백업. |
| `./scripts/restore.sh <폴더>` | 백업 되돌리기. |
| `./scripts/update.sh` | 백업 후 최신 버전으로 업데이트. |
| `./scripts/reset-password.sh` | 비밀번호를 잊었을 때. |

## 안내서

- [설치, 한 단계씩](docs/ko/INSTALL.md)
- [앱 사용법](docs/ko/USING.md)
- [내 것으로 만들기: 이름, 아이콘, 카테고리, 통화, 지도](docs/ko/CUSTOMIZE.md)
- [백업과 다른 컴퓨터로 옮기기](docs/ko/BACKUP.md)
- [문제가 생겼을 때](docs/ko/TROUBLESHOOTING.md)
- [구조와 밖으로 나가는 데이터 (영어)](docs/ARCHITECTURE.md)

## 내 데이터

모든 것은 내 컴퓨터의 `data` 폴더에 저장됩니다. 밖으로 나가는 것은 다음 두 가지뿐입니다.

- **영수증 사진은 Google Gemini 로** 갑니다(읽기 위해, 내 API 키로). 무료 등급에서는 Google이 보낸 내용을
  제품 개선에 쓸 수 있고, 유료 키에서는 쓰지 않습니다. [Google 약관](https://ai.google.dev/gemini-api/terms)을
  읽고 결정하세요.
- **지도에서 찾는 가게 이름**은 OpenStreetMap 으로, 카카오 키를 넣었다면 카카오로 갑니다.

우리 쪽 계정도, 수집도, 서버도 없습니다. 이것은 여러분의 복사본입니다.

## 기반

- [Receipt Wrangler](https://receiptwrangler.io) 가 영수증을 저장하고 Gemini 와 통신합니다. 이 프로젝트는
  그 위에 휴대폰 앱과, 둘을 함께 설치하는 스크립트를 더한 것입니다.
- PostgreSQL, Redis, FastAPI. 지도 타일과 장소 검색은 [OpenStreetMap](https://www.openstreetmap.org/copyright) 기여자.

## 라이선스

[MIT](LICENSE). 자유롭게 쓰고, 고치고, 나누세요. 보증은 없습니다. 백업을 꼭 하세요.
