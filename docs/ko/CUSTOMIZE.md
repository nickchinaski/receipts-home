# 내 것으로 만들기

[English](../CUSTOMIZE.md) · **한국어**

대부분의 설정은 프로젝트 폴더의 `.env` 파일 하나에 있습니다. `nano .env` 로 열어 한 줄을 고치고
저장(`Ctrl+O`, Enter, `Ctrl+X`)한 다음 적용합니다:

```sh
docker compose up -d
```

`.env` 는 절대 공유하지 마세요. 처음 네 줄이 내 비밀값입니다.

## 이름

```
APP_NAME=우리집
```

로그인 화면, 브라우저 탭, 아이콘 아래에 표시됩니다. 이미 홈 화면에 추가한 휴대폰은 아이콘을 지우고
다시 추가해야 새 이름이 보입니다.

## 아이콘

정사각형 그림(512픽셀 이상)을 `icon.png` (또는 `icon.jpg`, `icon.webp`)라는 이름으로 `custom` 폴더에
넣습니다. 그다음:

```sh
docker compose restart app
```

그림은 가운데 정사각형으로 잘립니다. 휴대폰에서는 홈 화면의 앱을 지우고 다시 추가하면 새 아이콘이
보입니다. 파일을 지우고 재시작하면 기본 아이콘으로 돌아갑니다. `custom` 안의 것은 전부 내 컴퓨터에만
남습니다(git 이 무시합니다).

## 내 그림

앱에서: 오른쪽 위 내 그림 -> **Your picture**. 이모지를 고르거나 이니셜을 그대로 둡니다. 각자 정합니다.

## 사람과 이름

사람은 Receipt Wrangler 의 계정입니다.

- **두 번째 사람 추가:** `./scripts/setup.sh`.
- **표시 이름이나 비밀번호 변경:** Receipt Wrangler 를 열고(앱 메뉴 -> Advanced, 또는 접속 스크립트가
  출력한 주소) 소유자로 로그인한 뒤 설정에서 Users 를 찾습니다.
- **비밀번호를 잊었을 때:** `./scripts/reset-password.sh`.

이 앱은 한 그룹에서 모든 것을 함께 쓰는 한두 명을 기준으로 만들고 시험했습니다.

## 카테고리

설치하면 11개가 만들어집니다: Groceries, Household supplies, Eating out, Cafe & snacks, Personal care,
Health & pharmacy, Home & furniture, Clothing, Transport, Entertainment, Other.

Receipt Wrangler 의 Categories 에서 바꿉니다. Gemini 는 거기 있는 것 중에서, 각 카테고리의 설명을 참고해
고르므로 설명을 분명하게 쓰세요. 알아둘 두 가지:

- 위 11개 이름은 앱에서 고유한 색과 아이콘이 있습니다. 다른 이름의 카테고리도 똑같이 동작하지만
  중립적인 색과 아이콘으로 표시됩니다.
- **새로 설치할 때** 내 목록으로 시작하려면 `./install.sh` 를 실행하기 전에 `wrangler/categories.json` 을 고치세요.

## 통화와 시간대

```
CURRENCY_SYMBOL=₩
TZ_NAME=Asia/Seoul
```

둘 중 하나를 바꾼 뒤에는 `docker compose up -d` 를 실행하고, 이어서 `./scripts/setup.sh` 를 실행하세요.
Receipt Wrangler 에도 같은 값이 들어갑니다.

금액은 **정수**입니다. 원화 기준으로 만들었습니다. 엔화도 같은 방식으로 됩니다. 소수점이 있는
통화(달러, 유로)는 아직 제대로 지원하지 않습니다.

## 다른 나라 영수증

Gemini 에게 시키는 내용은 `wrangler/prompt.txt` 에 있습니다. 한국 영수증을 기준으로 적혀 있습니다(합계 위치,
할인 표기, 한국어 상품명을 유지하고 영어 이름 추가). 다른 나라 영수증에 맞게 고친 뒤 `./scripts/setup.sh` 를
실행하면 새 내용이 저장됩니다.

조심해서 고치고, 출력 항목은 그대로 두세요. 앱이 그 항목에 의존합니다. 고칠 때마다 영수증 몇 장을 스캔해서
비교해 보세요.

가게 이름은 `app/server/stores.py` 의 한국 체인 목록으로 짧게 바뀝니다("이마트" -> "Emart"). 여기에 체인을
추가하고 `docker compose up -d --build app` 으로 다시 빌드하세요.

## Gemini 모델

사진을 읽는 모델은 설정 단계에서 `.env` 의 `GEMINI_MODEL` 값으로 한 번 정해집니다. 나중에 바꾸려면:
Receipt Wrangler 설정의 Receipt Processing Settings 에서 "Gemini (Receipts app)" 을 열고 모델을 바꿉니다.
큰 모델일수록 긴 영수증을 더 꼼꼼히 읽고 시간이 더 걸립니다.

## 카카오맵과 가게 검색 (한국)

키가 없으면 지도와 가게 검색에 OpenStreetMap 을 쓰는데, 한국의 작은 가게는 잘 모릅니다. 카카오 키를 넣으면
가게를 이름으로 찾고 지도도 카카오맵이 됩니다.

1. <https://developers.kakao.com> 에 로그인하고 애플리케이션을 만듭니다.
2. 애플리케이션 설정에서 키를 찾습니다. **REST API 키**와 **JavaScript 키**를 `.env` 에 넣습니다:
   ```
   KAKAO_REST_KEY=...
   KAKAO_JS_KEY=...
   ```
3. JavaScript 키에, 앱을 여는 주소(예: `https://receipts.tail1234.ts.net`)를 허용할 웹 사이트 도메인으로
   등록합니다.
4. 애플리케이션에서 **카카오맵** API 를 켭니다(카카오맵 -> 사용 설정 ON).
5. `docker compose up -d`

지도가 회색이면 3번이나 4번이 빠진 것입니다. `./scripts/doctor.sh` 로 키가 설정됐는지 볼 수 있습니다.

## 주소와 포트

```
BIND_ADDRESS=127.0.0.1
APP_PORT=9090
WRANGLER_PORT=9082
```

컴퓨터의 다른 프로그램이 이미 쓰는 포트라면 바꾸고, 접속 스크립트(`./scripts/https-tailscale.sh` 또는
`./scripts/home-wifi.sh`)를 다시 실행하세요. `BIND_ADDRESS` 는 그 스크립트들에 맡기세요.

## 메뉴의 링크

`LINK_WRANGLER`(접속 스크립트가 채움)와 `LINK_ANALYSIS`(직접 운영하는 Metabase 같은 분석 도구가 있다면)는
앱 메뉴의 **Advanced** 아래에 항목을 추가합니다.

## 앱 자체를 고치기

앱은 평범한 Python(FastAPI)과 평범한 JavaScript 로 되어 있고 빌드 단계가 없습니다:
[ARCHITECTURE.md](../ARCHITECTURE.md) (영어). 고친 뒤 `docker compose up -d --build app`.
가상 데이터로 확인하려면: `docker compose -f docker-compose.demo.yml up --build`.
