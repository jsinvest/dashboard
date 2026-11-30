"""Copy a validated US/Nikkei context run into dashboard assets; no Git or collection."""
import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def recent_complete_window(frame, daily, target, us):
    """A separate reset window; never repairs or approves the canonical history."""
    import pandas as pd
    from datetime import datetime, time
    if frame.empty or frame.index.duplicated().any():
        raise ValueError("Empty/duplicate recent-window input")
    columns = ["open", "high", "low", "close"]
    if frame[columns].isna().any().any() or (frame[columns] <= 0).any().any():
        raise ValueError("Missing/nonpositive recent-window OHLC")
    if ((frame.high < frame[columns].max(axis=1)) | (frame.low > frame[columns].min(axis=1))).any():
        raise ValueError("Invalid recent-window OHLC")
    expected_days = us.sessions(frame.index[0].date(), target)
    if set(frame.index.date) - set(expected_days):
        raise ValueError("Unexpected intraday session")
    gaps = []
    for day in expected_days:
        expected = pd.date_range(datetime.combine(day, time(9, 30), us.NY), us.close_time(day), freq="5min", inclusive="left")
        observed = frame.index[frame.index.date == day]
        if not observed.difference(expected.append(pd.DatetimeIndex([us.close_time(day)]))).empty:
            raise ValueError("Unexpected intraday timestamp")
        missing = expected.difference(frame.index)
        if len(missing):
            gaps.append({"date": str(day), "missing_5m_count": len(missing), "missing_timestamps": [t.isoformat() for t in missing]})
    last_bad = max((us.date.fromisoformat(g["date"]) for g in gaps), default=None)
    active = frame[frame.index.date > last_bad] if last_bad else frame
    if active.empty or active.index[-1].date() != target:
        raise ValueError("Latest US session has a source gap")
    active_days = set(active.index.date)
    if active_days != set(us.sessions(active.index[0].date(), target)):
        raise ValueError("Entire recent-window session missing")
    daily_days = set(daily.index.date)
    if not active_days <= daily_days:
        raise ValueError("Recent sessions do not match validated daily history")
    bars, active_gaps = us.intraday_bars(active, target)
    required = max(us.config("intraday_10m")["ma_periods"]) + 20
    if active_gaps or len(active_days) < 5 or len(bars) < required:
        raise ValueError("Incomplete/insufficient independent recent window")
    close_gap = abs(float(bars.close.iloc[-1]) / float(daily.close.iloc[-1]) - 1) * 100
    if close_gap > .10:
        raise ValueError("Recent-window/daily close mismatch")
    conf = us.config("intraday_10m")
    enriched = us.add_indicators(bars, conf["ma_kind"], conf["ma_periods"])
    analysis = us.timeframe_analysis(enriched, "intraday_15m", "complete")
    window = {"start": bars.index[0].isoformat(), "end": bars.index[-1].isoformat(),
              "complete_sessions": len(active_days), "bars_10m": len(bars), "minimum_bars": required,
              "gap_excluded_through": str(last_bad) if last_bad else None,
              "daily_session_crosscheck": "MATCH", "close_crosscheck_gap_pct": close_gap,
              "active_window_gaps": [], "filled_bars": 0, "source_gap_recovered": False,
              "policy": "Independent recent reference only; indicators restart after the last incomplete session. Canonical history remains excluded."}
    analysis.update(can_use=True, display_bar_is_partial=False, analysis_scope="INDEPENDENT_RECENT_REFERENCE_ONLY", analysis_window=window)
    return enriched, analysis, gaps


def prepare_partial(repo, run_root, source_root, validation, analysis, evidence_root):
    import pandas as pd
    from publication_privacy import transform_text, transform_zip, leaks
    sys.path.insert(0, str(source_root))
    import us_index_mtf_daily as us
    from dashboard_data_bundle import create_data_zip
    keys = ("NASDAQ", "SOX", "DOW", "NIKKEI225")
    assert set(analysis["indices"]) == set(keys)
    assert all(validation["checks"][key]["status"] == "OK" for key in keys)
    nikkei = validation["checks"]["NIKKEI225"]
    assert nikkei["intraday_can_use"] and nikkei["intraday_active_window_gaps"] == []
    assert nikkei["intraday_analysis_window"]["daily_session_crosscheck"] == "MATCH"
    for path, digest in nikkei["input_hashes"].items():
        assert sha(path) == digest, path
    out = repo / "market-analysis"
    assets = out / "us-context"
    assets.mkdir(parents=True, exist_ok=True)
    source_analysis = Path(validation["analysis_path"])
    source_validation = run_root / "validation_latest.json"
    conflicts = None
    if evidence_root and (evidence_root / "source_conflict_details.json").is_file():
        conflicts = read(evidence_root / "source_conflict_details.json")
        assert conflicts["canonical_replacement_performed"] is False and conflicts["interpolation_performed"] is False
    for name in ("us_context_latest.json", "us_index_mtf_analysis.json"):
        shutil.copy2(source_analysis, out / name)
    for name in ("us_context_validation_latest.json", "us_index_mtf_validation.json"):
        shutil.copy2(source_validation, out / name)
    indices, retained, entries = [], [{"key": "NIKKEI225", **gap} for gap in nikkei.get("intraday_source_gaps", [])], []
    for key in keys:
        item = json.loads(json.dumps(analysis["indices"][key]))
        recent = None
        frames = {}
        for tf in ("monthly", "weekly", "daily", "intraday_10m"):
            path = source_analysis.parent / f"{key}_{tf}.csv"
            shutil.copy2(path, assets / path.name)
            frames[tf] = pd.read_csv(path, index_col=0, parse_dates=True)
        if key != "NIKKEI225":
            check = validation["checks"][key]
            assert check["calendar_missing"] == 0 and check["calendar_unexpected"] == 0
            assert check["daily_audit"]["ohlc_missing"] == 0 and check["daily_audit"]["invalid_ohlc"] == 0
            five = pd.read_csv(source_analysis.parent / f"{key}_5m.csv", index_col=0, parse_dates=True)
            five.index = pd.to_datetime(five.index, utc=True).tz_convert(us.NY)
            target = us.date.fromisoformat(item["source_session_date"])
            frames["intraday_10m"], recent, gaps = recent_complete_window(five, frames["daily"], target, us)
            recent_path = assets / f"{key}_intraday_10m_recent.csv"
            frames["intraday_10m"].to_csv(recent_path, index_label="timestamp")
            entries.append((recent_path, "independent_recent/" + recent_path.name))
            retained.extend({"key": key, **gap} for gap in gaps)
            item["recent_intraday"] = recent
        confs = {tf: us.config(tf) for tf in us.TF_ORDER}
        us.plt.rcParams["font.family"] = ["Malgun Gothic", "DejaVu Sans"]
        us.plt.rcParams["axes.unicode_minus"] = False
        fig, axes = us.plt.subplots(2, 2, figsize=(15, 10), constrained_layout=True)
        for ax, tf in zip(axes.flat, us.TF_ORDER):
            state = recent if recent and tf == "intraday_10m" else item["timeframes"][tf]
            label = "최근 완전 구간 10분 · 독립 초기화" if recent and tf == "intraday_10m" else "10분봉" if tf == "intraday_10m" else confs[tf]["label"]
            us.plot_candles(ax, frames[tf], confs[tf], f"{label} · {state['state']}")
            if state.get("display_bar_is_partial"):
                ax.text(.98, .98, "진행봉 표시 / 점수 제외", transform=ax.transAxes, ha="right", va="top", fontsize=8)
        fig.suptitle(f"{item['name']} · 완료장 {item['source_session_date']} · 한국 {analysis['trade_date']}\n과거 분봉 원천 누락 미해결 · 전체 통합 판단 제외 · 독립 자료만 참고")
        chart = assets / f"{key}_mtf.png"
        fig.savefig(chart, dpi=120)
        us.plt.close(fig)
        entries.append((chart, "independent_recent/" + chart.name))
        indices.append({"key": key, "name": item["name"], "source_session_date": item["source_session_date"],
                        "timeframes": item["timeframes"], "recent_intraday": recent, "chart": "us-context/" + chart.name})
    gap_description = "; ".join(f"{g['key']} {g['date']} {g['missing_5m_count']}개 5분봉" for g in retained)
    limitations = analysis["limitations"] + [f"해외 분봉 원천 누락 미해결: {gap_description}. 전체 통합 can_use_for_context=false를 유지합니다.",
        "월·주·일 원천과 누락 이후 최근 완전 분봉은 별도 참고자료입니다. 최근 분봉은 지표를 새로 시작하며 과거 원천 복구·모델 승격·새 예측을 뜻하지 않습니다."]
    if conflicts:
        limitations.append("과거 완전 원천 후보와 현재 유효 봉에도 공급값 충돌이 있어 혼합·대체하지 않았습니다. 정본과 정정 원인은 확인 불가입니다.")
    payload = {"schema_version": 1, "trade_date": analysis["trade_date"], "source_session_date": analysis["source_session_date"],
               "generated_at": analysis["generated_at"], "status": "PARTIAL", "can_use_for_context": False,
               "partial_supplement_validated": True, "source_role": analysis["source_role"], "indices": indices,
               "nikkei_window": nikkei["intraday_analysis_window"], "retained_source_gaps": retained,
               "limitations": limitations, "source_analysis_file": "us_context_latest.json", "source_analysis_sha256": sha(source_analysis),
               "validation_file": "us_context_validation_latest.json", "validation_sha256": sha(source_validation)}
    payload["source_version_conflicts"] = [{k: source[k] for k in ("key", "overlap_rows", "conflicting_rows", "max_abs_difference")} for source in conflicts["sources"]] if conflicts else []
    entries += [(Path(a["path"]), "run/" + Path(a["path"]).relative_to(source_analysis.parent).as_posix()) for a in validation["artifacts"]]
    entries += [(source_validation, "run/validation.json"), (source_root / "us_index_mtf_daily.py", "producer/us_index_mtf_daily.py"),
                (source_root / "kospi_nikkei_mtf_daily.py", "producer/kospi_nikkei_mtf_daily.py"), (Path(__file__), "producer/prepare_verified_us_context.py")]
    for path in nikkei["input_hashes"]:
        entries.append((Path(path), "upstream_nikkei/" + Path(path).name))
    if evidence_root:
        evidence = set()
        for pattern in ("source_probe_results.json", "official_nasdaq_probe_result.json", "archive_comparison.json", "source_conflict_details.json", "probe_*.json", "current_*_daily_*.json"):
            evidence.update(evidence_root.glob(pattern))
        for p in sorted(evidence):
            entries.append((p, "source_recovery/" + p.name))
        for p in sorted((evidence_root / "archive_candidate").glob("*")):
            if p.is_file(): entries.append((p, "source_recovery/archive_candidate/" + p.name))
    payload["evidence_zip"] = create_data_zip(out / "us_context_evidence_latest.zip", entries,
        bundle_type="partial_us_nikkei_reference", as_of=analysis["trade_date"], readme="전체 통합 검증은 PARTIAL/false입니다. 과거 미국 분봉 누락과 공급버전 충돌은 미해결입니다. 월·주·일과 독립 초기화된 최근 완전 구간만 참고 표시하며 원천 혼합·보간은 하지 않았습니다.", notes=limitations)
    # Keep immutable upstream evidence untouched; publish separately hashed,
    # redacted copies using the existing dashboard privacy filter.
    public_copies = []
    for name in ("us_context_latest.json", "us_index_mtf_analysis.json", "us_context_validation_latest.json", "us_index_mtf_validation.json"):
        path = out / name
        raw = path.read_bytes()
        clean = transform_text(name, raw)
        path.write_bytes(clean)
        assert not leaks(name, clean), name
        public_copies.append({"file": name, "original_sha256": __import__("hashlib").sha256(raw).hexdigest(), "public_sha256": sha(path)})
    zip_path = out / "us_context_evidence_latest.zip"
    original_zip_sha = sha(zip_path)
    clean_zip = transform_zip(zip_path.read_bytes())
    zip_path.write_bytes(clean_zip)
    assert not leaks(zip_path.name, clean_zip), "Public ZIP privacy validation failed"
    payload["evidence_zip"].update(sha256=sha(zip_path), bytes=zip_path.stat().st_size)
    payload["privacy"] = {"upstream_evidence_unchanged": True, "source_hash_scope": "Original private upstream evidence; public copies are hashed separately", "public_copies": public_copies, "original_zip_sha256": original_zip_sha, "public_zip_sha256": sha(zip_path)}
    write(out / "us_context_public.json", payload)
    write(out / "us_context_public_validation.json", {"status": "PARTIAL", "trade_date": payload["trade_date"],
          "can_use_for_context": False, "partial_supplement_validated": True, "source_artifacts_verified": len(validation["artifacts"]),
          "source_analysis_sha256": sha(source_analysis), "public_output_sha256": sha(out / "us_context_public.json"),
          "public_zip_sha256": payload["evidence_zip"]["sha256"], "source_gap_recovered": False,
          "independent_recent_windows": {i["key"]: i["recent_intraday"]["analysis_window"] for i in indices if i["recent_intraday"]},
          "producer_sha256": sha(Path(__file__)), "note": "검증된 독립 자료의 표시 갱신이며 전체 통합 원천 복구가 아닙니다."})
    for name in ("us_context_public.json", "us_context_public_validation.json"):
        assert not leaks(name, (out / name).read_bytes()), name
    print(json.dumps({"status": "PARTIAL", "can_use_for_context": False, "partial_supplement_validated": True,
          "trade_date": payload["trade_date"], "us_session": payload["source_session_date"]}, ensure_ascii=False))


def prepare(repo, run_root, source_root, research, allow_partial=False, evidence_root=None):
    validation_path = run_root / "validation_latest.json"
    validation = read(validation_path)
    partial = validation["status"] == "PARTIAL" and validation["can_use_for_context"] is False
    assert (validation["status"] == "OK" and validation["can_use_for_context"] is True) or (allow_partial and partial)
    analysis_path = Path(validation["analysis_path"])
    assert sha(analysis_path) == validation["analysis_sha256"]
    assert sha(source_root / "us_index_mtf_daily.py") == validation["script_sha256"]
    assert sha(source_root / "kospi_nikkei_mtf_daily.py") == validation["shared_module_sha256"]
    for item in validation["artifacts"]:
        assert sha(item["path"]) == item["sha256"], item["path"]
    analysis = read(analysis_path)
    assert analysis["trade_date"] == validation["trade_date"]
    assert analysis["status"] == validation["status"] and analysis["can_use_for_context"] == validation["can_use_for_context"]
    if partial:
        assert not research, "Research publication is separate from partial US reference preparation"
        return prepare_partial(repo, run_root, source_root, validation, analysis, evidence_root)
    keys = ("NASDAQ", "SOX", "DOW", "NIKKEI225")
    assert set(analysis["indices"]) == set(keys)
    for key in keys:
        check = validation["checks"][key]
        assert check["status"] == "OK" and check["intraday_can_use"] is True
    nikkei = validation["checks"]["NIKKEI225"]
    assert nikkei["intraday_active_window_gaps"] == []
    assert nikkei["intraday_analysis_window"]["daily_session_crosscheck"] == "MATCH"
    for path, digest in nikkei["input_hashes"].items():
        assert sha(path) == digest, path
    out = repo / "market-analysis"
    assets = out / "us-context"
    assets.mkdir(parents=True, exist_ok=True)
    for name in ("us_context_latest.json", "us_index_mtf_analysis.json"):
        shutil.copy2(analysis_path, out / name)
    for name in ("us_context_validation_latest.json", "us_index_mtf_validation.json"):
        shutil.copy2(validation_path, out / name)
    indices = []
    for key in keys:
        item = analysis["indices"][key]
        chart = Path(item["chart"])
        shutil.copy2(chart, assets / chart.name)
        for suffix in ("daily", "monthly", "weekly", "intraday_10m"):
            path = analysis_path.parent / f"{key}_{suffix}.csv"
            shutil.copy2(path, assets / path.name)
        indices.append({"key": key, "name": item["name"], "source_session_date": item["source_session_date"],
                        "timeframes": item["timeframes"], "chart": "us-context/" + chart.name})
    payload = {"schema_version": 1, "trade_date": analysis["trade_date"], "source_session_date": analysis["source_session_date"],
               "generated_at": analysis["generated_at"], "status": "OK", "can_use_for_context": True,
               "source_role": analysis["source_role"], "indices": indices, "nikkei_window": nikkei["intraday_analysis_window"],
               "retained_source_gaps": nikkei["intraday_source_gaps"], "limitations": analysis["limitations"],
               "source_analysis_file": "us_context_latest.json", "source_analysis_sha256": sha(analysis_path),
               "validation_file": "us_context_validation_latest.json", "validation_sha256": sha(validation_path)}

    # A separate stable snapshot corrects mutable-source hash drift without
    # creating a new published forecast, ledger entry, order, or allocation.
    if research:
        model = read(research)
        assert model["research_status"] == "RESEARCH_ONLY"
        mismatches = [Path(path).name for path, digest in model["data_quality"]["source_files"].items() if sha(path) != digest]
        assert not mismatches, mismatches
        model["publication_validation"] = {"trade_date": model["trade_date"], "source_hashes_match": True,
            "source_count_verified": len(model["data_quality"]["source_files"]), "mismatched_sources": [],
            "can_use_for_decision": False, "snapshot_recomputation": True,
            "optional_source_warnings": [] if model["squeeze_research"].get("status") == "OK_RESEARCH_ONLY" else [{"source":"Squeeze", "status":model["squeeze_research"].get("status"), "reason":model["squeeze_research"].get("reason"), "excluded":True}],
            "note": "마지막 검증 완료 지수 기준일의 고정 입력으로 연구를 재계산. 신규 사전 예측 게시·정식 모델 승격 아님. 원천의 중복·정정 한계와 RESEARCH_ONLY 유지"}
        for name in ("index_direction_research_latest.json", "index_direction_research.json"):
            write(out / name, model)
    sys.path.insert(0, str(source_root))
    from dashboard_data_bundle import create_data_zip
    entries = [(Path(item["path"]), "run/" + Path(item["path"]).relative_to(analysis_path.parent).as_posix()) for item in validation["artifacts"]]
    entries += [(validation_path, "run/validation.json"), (source_root / "us_index_mtf_daily.py", "producer/us_index_mtf_daily.py")]
    nikkei_source_folder = None
    for path in nikkei["input_hashes"]:
        p = Path(path)
        entries.append((p, "upstream_nikkei/" + p.name))
        nikkei_source_folder = p.parent.parent
    if nikkei_source_folder:
        for name in [f"validation_{analysis['trade_date']}.json", f"manifest_{analysis['trade_date']}.json"]:
            entries.append((nikkei_source_folder / name, "upstream_nikkei/" + name))
        for p in sorted((nikkei_source_folder / "raw").glob("nikkei225_*")):
            entries.append((p, "upstream_nikkei/raw/" + p.name))
    metadata = create_data_zip(out / "us_context_evidence_latest.zip", entries,
        bundle_type="verified_us_nikkei_context", as_of=analysis["trade_date"],
        readme="미국 완료장과 같은 한국 기준일 니케이 보조 자료. 니케이 과거 원천 누락은 보존하며 10분 계산은 누락 이후의 완전 연속 구간에서 새로 시작합니다. 원천을 채우거나 공백 전후를 연결하지 않습니다. Yahoo 지연 보조 원천입니다.",
        notes=analysis["limitations"])
    payload["evidence_zip"] = metadata
    write(out / "us_context_public.json", payload)
    write(out / "us_context_public_validation.json", {"status": "OK", "trade_date": payload["trade_date"],
        "source_artifacts_verified": len(validation["artifacts"]), "source_analysis_sha256": sha(analysis_path),
        "public_output_sha256": sha(out / "us_context_public.json"), "public_zip_sha256": metadata["sha256"],
        "source_gap_recovered": False, "nikkei_active_window": payload["nikkei_window"],
        "note": "현재 계산 구간만 검증 통과. 10월 15일 원천 누락 복구를 뜻하지 않음"})
    print(json.dumps({"status": "OK", "trade_date": payload["trade_date"], "us_session": payload["source_session_date"], "nikkei_window": payload["nikkei_window"]}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--run-root", type=Path, required=True)
    parser.add_argument("--source-root", type=Path, default=Path.home() / "Desktop/trading_strength")
    parser.add_argument("--research", type=Path)
    parser.add_argument("--allow-partial-supplement", action="store_true", help="Retain canonical PARTIAL/false; display independently validated timeframes only")
    parser.add_argument("--recovery-evidence-root", type=Path)
    args = parser.parse_args()
    prepare(args.repo_root, args.run_root, args.source_root, args.research, args.allow_partial_supplement, args.recovery_evidence_root)
