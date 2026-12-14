# 백업과 다른 컴퓨터로 옮기기

[English](../BACKUP.md) · **한국어**

영수증은 한 곳에만 있습니다: 내 컴퓨터의 `data` 폴더. 디스크와 SD 카드는 고장 납니다. 첫날에 백업을
설정하세요.

## 백업하기

```sh
./scripts/backup.sh
```

**보여야 하는 것:** `backup ok: .../backups/2026-01-31_0415 (...)`.

매일 밤 04:15 에 자동으로:

```sh
./scripts/backup-every-night.sh
```

최신 14개를 보관합니다. 다른 곳에 두려면 폴더를 지정합니다(예: 컴퓨터에 꽂아 둔 USB 디스크):

```sh
./scripts/backup-every-night.sh /mnt/usb/receipts-backups
```

끄기: `./scripts/backup-every-night.sh --off`. 마지막 실행 확인: `systemctl status receipts-backup.timer`.

## 백업 안에 든 것

날짜와 시간으로 이름 붙은 폴더에 파일 다섯 개:

| 파일 | 내용 |
|---|---|
| `receipt-wrangler.dump` | 모든 영수증, 품목, 카테고리, 계정. |
| `receipt-wrangler-roles.sql` | 데이터베이스 사용자. |
| `receipt-wrangler-files.tar.gz` | 영수증 사진. |
| `app-data.sqlite` | 앱이 따로 보관하는 것: 예산, 고정 지출, 서로 주고받은 돈, 가게 위치, 간단한 상품 이름, 내 그림. 로그인 정보는 빠집니다. |
| `settings.tar.gz` | `.env`(비밀값 포함), `custom` 폴더, `wrangler` 폴더. |

**백업에는 비밀값과 영수증이 암호화되지 않은 채로 들어 있습니다.** 컴퓨터 자체만큼 비공개로 보관하세요.
공개된 곳에 올리지 말고, 도움을 요청할 때 첨부하지도 마세요.

## 다른 곳에 사본 두기

같은 디스크에 있는 백업은 그 디스크가 고장 나면 소용없습니다. 가끔 `backups` 폴더를 다른 곳에 복사하세요.
평소 쓰는 컴퓨터에서:

```sh
scp -r yourname@receipts.local:receipts/backups ./receipts-backups
```

클라우드 드라이브에 올린다면 먼저 암호화하세요. 예:

```sh
tar cz -C backups 2026-01-31_0415 | gpg --symmetric --cipher-algo AES256 -o receipts-2026-01-31.tar.gz.gpg
```

3년 뒤에도 기억할 암호를 정하고, 종이에 적어 두세요.

## 백업 되돌리기 (같은 컴퓨터)

컴퓨터에 있는 영수증, 사진, 앱 데이터를 백업의 내용으로 **바꿉니다**.

```sh
./scripts/restore.sh backups/2026-01-31_0415
```

`RESTORE` 를 입력하라고 합니다. 끝나면 모두 다시 로그인합니다.

## 다른 컴퓨터로 옮기기

1. 새 컴퓨터에서 [INSTALL.md](INSTALL.md) 의 1, 2단계를 한 뒤 프로젝트를 받습니다:
   ```sh
   git clone https://github.com/nickchinaski/receipts-home.git receipts
   cd receipts
   ```
2. 가장 최근 백업 폴더를 새 컴퓨터의 `receipts/backups/` 로 복사합니다(`scp` 나 USB).
3. 백업에서 설정을 꺼냅니다. 반드시 설치 **전에** 해야 새 컴퓨터가 원래 비밀값을 씁니다(저장된 Gemini 키를
   여는 데 필요합니다):
   ```sh
   tar xzf backups/2026-01-31_0415/settings.tar.gz
   ```
4. 질문 없이 전부 시작합니다:
   ```sh
   ./install.sh --no-setup
   ```
5. 데이터를 되돌립니다:
   ```sh
   ./scripts/restore.sh backups/2026-01-31_0415
   ```
6. 접속을 다시 설정합니다(`./scripts/https-tailscale.sh` 또는 `./scripts/home-wifi.sh`). Tailscale 에서는
   관리 콘솔에서 새 컴퓨터에 예전 컴퓨터의 이름을 주지 않는 한 주소가 바뀝니다. 휴대폰에서 새 주소를 열고
   홈 화면에 다시 추가합니다.
7. `./scripts/doctor.sh`, 그리고 `./scripts/backup-every-night.sh`.

새 컴퓨터에 영수증이 전부 보이는 것을 확인한 뒤에 예전 컴퓨터를 끄세요.

## 백업을 한 번은 시험해 보세요

한 번도 되돌려 본 적 없는 백업은 백업이 아니라 희망입니다. Docker 가 있는 아무 컴퓨터에서 사본으로
"다른 컴퓨터로 옮기기"를 한 번 해 보고 결과를 확인하세요. 10분이면 됩니다.
