# 주도주 장중 맵 게시 조건

날짜별 순위에는 그날 대표주의 토스 분류 중 조회한 업종에 속하는 경로만 표시한다. 복수 경로는 모두 보이고 하위 분류가 없으면 확인된 마지막 단계에서 끝낸다. 순위는 조회한 단계의 값으로 유지한다.

2026-12-18부터 당일 주도주 첫 화면은 토스증권 대·중·소분류다. 기존 55개 업종 맵·뉴스·누적 자료는 아래의 기존 업종 메뉴에 보존한다. build_leader_mapping.py가 leader_toss.py를 호출해 같은 거래일에 확보한 토스 분류와 원본 점수를 종목코드로 연결한다. 토스 원자료와 전체 종목 구성은 게시하지 않는다. 상위 분류는 구성 종목을 한 번씩만 반영하고, 서로 다른 분류 간 중복 소속은 인정한다. 기존 점수로 시장·분류 단계별 순위를 각각 계산한다.

배포 전 validation_latest.json의 toss_classification 상태와 index.html의 tossLeaderData 날짜·표본을 대조한다. NOT_VERIFIED면 이전 분류일을 유지하고 누락 사유를 조사한다. 과거 날짜에 새 분류를 소급하지 않는다. 기존 뉴스 검증은 기존 55개 업종 메뉴를 연 뒤 수행한다. 공개 화면에서 대분류 → 중분류 → 소분류를 선택하고 날짜별 순위·표본·대표주와 기존 누적 메뉴를 PC·모바일에서 대조한다.

2026-11-03 사용자 요청에 따라 저녁 2단계 완료를 장중 맵의 필수조건에서 분리했습니다.

- 필수: 당일 원본 엑셀 내용·중복·결측·운영 표본 누락·실제 해시, KRX 거래일, 누적 파일 내용 검증.
- 저녁 지수 종가·신고가 캐시·14단계는 장중 원본의 필수 입력이 아닙니다. 실패하거나 오래되면 보조층만 제외합니다.
- 생성기 검증이 없으면 종가 확정이나 원시봉 검증 완료로 승격하지 않습니다. 화면에 실제 파일 생성시각과 종가 확정 미검증을 표시합니다.
- 통합기의 status=OK와 data_status를 별도로 기록합니다. 소비자 검증은 leader-mapping/validation_latest.json이며 생성기 증명을 대체하지 않습니다.
- build_leader_mapping.py는 날짜·행수·시장별 TOP5·대표종목을 입력에서 구합니다. 원래 상대강도 산식은 leader_mapping_data.py에 보존하며 추천·현금비중을 변경하지 않습니다.
- 당일 V2만 교차 표시하고 역사 파일은 날짜별 한 번 집계합니다. 스팩을 사업섹터에서 제외하고 원본 분류와 보완분류를 섞지 않습니다.
- 공개 DOM 검증 및 Pages 성공 전 완료로 보고하지 않습니다. 원본·검증파일 조작, 배치 재실행과 과거 값을 오늘 값으로 대체하는 것은 금지합니다.

실행: Python scripts/build_leader_mapping.py --trade-date YYYYMMDD --source-root 원천폴더 --integration-dir 통합후처리폴더 --calendar KRX검증JSON

별도 최신 원격 main 작업 폴더에서 생성하고 index.html, leader-mapping/validation_latest.json 및 변경한 주도주 스크립트만 게시합니다.

## 독립 검증된 신고가 가격 보조층 복구

`leader_mapping_integrated.py --from-validated-cache`는 같은 기준일의 검증 캐시에서만 가격을 재계산합니다. 주도주 생성기 증빙이 없으면 통합 `data_status=자료 불일치`와 합의·충돌 보류는 유지합니다. `new_high_usable=true`는 독립 검증된 신고가 가격층만 사용할 수 있다는 뜻입니다.

기존 게시 맵과 같은 날짜·원본 해시·행수인 경우 `attach_leader_new_high.py`로 접힌 가격 보조자료를 붙일 수 있습니다. 기존 맵의 날짜·생성시각·종가 미확정 표시·점수·누적·추천·현금은 변경하지 않습니다. 마지막 확보일을 명시하며 과거 자료를 오늘 자료로 표시하지 않습니다. 원본 입력 대시보드는 해시 증거로 보존하고 별도의 출력 경로를 사용합니다.

```text
python scripts/attach_leader_new_high.py --integration-dir 통합후처리폴더 --published-validation 기존게시검증JSON --input 보존할기존index.html --output 별도게시준비폴더/index.html
```

추가 게시 범위는 기존 `index.html`의 단일 접힘 블록과 `leader-mapping/new-high-report.html`, `leader-mapping/new-high-validation.json`입니다. 이 검증은 기존 주도주 생성기의 원시봉·종가·종료코드 검증을 대체하지 않습니다.
