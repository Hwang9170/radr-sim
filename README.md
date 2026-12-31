# 활주로 피해복구(RADR) 훈련 시뮬레이터

공습으로 파인 활주로 크레이터를 급속 복구하는 11단계 절차를 3D로 학습하고 평가하는 교육용 웹 시뮬레이터입니다.

| | 주소 |
|---|---|
| 안내 페이지 | https://hwang9170.github.io/radr-sim/ |
| 시뮬레이터 | https://hwang9170.github.io/radr-sim/sim/ |
| **유지보수 도구** | https://hwang9170.github.io/radr-sim/editor/ |
| **독립망(오프라인) 패키지** | https://github.com/Hwang9170/radr-sim/releases/download/offline/RADR-offline.zip |

## 인터넷이 없는 독립망에서 쓰기

모든 파일(3D 라이브러리, 글꼴 포함)이 사이트 안에 들어 있어 외부 인터넷 없이 동작합니다.

1. 인터넷 PC에서 [독립망 패키지](https://github.com/Hwang9170/radr-sim/releases/download/offline/RADR-offline.zip)를 받아 USB 등으로 옮깁니다 (약 7 MB, 사이트가 바뀔 때마다 자동 갱신).
2. 압축을 풀고 `RADR-START.bat`을 실행합니다. 설치할 것이 없습니다 (Windows 기본 PowerShell 사용).
3. 교육장 여러 PC에서 쓰려면 교관 PC에서 `RADR-LAN-SHARE.bat`을 관리자 권한으로 실행하고, 표시되는 주소로 접속합니다.

독립망에서는 유지보수 도구가 자동으로 **로컬 모드**가 되어, 「저장」을 누르면 그 서버의 `docs/sim/scenario.json`에 저장되고 `docs/sim/history/`에 버전이 쌓입니다. 자세한 내용은 패키지의 `README.txt`와 [MAINTENANCE.md](MAINTENANCE.md#8-독립망오프라인-운영)를 보세요.

## 내용을 바꾸고 싶다면

코드를 몰라도 **유지보수 도구**에서 바꿀 수 있습니다.

- 공법 순서 (단계 추가·삭제·순서 바꾸기, 설명·시간)
- 장비·인력·소품 추가와 수정 (기본 모델 9종, 색·크기, 실사 3D 모델(GLB) 불러오기, 제원)
- 애니메이션 (이동 경로, 관절 키프레임, 회전, 먼지, 자세, 진동, 공사 효과)
- 퀴즈 문항

장비·경로 지점은 블렌더처럼 기즈모를 끌거나 G·R·S 키로 옮기고, 바탕화면의 .glb 3D 모델은 미리보기에 끌어 놓으면 바로 장비가 됩니다. 교범·모델 자료는 [REFERENCES.md](REFERENCES.md)에 있습니다.

미리보기로 확인한 뒤 「사이트에 반영」을 누르면 1~2분 안에 사이트가 바뀝니다. 자세한 운영 방법은 [MAINTENANCE.md](MAINTENANCE.md)에 있습니다.

## 폴더 구조

```
docs/                  GitHub Pages(main 브랜치 /docs)와 Vercel이 그대로 서비스하는 폴더
  sim/index.html       시뮬레이터 엔진 (three.js r128, 빌드 없음)
  sim/scenario.json    ★ 시뮬레이터의 모든 내용: 단계·장비·인력·애니메이션·퀴즈
  sim/scenario-core.js 시나리오 규칙: 모델·관절 목록, 수식 계산, 검사 (시뮬레이터·도구·테스트가 함께 씀)
  vendor/              three.js r128, 글꼴 (외부 CDN 없이 동작하도록 함께 배포)
  sim/models/          유지보수 도구로 올린 3D 모델 파일(GLB)
  editor/              유지보수 도구
  index.html, assets/  안내 페이지 빌드 결과 (landing/ 에서 생성, 직접 고치지 말 것)
landing/               안내 페이지 소스 (Vite + React)
tests/                 자동 검사: validate.mjs(시나리오), *.spec.js(브라우저)
.github/workflows/     CI(push·PR마다), 사이트 정기 점검(매주 월요일)
```

## 로컬에서 실행

```bash
node tests/server.mjs            # http://localhost:4173/sim/ , /editor/
node tests/validate.mjs          # 시나리오 검사
cd tests && npm ci && npx playwright install chromium && npm test   # 브라우저 테스트
cd landing && npm ci && npm run build                               # 안내 페이지 다시 빌드 → docs/
```

안내 페이지 빌드(Vite 8)에는 Node.js 20.19 이상이 필요합니다 (CI는 Node 22).

`file://`로 직접 열면 `scenario.json`을 읽을 수 없으니 반드시 위 서버로 여세요.
