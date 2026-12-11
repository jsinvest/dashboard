# 리포트 갱신 (2026-12-11)

## 전체 기업 리포트와 주간 누적 표시 — 우선 적용

- `business` 기업 리포트 전체 목록 수집은 필수다. 상향/하향/카카오 후보 0건으로 전체 검색 DB 갱신을 생략하지 않는다. 일반 리포트는 검색 details/summary에 병합하며 방향을 추정해 상하향에 넣지 않는다.
- 기본 최근 5일 재검사에 더해 이전 성공 coverage 이후 누락 기간을 자동 포함한다. 최초 기업목록 coverage가 없으면 2026-08-22부터 복구한다. 별도 복구는 `--business-start YYYY-MM-DD`를 사용한다. 확보된 한경 기업 목록 범위이며 시장 전체 전수 자료를 뜻하지 않는다.
- 원천 날짜/목록 종류/모든 페이지/해시/건수와 수집 행의 DB 포함 및 종목별 최근 날짜를 검증한다. `business_range` 없는 과거 실행은 새 병합기로 성공 처리하지 않는다. 원천 실패를 0건으로 바꾸지 않는다.
- 목표가 미제시는 일반 리포트에 null로 보존하고 화면에 `미제시`로 표시한다. 상하향의 결측/방향 충돌은 계속 보류한다. 영문 포함 코드는 기존 6자리 숫자 스키마에 맞추어 조작하지 않고 `report_merge/.../business_held.json`에 보존·보고한다.
- 당일체크의 리포트는 월요일~일요일 **주간 누적**이다. 최신 주 기본, 이전 주 선택, 날짜 최신순으로 날짜·종목·기관·목표가를 표시한다. 날짜별 원본은 계속 누적하며 주가 바뀌어도 삭제하지 않는다. 정상 조회된 빈 주는 해당 주 자료 없음으로 표시하고 과거 주로 대체하지 않는다.
- 오전 08:40 전체 수집·병합 후 기존 두 DOM 검증기로 일반 리포트 최근 날짜/목표가와 주간 누적/이전 주/빈 주/검색/펼치기/모바일을 검증한다. `python scripts/test_report_refresh.py`도 통과해야 한다. 기존 20:00 DAJU 일정과 메신저 장부·전달 범위는 유지한다.

오전 08:40에는 당일 리포트뿐 아니라 누적 리포트 검색과 목표주가 상향·하향을 함께 갱신한다. DAJU 오후 20:00 작업은 유지한다.

1. 최신 main의 깨끗한 checkout과 기존 파일을 확보한다. 배치 4종은 실행하지 않는다.
2. `scripts/collect_hankyung_daily.py --root <checkout> --archive <telegram-archive/data/hankyung/runs>`를 프로젝트 가상환경 Python으로 실행한다. 최근 5일 기본 조회이며 긴 누락은 마지막 확보일 다음 날부터 `--start YYYY-MM-DD --end YYYY-MM-DD`로 복구한다.
3. DAJU `collect.py`를 실행하고 실행별 validation, 원본 해시, 중복 ID를 검사한다. 공개 미리보기 범위이며 전체 이력 전수 수집이 아니다.
4. 같은 checkout에서 `scripts/merge_hankyung_reports.py --run <이번 한경 run> --messages <DAJU messages.json> --apply`를 실행한다. 한경 원본 해시와 재파싱을 검사하고 기존 행을 보존한다. 목표가 0원·결측·방향 충돌은 보류한다. 감사 결과는 해당 run의 `report_merge` 아래에 보존한다.
5. 전체 리포트 요약을 재계산한다. 분기는 명시된 실적 분기와 공시 요약 시각으로만 분류한다. 분기 미확인 자료는 별도 보관하고, 발표 당일 전후 미확인과 실적 대상 분기/발표 이후 구간을 구분한다. 회사별 공시 원문 독립 검증을 했다고 표현하지 않는다.
6. 사용자 제공 QA 인증을 실행 환경 `JS_DASHBOARD_QA_PASSWORD`로만 전달한다. `node scripts/verify_report_dashboard.cjs local <QA폴더>`와 `node scripts/verify_daily_reports.cjs local <QA폴더>`로 PC·모바일 검색·최고가·분기·상하향·펼치기·오류를 확인한다. 인증 미확보 또는 검증 실패는 게시 보류하고 구체적으로 보고한다.
7. 의미 있는 변경이 있을 때만 `report_data.json`, `report_signal_data.json`, `report-periods/data.json`, `daily-reports/latest.json`을 명시해 스테이징한다. 코드 변경은 별도 검토한 대상만 포함한다. 기존 행 보존·JSON·6자리 코드·중복·최신 날짜·git diff 확인 후 commit/push한다.
8. 해당 SHA Pages 성공 후 두 검증기에 `https://jsinvest.github.io/dashboard/`를 전달해 공개 DOM을 재검증한다. 카카오 후보가 없어도 대시보드 갱신은 수행한다. 카카오 전송은 별도 검증된 전달 절차를 통과한 경우에만 하며 이 병합기가 발송하지는 않는다.

2026-11-10 복구: 2026-08-26부터 11-10까지 한경 상향·하향 목록. 이는 모든 증권사 전체 리포트 수집이 아니다. SEIBro·NAVER·IRGO는 별도 실제 수집/필드 검증 전 자동 원천으로 표시하지 않는다.
