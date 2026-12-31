# 참고 자료 (유지보수 담당자용)

시뮬레이터 내용(절차·수치·퀴즈)을 고칠 때 확인할 공개 자료와, 실사 3D 모델을 준비하는 방법입니다.
**교범 내용은 부대 지침이 우선입니다.** 아래 자료는 확인용이며, 시뮬레이터의 수치는 교관·담당 부서가 검토한 뒤 바꿉니다.

## 1. 활주로 피해복구(RADR) 공개 자료

| 자료 | 내용 | 링크 |
|---|---|---|
| AFTTP 3-32.17 (2023.10, 초안 표기) | 크레이터·스폴 급속 복구 절차, 크레이터별 복구 시간, 최소운용활주로(MAOS) 개념 | [e-publishing.af.mil](https://static.e-publishing.af.mil/production/1/af_a4/publication/afttp3-32.17/afttp3-32.17.pdf) |
| AFTTP 3-32.18 | 관련 TTP 후속 문서 | [e-publishing.af.mil](https://static.e-publishing.af.mil/production/1/af_a4/publication/afttp3-32.18/afttp3-32.18.pdf) |
| Interim AF RDR TTP Rev 17.0 (2023.8) | 표준 크레이터 8.5 ft × 8.5 ft × 24 in 복구 시간, 유동성 채움재(flowable fill) 슈퍼색 타설, 급속경화 콘크리트 캡 | [wbdg.org](https://stg.wbdg.org/FFC/DOD/STC/interim_af_rdr_ttp_rev17.0_Aug_23.pdf) |
| TSPWG M 3-270-01.21-05 | 50 °F 미만 저온 캡핑, 혼합수 온도(70~80 °F), 승인된 급속경화 콘크리트, 촉진제 | [wbdg.org](https://www.wbdg.org/FFC/DOD/STC/TSPWG_PM_3-270-01.21-05.pdf) |
| ERDC/GSL TR-16-33 | 급속경화 유동성 채움재를 표면 캡으로 쓴 시험 (F-15 하중 모사) | [DTIC](https://apps.dtic.mil/sti/pdfs/AD1023407.pdf) |
| ERDC/GSL TR-18-26 | 저온에서의 재료 성능 | [DTIC](https://apps.dtic.mil/sti/pdfs/AD1061970.pdf) |
| ERDC/GSL TR-19-39 | 캡 표면 스크리드 마감, 평탄도 검사 허용 ±0.75 in | [DTIC](https://apps.dtic.mil/sti/pdfs/AD1081350.pdf) |
| Silver Flag 훈련 사진 (2021) | 유동성 채움재 위 10 in 급속경화 콘크리트 캡 타설·마감 | [afmc.af.mil](https://www.afmc.af.mil/News/Photos/igphoto/2002844478) |

퀴즈·절차를 보완할 때 쓸 만한 항목: 표준 크레이터 크기, 캡 두께, 평탄도 허용 오차, 저온(50 °F 미만) 절차, 유동성 채움재 사용.
반영할 때는 유지보수 도구의 「퀴즈」·「공정 순서」에서 고치고, 해설에 근거를 적어 두세요.

## 2. 실사 3D 모델 준비 (블렌더)

유지보수 도구는 GLB(glTF 바이너리) 파일을 그대로 씁니다. 바탕화면의 .glb 파일을 미리보기에 끌어 놓으면 그 자리에 장비로 추가됩니다.

1. 블렌더에서 모델을 엽니다. 단위는 미터, 장비 앞이 +X(블렌더 기준 앞쪽)를 보게 두면 편합니다. 아니면 도구의 「방향 보정」으로 맞춥니다.
2. 움직이는 부품(붐·암·버킷·바퀴·드럼)은 **별도 오브젝트**로 나누고 알아보기 쉬운 이름을 붙입니다 (예: `Boom`, `Arm`, `Bucket`, `Wheel_FL`). 회전 중심(원점)을 관절 위치에 둡니다 (오브젝트 → 원점 설정).
3. 폴리곤을 줄이고(데시메이트) 텍스처는 2048 px 이하로 맞춥니다. 파일은 25 MB 이하.
4. 파일 → 내보내기 → glTF 2.0 → 형식 **glTF Binary (.glb)**, 「+Y Up」 켜기.
5. 유지보수 도구 미리보기에 끌어 놓습니다. 부품 이름이 `Boom`, `Arm`, `Bucket`, `Upper_Body`(선회), `Dump_Body`(적재함), `Wheel_FL`…(또는 붐·암·버킷·바퀴)이면 **자동으로 연결**됩니다. 기존 장비를 고른 채 놓으면 그 장비의 애니메이션을 그대로 씁니다. 회전 방향이 반대면 「장비·인력」에서 관절의 축이나 최소·최대를 바꿉니다. G·R·S로 위치·방향·크기를 맞춥니다.

### 무료 모델을 쓸 때

- 굴삭기·로더·덤프트럭을 모두 갖춘 확실한 CC0(완전 무료) 세트는 찾지 못했습니다 (2026.12 기준 조사).
- [Meshy 커뮤니티 모델](https://www.meshy.ai/subcategory/construction-vehicles)은 CC0로 표시되지만, 모델마다 라이선스 페이지를 확인해야 합니다 (제3자 상표·디자인은 포함되지 않음).
- CGTrader, TurboSquid, Fab 등의 모델은 대부분 유료이며 라이선스(사용 범위)가 제각각입니다. 구매 전에 교육용·내부망 배포가 허용되는지 확인하세요.
- 군 장비 실물 모델은 보안 검토 대상일 수 있습니다. 반입 전 담당 부서에 확인하세요.

## 3. 편집 도구 기술 자료

- three.js [TransformControls](https://threejs.org/docs/pages/TransformControls.html): 유지보수 도구의 이동·회전·크기 기즈모. 블렌더 같은 DCC 도구의 조작 방식을 따릅니다. 끄는 동안 카메라 조작을 꺼 충돌을 막습니다.
- three.js r128을 `docs/vendor/three/`에 포함해 인터넷 없이 동작합니다. 새 라이브러리를 쓸 때도 이 폴더에 넣고, `tests/offline.spec.js`가 외부 요청을 막은 상태에서 확인합니다.
