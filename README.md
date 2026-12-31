# 활주로 피해복구(RADR) 훈련 시뮬레이터

공습으로 파인 활주로 크레이터를 급속 복구하는 11단계 절차를 3D로 학습하고 평가하는 교육용 웹 시뮬레이터입니다.

| | 주소 |
|---|---|
| 안내 페이지 | https://hwang9170.github.io/radr-sim/ |
| 시뮬레이터 | https://hwang9170.github.io/radr-sim/sim/ |
| **유지보수 도구** | https://hwang9170.github.io/radr-sim/editor/ |

## 내용을 바꾸고 싶다면

코드를 몰라도 **유지보수 도구**에서 바꿀 수 있습니다.

- 공법 순서 (단계 추가·삭제·순서 바꾸기, 설명·시간)
- 장비·인력·소품 추가와 수정 (기본 모델 9종, 색·크기, 실사 3D 모델(GLB) 불러오기, 제원)
- 애니메이션 (이동 경로, 관절 키프레임, 회전, 먼지, 자세, 진동, 공사 효과)
- 퀴즈 문항

미리보기로 확인한 뒤 「사이트에 반영」을 누르면 1~2분 안에 사이트가 바뀝니다. 자세한 운영 방법은 [MAINTENANCE.md](MAINTENANCE.md)에 있습니다.

## 폴더 구조

```
docs/                  GitHub Pages(main 브랜치 /docs)와 Vercel이 그대로 서비스하는 폴더
  sim/index.html       시뮬레이터 엔진 (three.js r128, 빌드 없음)
  sim/scenario.json    ★ 시뮬레이터의 모든 내용: 단계·장비·인력·애니메이션·퀴즈
  sim/scenario-core.js 시나리오 규칙: 모델·관절 목록, 수식 계산, 검사 (시뮬레이터·도구·테스트가 함께 씀)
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
