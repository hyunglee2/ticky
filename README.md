<div align="center">

# ticky

<img src="src-tauri/icons/128x128@2x.png" width="128" alt="ticky icon">

</div>

<p align="center">
    관심 종목을 캔들 모양 캐릭터 티키로 바꿔 화면 아래에 띄우는 Windows 데스크톱 펫입니다.
    <br>
    등락률에 따라 표정과 걸음이 바뀌어, 차트를 열지 않고도 오늘 시세를 확인할 수 있습니다.
    <br>
    <br>
    <a href="https://github.com/hyunglee2/ticky/releases/latest">다운로드</a>
    ·
    <a href="https://ticky.coreluma.kr">웹사이트</a>
    ·
    <a href="https://github.com/hyunglee2/ticky/issues/new">버그 제보</a>
</p>

![화면 아래를 걸어 다니는 티키들](docs/street.svg)

## 목차
- [설치](#설치)
- [사용 방법](#사용-방법)
- [주요 기능](#주요-기능)
- [티키와 놀기](#티키와-놀기)
- [개발](#개발)
- [크레딧](#크레딧)
- [라이선스](#라이선스)
- [안내](#안내)

## 설치

[최신 릴리스](https://github.com/hyunglee2/ticky/releases/latest)에서 `ticky-setup.exe`를 받아 실행합니다.

- 지원 환경: Windows 10, 11 (x64)
- 코드 서명이 적용되지 않아 Windows SmartScreen 경고가 표시될 수 있습니다. "추가 정보 → 실행"을 선택하면 설치를 진행할 수 있습니다.
- 미국 주식은 장전·정규장·장후·야간(한국 낮 시간)까지 하루 23시간 시세가 업데이트됩니다. 야간 시세가 없는 종목은 설정 → 시세 연결에서 한국투자증권 앱키를 연결하면 주간거래 시세로 볼 수 있습니다.

## 사용 방법

설치 후 실행하면 화면 오른쪽 아래에 ticky 로고가 나타납니다. 로고를 눌러 설정을 열고 관심 종목을 검색해 추가하면, 종목마다 티키가 한 명씩 화면 아래를 걸어 다닙니다.

티키의 표정은 그날 등락률에 따라 9단계로 바뀝니다. 많이 오를수록 들썩이며 빨리 걷고, 많이 내리면 느려지다 녹아내립니다.

![등락률별 9단계 표정](docs/moods.svg)

## 주요 기능

- 관심 종목별 캔들 캐릭터 표시 (최대 20개 등록, 화면 표시 5개)
- 등락률에 따른 9단계 표정 및 이동 속도 변화
- 5분 내 ±3% 급등락 시 알림 표시
- 국내 7초, 미국 15초 주기 시세 갱신
- 동일 업종 캐릭터 간 대화 (14개 업종)
- 장 마감 후 수면, 주말·휴장일 휴식 모드
- 퇴근 모드: 캐릭터 숨김 및 시세 목록만 표시
- 전체 화면 앱 실행 시 자동 숨김
- 코스튬
- 미니게임: 인형뽑기, 티키 달리기
- 미국 주식 하루 23시간 시세 (야간 포함), 야간 시세가 없는 종목은 한국투자증권 주간거래 시세 (앱키 필요, Windows 자격 증명에 저장)
- 다중 모니터, Windows 시작 시 자동 실행
- 새 버전 확인 및 앱 안에서 업데이트

## 티키와 놀기

### 옷 입히기

머리, 얼굴, 목, 몸 부위별로 23종의 코스튬을 입힐 수 있습니다. 옷을 입히면 티키가 한마디씩 반응합니다.

![코스튬을 입은 티키들](docs/outfits.svg)

### 인형뽑기

걸어 다니는 티키를 집게로 뽑아 출구에 넣는 미니게임입니다. 출구에 들어간 티키는 30초 동안 선물 상자 옷을 입고, 30초 안에 다섯 명을 모두 넣으면 미션 성공입니다.

![인형뽑기 플레이 화면](docs/claw.gif)

### 티키 달리기

다가오는 캔들을 뛰어넘는 미니게임입니다. 오래 버틸수록 속도가 빨라지고, 달린 거리만큼 수익률이 올라갑니다. 캔들에 부딪히면 게임이 끝납니다.

![티키 달리기 플레이 화면](docs/run.gif)

두 게임 모두 로고 메뉴에서 바로 시작할 수 있습니다.

## 개발

[Tauri 2](https://tauri.app)(Rust)와 React 19, TypeScript, Vite로 만들었습니다. 시세는 네이버 증권(국내·미국), Yahoo Finance(네이버가 안 될 때와 지수), 한국투자증권 Open API(미국 주간거래)에서 가져옵니다.

필요 환경: Node.js, Rust, [Tauri 사전 요구 사항](https://tauri.app/start/prerequisites/)

```bash
npm install
npm run tauri dev      # 개발 실행
npm run tauri build    # 설치 파일 빌드 (src-tauri/target/release/bundle/nsis)
npm run release        # 서명된 릴리스 빌드 + 업로드 파일 준비 (bundle/upload)
npm run landing        # 랜딩페이지 빌드 (landing/dist)
node docs/readme-art.mjs   # README 이미지 생성 (docs/*.svg)
```

### 릴리스

앱은 GitHub Releases의 `latest.json`으로 새 버전을 확인하고, 있으면 로고 메뉴에 업데이트 항목을 표시합니다.

1. `src-tauri/tauri.conf.json`의 `version` 올리기
2. `npm run release` (업데이트 서명 키 `~/.tauri/ticky.key` 필요)
3. `v<버전>` 태그로 GitHub 릴리스를 만들고 `bundle/upload`의 `ticky-setup.exe`, `latest.json` 업로드

### 구조

```
src/            React 프런트엔드
  components/   화면 구성 요소 (티키, 설정, 미니게임 등)
  market/       시세 수신, 장 운영 시간
  ticky/        캐릭터 그림, 표정, 코스튬, 업종
src-tauri/      Rust 백엔드 (시세 요청, 종목 검색, 전체 화면 감지, 자동 실행)
landing/        랜딩페이지 소스
docs/           README 이미지
scripts/        릴리스 스크립트
```

## 크레딧

티키 캐릭터와 코스튬은 이 프로젝트의 오리지널 그림으로, 코드([src/ticky/art.ts](src/ticky/art.ts))로 그립니다.

사용한 폰트는 모두 [SIL Open Font License 1.1](https://openfontlicense.org)로 배포됩니다.

- [Fredoka](https://fonts.google.com/specimen/Fredoka): 로고, 게임 화면 글자
- [Gaegu](https://fonts.google.com/specimen/Gaegu): 말풍선 손글씨
- [Pretendard](https://github.com/orioncactus/pretendard): 앱 본문
- [IBM Plex Sans KR](https://fonts.google.com/specimen/IBM+Plex+Sans+KR): 랜딩페이지 본문

시세 데이터는 네이버 증권, Yahoo Finance, 한국투자증권 Open API에서 가져옵니다.

## 라이선스

[MIT License](LICENSE)

## 안내

티키의 말은 캐릭터의 혼잣말이며 투자 조언이 아닙니다.
