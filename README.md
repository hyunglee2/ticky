# ticky

내 주식의 움직임을 전해 주는 데스크톱 펫

관심 종목을 캔들 모양 캐릭터 "티키"로 바꿔 화면 아래에 띄우는 Windows 데스크톱 앱입니다. 등락률에 따라 티키의 표정과 걸음이 바뀌어, 차트를 열지 않고도 오늘 시세를 확인할 수 있습니다.

- 웹사이트: https://ticky.coreluma.kr
- 다운로드: [최신 릴리스](https://github.com/hyunglee2/ticky/releases/latest)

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
- 미국 주식 주간거래 시세 (한국투자증권 앱키 필요, Windows 자격 증명에 저장)
- 다중 모니터, Windows 시작 시 자동 실행

## 기술 스택

- [Tauri 2](https://tauri.app) (Rust)
- React 19, TypeScript, Vite
- 시세: 네이버 증권(국내), Yahoo Finance(미국), 한국투자증권 Open API(미국 주간거래)

## 프로젝트 구조

```
src/            React 프런트엔드
  components/   화면 구성 요소 (티키, 설정, 미니게임 등)
  market/       시세 수신, 장 운영 시간
  ticky/        캐릭터 그림, 표정, 코스튬, 업종
src-tauri/      Rust 백엔드 (시세 요청, 종목 검색, 전체 화면 감지, 자동 실행)
landing/        랜딩페이지 소스
```

## 개발

필요 환경: Node.js, Rust, [Tauri 사전 요구 사항](https://tauri.app/start/prerequisites/)

```bash
npm install
npm run tauri dev      # 개발 실행
npm run tauri build    # 설치 파일 빌드 (src-tauri/target/release/bundle/nsis)
npm run landing        # 랜딩페이지 빌드 (landing/dist)
```

## 안내

티키의 말은 캐릭터의 혼잣말이며 투자 조언이 아닙니다.
