"""Check scheduled publication against pinned Git objects and cache-bypassed Pages.

Read-only by default. --repair-futures-bundle rebuilds only the public ZIP and
its descriptor from already-committed reviewed artifacts; never runs collectors,
changes market analysis, commits, pushes, or sends messages.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import urllib.parse
import urllib.request
import zipfile

from verify_cta_trend import due_week as cta_due_week, validate as validate_cta
from verify_cta_trend import payload as cta_payload
from cta_market_calendar import load_nasdaq_calendar, completed_sessions as cta_completed_sessions

KST = timezone(timedelta(hours=9))
SPECS = [
    ("market-raw", "시장 원본", "market-analysis/latest.json", "trade", 21),
    ("market-ai", "시장 최종 분석·추천", "market-analysis/analysis_latest.json", "trade", 21),
    ("index-mtf", "국내·니케이 다중 시간대", "market-analysis/index_mtf_validation_latest.json", "trade", 21),
    ("us-index", "미국·니케이 보조자료", "market-analysis/us_index_mtf_analysis.json", "trade", 21),
    ("research", "지수 방향 연구", "market-analysis/index_direction_research_latest.json", "trade", 21),
    ("cash", "현금비중", "cash-management/latest.json", "trade", 22),
    ("leaders", "주도주 맵핑", "leader-mapping/validation_latest.json", "trade", 20),
    ("futures", "선물옵션 본문", "supply-zone/latest.json", "trade", 17),
    ("futures-zip", "선물옵션 공개 ZIP", "supply-zone/data_bundle_latest.json", "trade", 17),
    ("reports", "리포트 검색", "report_data.json", "source", 20),
    ("report-signals", "목표주가 상향·하향", "report_signal_data.json", "source", 20),
    ("daily-report", "당일 리포트", "daily-reports/latest.json", "source", 9),
    ("news", "아침·저녁 뉴스", "news/index.json", "news", 19),
    ("etf", "ETF 주간 비교", "etf-weights/latest.json", "weekly", 9),
    ("candidate-hit", "후보 성적 계산", "market-analysis/candidate_hit_rate_latest.json", "trade", 21),
    ("market-hit", "시장뷰 성적 계산", "market-analysis/market_view_hit_rate_latest.json", "trade", 21),
    ("cta", "코스피·나스닥100 CTA", "cta-trend/status.json", "cta-weekly", 10),
    ("position-bands", "외국인·기관 현선물 누적 밴드", "cta-trend/foreign-futures/comparison.json", "previous-trade", 0),
]


def sha(body):
    return hashlib.sha256(body).hexdigest()


def day(value):
    text = str(value or "")[:10]
    return date.fromisoformat(text if "-" in text else text[:8])


def canonical(body):
    return sha(json.dumps(json.loads(body), ensure_ascii=False, sort_keys=True,
                          separators=(",", ":"), allow_nan=False).encode())


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root, stderr=subprocess.PIPE)


def read_object(root, ref, path):
    return git(root, "show", f"{ref}:{path}")


def evidence_json(body, member=None):
    if member:
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            if len(archive.namelist()) != len(set(archive.namelist())) or archive.testzip():
                raise ValueError("시장 자료 ZIP 중복/CRC 오류")
            body = archive.read(member)
    return json.loads(body)


def scoped_index_publication(original, published):
    """Accept only an explicit Nikkei exclusion over otherwise identical evidence."""
    try:
        scope = published["publication_scope"]
        if set(scope) != {"status", "native_nikkei_missing_date", "native_nikkei_daily_dependent_statistics_excluded",
                          "official_independent_chart", "domestic_sources_retained", "original_native_status_preserved_as_evidence"}:
            return None
        trade_date = day(original["trade_date"])
        if (scope["status"] != "DOMESTIC_VALID_NIKKEI_NATIVE_DAILY_EXCLUDED"
                or not day(scope["native_nikkei_missing_date"]) < trade_date
                or scope["official_independent_chart"] != "nikkei_official_context_" + trade_date.strftime("%Y%m%d") + ".png"
                or any(scope[k] is not True for k in ("native_nikkei_daily_dependent_statistics_excluded",
                                                     "domestic_sources_retained", "original_native_status_preserved_as_evidence"))
                or original["status"] not in {"OK", "WARN"} or original.get("can_use_for_decision") is not True
                or any(original["instruments"][m].get("can_use_for_decision") is not True for m in ("KOSPI", "KOSDAQ"))
                or original["instruments"]["NIKKEI225"].get("can_use_for_decision") is not True
                or published["instruments"]["NIKKEI225"].get("can_use_for_decision") is not False):
            return None
        expected = json.loads(json.dumps(original))
        expected["instruments"]["NIKKEI225"]["can_use_for_decision"] = False
        expected["publication_scope"] = scope
        return scope if expected == published else None
    except (KeyError, TypeError, ValueError):
        return None


def publication_evidence(read, key, legacy_path, *, cta_sessions=None):
    """Follow the published manifest's hashed bundle, retaining legacy fallback.

    Follow only known evidence members or the explicitly linked dated review.
    Never select by mtime or turn a stale file into a current research signal.
    """
    if key == "cta":
        body = read(legacy_path)
        status = json.loads(body)
        html = read("cta-trend/index.html")
        checked = validate_cta(html, day(status["week_ending"]), completed_sessions=cta_sessions)
        if checked != status:
            raise ValueError("CTA HTML과 검증 상태/해시 불일치")
        return legacy_path, None, body, {"cta_html_sha256": sha(html)}
    if key == "futures-zip":
        manifest_path = "supply-zone/latest.json"
        manifest_body = read(manifest_path)
        futures = json.loads(manifest_body)
        name = "futures_public_review_" + day(futures["as_of"]).strftime("%Y%m%d") + ".zip"
        if name in public_files(futures):
            path = "supply-zone/" + name
            body = read(path)
            verification = verify_review_bundle(body, manifest_body, name, lambda n: read("supply-zone/" + n))
            return path, "latest.json", body, {
                "evidence_manifest": manifest_path, "manifest_sha256": sha(manifest_body),
                "legacy_path": legacy_path, "bundle_format": "dated_public_review", **verification}
    members = {"index-mtf": "index_multitimeframe_validation_latest.json",
               "research": "validation/mandatory_audit.json"}
    if key not in members:
        return legacy_path, None, read(legacy_path), {}
    manifest_path = "market-analysis/latest.json"
    manifest_body = read(manifest_path)
    manifest = json.loads(manifest_body)
    descriptor = manifest.get("data_bundle", {})
    name, declared_hash = descriptor.get("file"), descriptor.get("sha256")
    if not name or not declared_hash:
        return legacy_path, None, read(legacy_path), {}
    if PurePosixPath(name).name != name or "\\" in name or name in (".", ".."):
        raise ValueError("시장 자료 ZIP 참조 경로 오류")
    path = "market-analysis/" + name
    body = read(path)
    if sha(body) != declared_hash:
        raise ValueError("시장 자료 ZIP 선언 해시 불일치")
    if day(descriptor["as_of"]) != day(manifest["as_of"]):
        raise ValueError("시장 본문과 ZIP 기준일 불일치")
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        if members[key] not in archive.namelist():
            # The current publisher links a dated validation inside its full
            # market ZIP and an identical standalone download. Follow both
            # explicit references rather than an unused legacy latest file.
            linked = manifest.get("index_multitimeframe", {}).get("validation_file")
            dated = "09_지수다중시간대/validation_" + day(manifest["as_of"]).strftime("%Y%m%d") + ".json"
            if key == "index-mtf" and linked:
                if linked not in {"kospi_kosdaq_nikkei_mtf_validation.json", "kospi_nikkei_mtf_validation.json"}:
                    raise ValueError("시장 지수 검증 참조 경로 오류")
                if dated not in archive.namelist():
                    raise ValueError("시장 ZIP의 연결된 당일 지수 검증자료 누락")
                original_body, linked_body = archive.read(dated), read("market-analysis/" + linked)
                if canonical(original_body) != canonical(linked_body):
                    original, published = json.loads(original_body), json.loads(linked_body)
                    scope = scoped_index_publication(original, published)
                    if scope is None or day(published["trade_date"]) != day(manifest["as_of"]):
                        raise ValueError("시장 ZIP과 연결된 지수 검증파일 불일치")
                    chart = "market-analysis/" + scope["official_independent_chart"]
                    chart_body = read(chart)
                    if not chart_body.startswith(b"\x89PNG\r\n\x1a\n"):
                        raise ValueError("독립 니케이 참고차트 누락/형식 오류")
                    return "market-analysis/" + linked, None, linked_body, {
                        "evidence_manifest": manifest_path, "manifest_sha256": sha(manifest_body),
                        "declared_bundle_sha256": declared_hash, "legacy_path": legacy_path,
                        "source_bundle": path, "source_zip_member": dated, "source_validation_sha256": sha(original_body),
                        "publication_scope": scope, "independent_chart_path": chart, "independent_chart_sha256": sha(chart_body)}
                members[key] = dated
            else:
                return legacy_path, None, read(legacy_path), {}
    d = evidence_json(body, members[key])
    valid_status = d.get("status") == "OK" or (key == "index-mtf" and d.get("status") == "WARN" and d.get("can_use_for_decision") is True)
    if day(d["trade_date"]) != day(manifest["as_of"]) or not valid_status:
        raise ValueError("시장 ZIP 검증자료 기준일/상태 불일치")
    metadata = {"evidence_manifest": manifest_path, "manifest_sha256": sha(manifest_body),
                "declared_bundle_sha256": declared_hash, "legacy_path": legacy_path}
    if key == "research":
        handoff = d.get("research_handoff", {})
        if day(handoff.get("trade_date")) != day(manifest["as_of"]) or handoff.get("status") != "RESEARCH_ONLY":
            raise ValueError("시장 ZIP 연구 인계자료 기준일/상태 불일치")
        hashes = [x.get("sha256", "") for x in d.get("sources", [])
                  if str(x.get("path", "")).replace("\\", "/").endswith("/index_direction_research_latest.json")]
        if len(hashes) != 1 or len(hashes[0]) != 64 or any(c not in "0123456789abcdef" for c in hashes[0]):
            raise ValueError("시장 ZIP 연구 원천 해시 누락/중복")
        metadata.update(research_status=handoff["status"], source_research_sha256=hashes[0],
                        research_automatic_effect=handoff.get("automatic_effect"))
    return path, members[key], body, metadata


class VerifiedHolidays(set):
    """Holidays are meaningful only within independently verified years."""

    def __init__(self):
        super().__init__()
        self.years = set()
        self.errors = {}


def verified_calendar_file(path, now, year, current=False):
    d = json.loads(path.read_text(encoding="utf-8-sig"))
    checked = datetime.fromisoformat(d["checked_at_kst"])
    if (d.get("status") != "VERIFIED" or d.get("calendar_year") != year
            or d.get("market") != "KRX" or checked.utcoffset() is None
            or checked.astimezone(KST).date() > now.date()
            or d.get("source_url") != "https://open.krx.co.kr/contents/MKD/01/0110/01100305/MKD01100305.jsp"
            or d.get("data_url") != "https://open.krx.co.kr/contents/OPN/99/OPN99000001.jspx"):
        raise ValueError("KRX 공식 달력 연도/출처/검증시각 불일치")
    if current and (day(d.get("trade_date")) != now.date() or year != now.year
                    or checked.astimezone(KST).date() != now.date()):
        raise ValueError("당일 KRX 공식 달력 검증이 필요합니다")
    raw = Path(d["raw_path"]).read_bytes()
    if sha(raw) != d["raw_sha256"]:
        raise ValueError("KRX 달력 원문 해시 불일치")
    rows = json.loads(raw)["block1"]
    holidays = {day(x["calnd_dd"]) for x in rows}
    if (len(rows) < 5 or len(holidays) != len(rows) or len(rows) != d["holiday_count"]
            or any(not str(x.get("holdy_nm", "")).strip() for x in rows)):
        raise ValueError("KRX 휴장일 중복 또는 건수 불일치")
    if not all(x.year == year for x in holidays):
        raise ValueError("KRX 휴장일 연도 불일치")
    return holidays, {"path": str(path), "sha256": sha(path.read_bytes()),
                      "raw_sha256": sha(raw), "checked_at_kst": d["checked_at_kst"],
                      "calendar_year": year, "status": "VERIFIED"}


def calendar_evidence(path, now, previous_path=None, next_path=None):
    holidays = VerifiedHolidays()
    evidence = {"path": str(path), "years": {}, "errors": {}}
    paths = [(now.year, path, True)]
    if next_path is not None:
        paths.append((now.year + 1, next_path, False))
    if previous_path is not None or now.month == 1:
        if previous_path is None:
            candidates = sorted(path.parent.parent.glob(
                str(now.year - 1) + "*/calendar_validation_*.json"))
            previous_path = candidates[-1] if candidates else None
        paths.append((now.year - 1, previous_path, False))
    for year, candidate, current in paths:
        try:
            if candidate is None:
                raise ValueError("직전 연도의 공식 거래일 달력이 추가로 필요합니다")
            days, record = verified_calendar_file(candidate, now, year, current)
            holidays.update(days)
            holidays.years.add(year)
            evidence["years"][str(year)] = record
            if current:
                evidence.update(record)
        except (OSError, ValueError, KeyError, TypeError) as error:
            holidays.errors[year] = type(error).__name__ + ":" + str(error)[:180]
            evidence["errors"][str(year)] = holidays.errors[year]
    evidence["status"] = "VERIFIED" if now.year in holidays.years else "UNRESOLVED"
    return holidays, evidence


def require_calendar_year(value, holidays, reference_year):
    if isinstance(holidays, VerifiedHolidays):
        if value.year not in holidays.years:
            raise ValueError("KRX 공식 달력 UNRESOLVED " + str(value.year) + ": "
                             + holidays.errors.get(value.year, "해당 연도 원문 검증 없음"))
    elif value.year != reference_year:
        # Plain sets are retained for same-year schedule tests, never as proof
        # of an unverified adjacent year's open sessions.
        raise ValueError("직전 연도의 공식 거래일 달력이 추가로 필요합니다")


def trading_day_before(value, holidays, reference_year=None):
    reference_year = reference_year or value.year
    while True:
        require_calendar_year(value, holidays, reference_year)
        if value.weekday() < 5 and value not in holidays:
            return value
        value -= timedelta(days=1)


def weekly_source_period(now, holidays):
    """Compare each completed Mon-Fri week's actual last KRX session."""
    require_calendar_year(now.date(), holidays, now.year)
    saturday = now.date() - timedelta(days=(now.weekday() - 5) % 7)
    if now < datetime.combine(saturday, time(9), KST):
        saturday -= timedelta(days=7)
    scheduled = saturday - timedelta(days=1)
    endpoints = []
    for nominal in (scheduled - timedelta(days=7), scheduled):
        actual = trading_day_before(nominal, holidays, now.year)
        if actual < nominal - timedelta(days=4):
            raise ValueError("해당 월~금 주 전체의 정규 거래일이 없어 주간 비교를 확정할 수 없습니다")
        endpoints.append(actual)
    return endpoints[0], endpoints[1], scheduled


def weekly_source_schedule(now, holidays):
    start, end, scheduled = weekly_source_period(now, holidays)
    shortened = [{"week_ending": nominal.isoformat(), "last_regular_session": actual.isoformat()}
                 for nominal, actual in ((scheduled - timedelta(days=7), start), (scheduled, end))
                 if nominal != actual]
    return end, scheduled, shortened


def expected_day(cadence, hour, now, holidays):
    if cadence == "previous-trade":
        require_calendar_year(now.date(), holidays, now.year)
        target = now.date() - timedelta(days=1)
        return trading_day_before(target, holidays, now.year)
    if cadence == "cta-weekly":
        return cta_due_week(now)
    if cadence == "source":
        return None  # Source publication/no-new-report must be checked separately.
    if cadence == "news":
        return now.date() if now.hour >= 7 else now.date() - timedelta(days=1)
    if cadence == "weekly":
        return weekly_source_schedule(now, holidays)[0]
    require_calendar_year(now.date(), holidays, now.year)
    target = now.date() if now.hour >= hour else now.date() - timedelta(days=1)
    return trading_day_before(target, holidays, now.year)


def observed_day(key, d):
    if key == "position-bands":
        return day(d["asOf"])
    if key == "cta":
        return day(d["week_ending"])
    if key == "news":
        return day(max(x["cutoff"] for x in d["reports"]))
    if key == "reports":
        return day(d["meta"].get("last_source_checked_through") or d["meta"].get("last_merge_through"))
    if key == "report-signals":
        return day(d["meta"].get("target_price_source_checked_through") or d["meta"].get("generated_at"))
    if key in ("candidate-hit", "market-hit"):
        return day(d["generated_at"])
    return day(d.get("trade_date") or d.get("as_of") or d.get("latest_date") or d.get("end_date"))


def json_issues(key, d, now):
    issues = []
    if key == "position-bands":
        rows = d.get("daily")
        if not isinstance(rows, list) or not rows:
            return ["SCHEMA:position-bands.daily"]
        try:
            dates = [day(row["d"]) for row in rows]
            if dates != sorted(set(dates)) or dates[-1] != day(d["asOf"]):
                issues.append("POSITION_BAND_DATES_INCONSISTENT")
            if day(d["confirmedThrough"]) != dates[-1]:
                issues.append("POSITION_BAND_CONFIRMATION_MISMATCH")
            for row in rows:
                if any(type(row.get(k)) is not int for k in ("iv", "iq", "ic", "fv", "fq", "fc")):
                    issues.append("SCHEMA:position-bands.integer-flows")
                    break
            index = d["index"]
            if not isinstance(index, dict) or any(type(index.get(row["d"])) not in (int, float)
                                                  or not 0 < index[row["d"]] < float("inf") for row in rows):
                issues.append("SCHEMA:position-bands.same-day-index")
            if not re.fullmatch(r"\d{4}-\d{2}", d["month"]) or not isinstance(d["institution"], list) or not isinstance(d["foreignCash"], dict):
                issues.append("SCHEMA:position-bands.contract-history")
        except (KeyError, TypeError, ValueError):
            issues.append("SCHEMA:position-bands.required-fields")
    if key == "cta" and (d.get("status") != "OK" or set(d.get("markets", {})) != {"kospi", "nasdaq"}):
        issues.append("CTA_INCOMPLETE")
    if key == "market-ai":
        for name in ("executive_summary", "market_views", "risk_flags", "next_session_checks", "candidate_stocks", "final_picks"):
            if not isinstance(d.get(name), list):
                issues.append("SCHEMA:" + name)
        if not isinstance(d.get("elliott_wave_view"), dict):
            issues.append("SCHEMA:elliott_wave_view")
        for view in d.get("market_views", []):
            if not isinstance(view, dict) or not isinstance(view.get("evidence"), list):
                issues.append("SCHEMA:market_views.evidence")
        phase = d.get("data_validation", {}).get("phase")
        if phase == "PROVISIONAL":
            issues.append("FINAL_PENDING" if now.hour < 21 else "FINAL_NOT_PUBLISHED")
        if d.get("publication_kind") == "DATA_REFRESH":
            issues.append("NEW_ANALYSIS_NOT_PERFORMED")
        if d.get("data_validation", {}).get("recommendation_selection_complete") is False:
            issues.append("RECOMMENDATION_SELECTION_INCOMPLETE")
    if d.get("can_use_for_context") is False or d.get("can_use_for_decision") is False:
        issues.append("VALIDATION_EXCLUDED")
    if key == "research" and d.get("publication_validation", {}).get("source_hashes_match") is False:
        issues.append("SOURCE_HASH_MISMATCH")
    if key == "leaders" and d.get("integration_data_status") not in (None, "OK", "VERIFIED", "MATCHED"):
        issues.append("LEADER_AUXILIARY:" + str(d["integration_data_status"]))
    if key == "news":
        target = now.date() if now.hour >= 7 else now.date() - timedelta(days=1)
        editions = {x.get("edition") for x in d["reports"] if day(x["cutoff"]) == target}
        required = {"morning", "evening"} if now.hour >= 19 or now.hour < 7 else {"morning"}
        if not required.issubset(editions):
            issues.append("NEWS_EDITION_MISSING")
    return issues


def fetch(base, path, stamp):
    url = base.rstrip("/") + "/" + urllib.parse.quote(path, safe="/") + "?upload_audit=" + stamp
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "DashboardUploadAudit/1"}), timeout=25) as response:
        return response.read()


def public_files(d):
    """Only the publisher's explicit public charts/downloads; never raw inputs."""
    result = {"latest.json": None}
    for group in ("charts", "downloads"):
        for item in d.get(group, []):
            name = item["file"]
            if PurePosixPath(name).name != name or "\\" in name or name in (".", ".."):
                raise ValueError("공개 참조 파일 경로가 안전하지 않습니다: " + name)
            result[name] = item.get("sha256")
    return result


def verify_review_bundle(body, futures_body, bundle_name, read_public):
    """Validate the dated ZIP explicitly linked by the public review body."""
    futures = json.loads(futures_body)
    manifest_name = "review_manifest_" + day(futures["as_of"]).strftime("%Y%m%d") + ".json"
    expected = set(public_files(futures)) - {bundle_name}
    if bundle_name not in public_files(futures):
        raise ValueError("공개 본문에 연결되지 않은 검토 ZIP")
    eol_members = []
    def same_content(name, archived, published):
        if archived == published:
            return True
        if PurePosixPath(name).suffix.lower() not in {".json", ".csv", ".html", ".txt", ".md"}:
            return False
        # Git's Windows checkout conversion is not a data correction. Permit
        # only UTF-8 text CRLF/LF differences, retaining the actual ZIP hashes.
        try:
            equal = archived.decode("utf-8").replace("\r\n", "\n") == published.decode("utf-8").replace("\r\n", "\n")
        except UnicodeDecodeError:
            return False
        if equal and name not in eol_members:
            eol_members.append(name)
        return equal
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        names = z.namelist()
        if len(names) != len(set(names)) or z.testzip():
            raise ValueError("검토 ZIP 중복/CRC 오류")
        privacy_name = "PUBLIC_PRIVACY_MANIFEST.json"
        privacy_files = []
        metadata = {privacy_name} if privacy_name in names else set()
        if set(names) != expected | {manifest_name} | metadata:
            raise ValueError("검토 ZIP 공개 파일 목록 불일치")
        if metadata:
            privacy = json.loads(z.read(privacy_name))
            allowed = {"schema_version", "scope", "source_validation_scope", "redacted_files"}
            if (not isinstance(privacy, dict) or set(privacy) - allowed or
                    not isinstance(privacy.get("scope"), str) or not privacy["scope"] or
                    privacy.get("schema_version", 1) != 1 or
                    not isinstance(privacy.get("redacted_files"), list) or not privacy["redacted_files"]):
                raise ValueError("검토 ZIP 개인정보 설명 형식 오류")
            for record in privacy["redacted_files"]:
                if not isinstance(record, dict):
                    raise ValueError("검토 ZIP 개인정보 설명 항목 오류")
                source_keys = set(record) & {"original_sha256", "source_copy_sha256"}
                name = record.get("file")
                if (len(source_keys) != 1 or set(record) != {"file", "public_sha256"} | source_keys or
                        not isinstance(name, str) or name not in expected or name in privacy_files or
                        any(not isinstance(record.get(key), str) or not re.fullmatch(r"[a-fA-F0-9]{64}", record[key])
                            for key in {"public_sha256"} | source_keys) or
                        record["public_sha256"].lower() != sha(z.read(name))):
                    raise ValueError("검토 ZIP 개인정보 설명 파일/해시 불일치")
                privacy_files.append(name)
        if not same_content("latest.json", z.read("latest.json"), futures_body):
            raise ValueError("검토 ZIP과 공개 본문 불일치")
        manifest = json.loads(z.read(manifest_name))
        if day(manifest["as_of"]) != day(futures["as_of"]) or manifest.get("contract") != futures.get("futures_contract"):
            raise ValueError("검토 ZIP 기준일/계약 불일치")
        records = manifest["files"]
        if len(records) != len(expected) or {x["file"] for x in records} != expected:
            raise ValueError("검토 ZIP 검증 목록 불일치")
        for record in records:
            name = record["file"]
            content = z.read(name)
            if sha(content) != record["sha256"] or not same_content(name, content, read_public(name)):
                raise ValueError("검토 ZIP 공개 파일 해시 불일치: " + name)
    return {"eol_normalized_members": sorted(eol_members),
            "privacy_metadata_verified": sorted(privacy_files),
            "archive_hash_policy": "Manifest hashes checked on original ZIP bytes; public UTF-8 text permits CRLF/LF conversion only."}


def verify_bundle(descriptor, body, futures, read_public):
    if sha(body) != descriptor["sha256"] or len(body) != descriptor["bytes"]:
        raise ValueError("ZIP 해시/크기 불일치")
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        names = z.namelist()
        if len(names) != len(set(names)) or z.testzip():
            raise ValueError("ZIP 중복/CRC 오류")
        manifest = json.loads(z.read("manifest.json"))
        expected = set(public_files(futures))
        records = manifest["files"]
        if descriptor["file_count"] != len(records) or manifest["file_count"] != len(records):
            raise ValueError("ZIP 파일 건수 불일치")
        if len(records) != len(expected) or {x["path"] for x in records} != expected:
            raise ValueError("ZIP 공개 파일 목록 불일치")
        if set(names) != expected | {"manifest.json", "GPT_README.txt"}:
            raise ValueError("ZIP에 승인된 공개 파일 외 항목이 있습니다")
        if day(manifest["as_of"]) != day(futures["as_of"]) or day(descriptor["as_of"]) != day(futures["as_of"]):
            raise ValueError("ZIP과 선물옵션 본문 기준일 불일치")
        for record in records:
            content = z.read(record["path"])
            if sha(content) != record["sha256"] or content != read_public(record["path"]):
                raise ValueError("ZIP 내부 공개 원문 불일치: " + record["path"])


def repair_bundle(root, ref, now):
    futures = json.loads(read_object(root, ref, "supply-zone/latest.json"))
    validation = futures.get("data_validation", {})
    if not validation.get("ready_for_editorial_review") or day(validation.get("trade_date")) != day(futures["as_of"]):
        raise ValueError("게시된 선물옵션 본문의 검증·기준일이 불충분합니다")
    try:
        current = json.loads(read_object(root, ref, "supply-zone/data_bundle_latest.json"))
        verify_bundle(current, read_object(root, ref, "supply-zone/" + current["file"]), futures,
                      lambda n: read_object(root, ref, "supply-zone/" + n))
        return {"status": "UNCHANGED", **current}
    except (ValueError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile):
        pass
    contents = {}
    for name, expected_hash in public_files(futures).items():
        content = read_object(root, ref, "supply-zone/" + name)
        if not content or (expected_hash and sha(content) != expected_hash):
            raise ValueError("공개 참조 파일 누락/해시 불일치: " + name)
        contents[name] = content
    manifest = {"bundle_type": "published_reviewed_futures_evidence", "as_of": day(futures["as_of"]).strftime("%Y%m%d"),
                "generated_at": now.isoformat(), "file_count": len(contents),
                "notes": ["공개 검토 자료만 수록. 비공개 원장·계좌·인증정보는 수록하지 않음"],
                "files": [{"path": n, "bytes": len(b), "sha256": sha(b)} for n, b in sorted(contents.items())]}
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("GPT_README.txt", "이미 게시된 같은 거래일 검토 JSON·차트·다운로드만 수록합니다. 원문 한계와 월물 구분을 유지하세요.\n")
        z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for name, content in sorted(contents.items()):
            z.writestr(name, content)
    body = output.getvalue()
    descriptor = {"file": "futures_options_data_bundle_latest.zip", "as_of": manifest["as_of"], "generated_at": now.isoformat(),
                  "file_count": len(contents), "bytes": len(body), "sha256": sha(body),
                  "title": "선물옵션 공개 검토 자료 ZIP", "futures_contract": futures.get("futures_contract"),
                  "coverage": "PUBLISHED_REVIEWED_ARTIFACTS_ONLY", "source_review_sha256": sha(contents["latest.json"]),
                  "source_commit": git(root, "rev-parse", ref).decode().strip()}
    verify_bundle(descriptor, body, futures, contents.__getitem__)
    for name, content in [(descriptor["file"], body), ("data_bundle_latest.json", (json.dumps(descriptor, ensure_ascii=False, indent=2) + "\n").encode())]:
        destination = root / "supply-zone" / name
        # Do not overwrite another task's modified or staged bundle.
        if git(root, "status", "--porcelain", "--", "supply-zone/" + name).strip():
            raise ValueError("다른 미커밋 ZIP 변경이 있습니다: " + name)
    for name, content in [(descriptor["file"], body), ("data_bundle_latest.json", (json.dumps(descriptor, ensure_ascii=False, indent=2) + "\n").encode())]:
        destination = root / "supply-zone" / name
        temporary = destination.with_suffix(destination.suffix + ".audit-tmp")
        temporary.write_bytes(content)
        temporary.replace(destination)
    return descriptor


def check_assets(root, commit, path, d, base, stamp):
    assets = {}
    for group in ("charts", "downloads"):
        for item in d.get(group, []):
            name = item.get("file") or item.get("image")
            if not name or PurePosixPath(name).name != name or "\\" in name:
                raise ValueError("공개 차트/다운로드 참조 경로 오류")
            assets[name] = item.get("sha256")
    folder = str(PurePosixPath(path).parent)
    def check(pair):
        name, declared = pair
        content = read_object(root, commit, folder + "/" + name)
        if not content or (declared and sha(content) != declared):
            raise ValueError("차트/다운로드 원문 해시 불일치: " + name)
        public = fetch(base, folder + "/" + name, stamp)
        if sha(public) != sha(content):
            raise ValueError("공개 차트/다운로드 해시 불일치: " + name)
        return name
    with ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(check, assets.items()))


def latest_nonempty_candidate_date(history):
    """Newest Git revision per analysis day, then latest nonempty cohort."""
    seen, cohorts = set(), []
    for item in history:
        as_of = day(item['as_of'])
        if as_of in seen:
            continue
        seen.add(as_of)
        if item.get('candidate_stocks'):
            cohorts.append(as_of)
    return max(cohorts) if cohorts else None


def completed_candidate_history_date(payload, published_analysis, last_candidate_date=None):
    """A closed historical cohort is due on its last actual publication.

    This does not approve today's selection. The independent market-ai check
    retains its missing-date and recommendation-selection-incomplete findings.
    """
    if published_analysis.get('candidate_stocks') != [] or published_analysis.get('final_picks') != []:
        return None
    try:
        published = day(published_analysis['as_of'])
        through = day(payload['through_recommendation_date'])
        records, summary = payload['records'], payload['summary']
        cohort = day(last_candidate_date) if last_candidate_date is not None else published
        if cohort != through or published < through or not records or not isinstance(records, list):
            return None
        if summary.get('pending') != 0 or summary.get('unavailable') != 0 or summary.get('evaluated') != len(records):
            return None
        if len({row['id'] for row in records}) != len(records):
            return None
        if any(row['outcome'] not in {'WIN', 'DRAW', 'LOSS'} or day(row['recommendation_date']) > through for row in records):
            return None
        return through
    except (KeyError, ValueError, TypeError):
        return None


def completion_state(items):
    """A successful inspection is not evidence that overdue work was repaired.

    Optional research and excluded auxiliary inputs remain visible without
    blocking independent, validated production publications.
    """
    blocking, exclusions = [], []
    for item in items:
        required, optional = [], []
        for issue in item.get("issues", []):
            target = optional if (item["id"] in {"research", "us-index"}
                                  or issue.startswith(("LEADER_AUXILIARY:", "INDEX_AUXILIARY:"))
                                  or issue == "FINAL_PENDING") else required
            target.append(issue)
        for issues, destination in ((required, blocking), (optional, exclusions)):
            if issues:
                destination.append({"id": item["id"], "expected_date": item.get("expected_date"),
                                    "public_date": item.get("public_date") or item.get("remote_date"),
                                    "issues": issues})
    return {"status": "ACTION_REQUIRED" if blocking else "PUBLICATION_CHECKS_PASSED",
            "audit_complete": True, "required_publication_checks_pass": not blocking,
            "all_required_updates_complete": False if blocking else None,
            "publication_recovery_verified": False,
            "blocking_items": blocking, "excluded_or_pending_items": exclusions,
            "completion_note": "Inspection only. Recovery requires actual stage results, publication and separate public DOM verification."}


def completion_exit_code(result):
    return 2 if result["blocking_items"] else 0


def audit(root, workspace, source, ref, base, now, calendar_path, previous_calendar=None,
          next_calendar=None, nasdaq_calendar=None):
    commit = git(root, "rev-parse", ref).decode().strip()
    holidays, calendar = calendar_evidence(calendar_path, now, previous_calendar, next_calendar)
    stamp = now.strftime("%Y%m%d%H%M%S")
    def inspect(spec):
        key, label, path, cadence, hour = spec
        cta_sessions = None
        expected = None
        row = dict(id=key, label=label, path=path, cadence=cadence, expected_date=None, issues=[])
        try:
            expected = expected_day(cadence, hour, now, holidays)
            row["expected_date"] = expected.isoformat() if expected else None
            if cadence == "weekly":
                _, scheduled, shortened = weekly_source_schedule(now, holidays)
                period_start, period_end, _ = weekly_source_period(now, holidays)
                row.update(scheduled_weekly_date=scheduled.isoformat(),
                           shortened_trading_weeks=shortened,
                           expected_weekly_period={"start": period_start.isoformat(), "end": period_end.isoformat()},
                           weekly_date_policy="Actual last KRX regular session in each completed Mon-Fri week; Saturday09:00 deadline. Entirely closed or unverified weeks remain unresolved.")
        except (ValueError, KeyError, TypeError) as error:
            row.update(expected_date_status="UNRESOLVED", calendar_status="UNRESOLVED")
            row["issues"].append("CALENDAR_UNRESOLVED:" + type(error).__name__ + ":" + str(error)[:180])
        try:
            try:
                path, member, body, metadata = publication_evidence(lambda p: read_object(root, commit, p), key, path)
            except ValueError:
                if key != 'cta':
                    raise
                status = json.loads(read_object(root, commit, path))
                panel = cta_payload(read_object(root, commit, 'cta-trend/index.html'))
                if not any(day(item['weeks'][-1][0]) > day(status['week_ending']) for item in panel.values()):
                    raise
                candidates = sorted((workspace / 'reports/dashboard-health/source-calendars').glob('nasdaq_calendar_validation_*.json'))
                calendar_path_ndx = nasdaq_calendar or (candidates[-1] if candidates else None)
                if calendar_path_ndx is None:
                    raise ValueError('Official Nasdaq calendar evidence is required for independently completed extra weeks')
                ndx_calendar = load_nasdaq_calendar(calendar_path_ndx, now)
                cta_sessions = cta_completed_sessions(now, holidays, ndx_calendar)
                row['cta_market_completion_evidence'] = {'latest_closed_sessions': {k: v.isoformat() for k, v in cta_sessions.items()},
                                                          'nasdaq_calendar': ndx_calendar['evidence'],
                                                          'KRX_calendar_years': calendar['years'],
                                                          'Sunday_minimum_deadline_unchanged': True}
                path, member, body, metadata = publication_evidence(lambda p: read_object(root, commit, p), key, path, cta_sessions=cta_sessions)
            row.update(path=path, zip_member=member, **metadata)
            if key == "index-mtf" and metadata.get("publication_scope"):
                row["issues"].append("INDEX_AUXILIARY:NIKKEI_NATIVE_DAILY_EXCLUDED")
            d = evidence_json(body, member)
            actual = observed_day(key, d)
            row.update(remote_date=actual.isoformat(), git_sha256=sha(body), validation_status=d.get("status") or d.get("research_status"))
            if key == 'candidate-hit':
                published_analysis = json.loads(read_object(root, commit, 'market-analysis/analysis_latest.json'))
                analysis_path = 'market-analysis/analysis_latest.json'
                revisions = git(root, 'log', '--format=%H', commit, '--', analysis_path).decode().splitlines()
                last_cohort = latest_nonempty_candidate_date(json.loads(read_object(root, revision, analysis_path)) for revision in revisions)
                historical_due = completed_candidate_history_date(d, published_analysis, last_cohort)
                if historical_due is not None:
                    expected = historical_due
                    row.update(expected_date=expected.isoformat(), cadence='published-candidate-history',
                               history_scope='Fully evaluated actual published history; no new public candidates.',
                               current_selection_status_checked_separately=True,
                               upstream_recommendation_selection_complete=published_analysis.get('data_validation', {}).get('recommendation_selection_complete'))
            if expected and actual < expected:
                row["issues"].append("EXPECTED_DATE_NOT_PUBLISHED")
            if actual > now.date():
                row["issues"].append("FUTURE_DATE")
            row["issues"].extend(json_issues(key, d, now))
            local = workspace / path
            if local.is_file():
                try:
                    local_body = local.read_bytes()
                    local_d = evidence_json(local_body, member)
                    row.update(local_date=observed_day(key, local_d).isoformat(), primary_checkout_matches_remote=sha(local_body) == sha(body))
                except (ValueError, KeyError, zipfile.BadZipFile) as e:
                    row.update(local_evidence_status="UNAVAILABLE:" + type(e).__name__, primary_checkout_matches_remote=False)
            published = fetch(base, path, stamp)
            public_d = evidence_json(published, member)
            matches = sha(published) == sha(body) if member else canonical(published) == canonical(body)
            row.update(public_sha256=sha(published), public_date=observed_day(key, public_d).isoformat(), pages_matches_commit=matches)
            if not row["pages_matches_commit"]:
                row["issues"].append("PAGES_DIFFERS_FROM_PINNED_COMMIT")
            if metadata.get("independent_chart_path"):
                chart_body = fetch(base, metadata["independent_chart_path"], stamp)
                if sha(chart_body) != metadata["independent_chart_sha256"]:
                    row["issues"].append("INDEPENDENT_NIKKEI_CHART_HASH_MISMATCH")
            if key == "cta":
                public_html = fetch(base, "cta-trend/index.html", stamp)
                row["public_cta_html_sha256"] = sha(public_html)
                if sha(public_html) != d["html_sha256"]:
                    row["issues"].append("CTA_PUBLIC_HTML_HASH_MISMATCH")
                validate_cta(public_html, actual, completed_sessions=cta_sessions)
            if key in ("reports", "report-signals", "daily-report"):
                row["source_publication_check"] = "REQUIRED_IF_NO_NEW_ROWS; data age alone is not a failure"
            if key == "futures-zip":
                futures = json.loads(read_object(root, commit, "supply-zone/latest.json"))
                if member:
                    row["public_zip_verification"] = verify_review_bundle(
                        published, read_object(root, commit, "supply-zone/latest.json"), PurePosixPath(path).name,
                        lambda n: read_object(root, commit, "supply-zone/" + n))
                    row["public_zip_contents_verified"] = True
                elif day(d["as_of"]) != day(futures["as_of"]):
                    row["issues"].append("BUNDLE_REVIEW_DATE_MISMATCH")
                else:
                    archive = fetch(base, "supply-zone/" + d["file"], stamp)
                    verify_bundle(d, archive, futures, lambda n: read_object(root, commit, "supply-zone/" + n))
                    row["public_zip_contents_verified"] = True
            if key == "etf":
                row["period"] = {"start": d.get("start_date"), "end": d.get("end_date")}
                if row.get("expected_weekly_period") and row["period"] != row["expected_weekly_period"]:
                    row["issues"].append("WEEKLY_SOURCE_PERIOD_MISMATCH")
            if key in ("market-raw", "futures"):
                row["public_assets_verified"] = check_assets(root, commit, path, d, base, stamp)
        except Exception as e:
            row["issues"].append("CHECK_FAILED:" + type(e).__name__ + ":" + str(e)[:180])
        return row
    with ThreadPoolExecutor(max_workers=5) as pool:
        items = list(pool.map(inspect, SPECS))
    state = workspace / ".codex_tmp" / ("daily_market_" + now.strftime("%Y%m%d") + "_state.json")
    state_note = {"path": str(state), "present": state.is_file()}
    if state.is_file():
        d = json.loads(state.read_text(encoding="utf-8-sig"))
        state_note["stages"] = {k: {a: v.get(a) for a in ("status", "exit_code", "completed_at", "reason") if a in v} for k, v in d.items() if isinstance(v, dict)}
        state_note["note"] = "A historical stage failure does not prove a current stall; inspect recovery and active processes."
    sources = []
    for rel in ("cash_management/wise_daily/wise_final_latest.json", "cash_management/monthly/validation_latest.json",
                "cash_management/staged/validation_latest.json", "index_multitimeframe/validation_latest.json",
                "us_index_multitimeframe/validation_latest.json", "index_direction_model/index_direction_research_latest.json",
                "leader_mapping_integrated/validation_latest.json", "market_context_runner/validation_latest.json"):
        p = source / "output" / rel
        record = {"path": str(p)}
        try:
            body = p.read_bytes()
            d = json.loads(body)
            record.update(sha256=sha(body), trade_date=d.get("trade_date"), status=d.get("status") or d.get("research_status"),
                          can_use_for_decision=d.get("can_use_for_decision"), can_use_for_context=d.get("can_use_for_context"))
        except (OSError, ValueError) as e:
            record["error"] = type(e).__name__
        sources.append(record)
    resolution = completion_state(items)
    return {"checked_at": now.isoformat(), "pinned_commit": commit, "calendar": calendar, "items": items,
            "state_evidence": state_note, "source_snapshots": sources, "resolution": resolution,
            "summary": {"items": len(items), "items_with_findings": sum(bool(x["issues"]) for x in items),
                        "required_items_unresolved": len(resolution["blocking_items"]), "exit_code": completion_exit_code(resolution)},
            "public_dom_verified": False, "public_dom_note": "Separate rendered DOM QA is required. Check the actual authentication gate; never bypass one.",
            "scope": "Schedule/date/JSON/schema/Pages and reviewed ZIP verification. Not full source/OCR or independent market-data validation. Fixed reference maps excluded; live API/links need separate response checks."}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--workspace-root", type=Path, default=Path.home() / "Documents/New project")
    parser.add_argument("--source-root", type=Path, default=Path.home() / "Desktop/trading_strength")
    parser.add_argument("--ref", default="origin/main")
    parser.add_argument("--base-url", default="https://jsinvest.github.io/dashboard/")
    parser.add_argument("--now", type=datetime.fromisoformat)
    parser.add_argument("--calendar", type=Path)
    parser.add_argument("--previous-calendar", type=Path,
                        help="Verified prior-year KRX record; January otherwise discovers the latest prior-year record alongside --calendar.")
    parser.add_argument("--next-calendar", type=Path, help="Verified next-year KRX holiday record when a completed cash week crosses years.")
    parser.add_argument("--nasdaq-calendar", type=Path, help="Verified official Nasdaq fact-capture record; otherwise discovers the latest private source-calendars record.")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--repair-futures-bundle", action="store_true")
    args = parser.parse_args()
    now = (args.now or datetime.now(KST)).astimezone(KST)
    if args.repair_futures_bundle:
        print(json.dumps(repair_bundle(args.repo_root, args.ref, now), ensure_ascii=False))
    else:
        paths = sorted((args.source_root / "output/eod_admin_task" / now.strftime("%Y%m%d")).glob("calendar_validation_*.json"))
        calendar = args.calendar or (paths[-1] if paths else args.source_root / "output/eod_admin_task" / now.strftime("%Y%m%d") / "calendar_validation_REQUIRED.json")
        payload = audit(args.repo_root, args.workspace_root, args.source_root, args.ref, args.base_url, now, calendar, args.previous_calendar,
                        args.next_calendar, args.nasdaq_calendar)
        output = args.output or args.workspace_root / "reports/dashboard-health" / (now.strftime("%Y%m%d_%H%M%S") + ".json")
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"output": str(output), **payload["summary"], "status": payload["resolution"]["status"],
                          "findings": [{"id": x["id"], "date": x.get("remote_date"), "issues": x["issues"]} for x in payload["items"] if x["issues"]]}, ensure_ascii=False))
        raise SystemExit(completion_exit_code(payload["resolution"]))
