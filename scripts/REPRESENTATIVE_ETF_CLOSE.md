# Representative ETF regular-close publication

Approved 2026-12-25: only the nine-card 대표ETF menu changes to broker-sourced static EOD data. ETF비중/etf-weights, other quotes, source calculations and notification recipients are outside this change.

The existing evening `run_all_2.bat` collects this independent supplement once, using `scripts/representative_etf_close.py`. The existing 20:30 start owner and 21:00 final publication owner keep their schedules. This supplement does not invoke a whole batch or futures EOD, query an account, place orders, open an HTS window or send messages.

The collector uses the existing Kiwoom REST authentication client and only ka10081, ka10080 and ka10001 quote endpoints. Plain six-character KRX codes are required. The existing official KRX calendar checker resolves the latest completed day and previous valid trading day, including the previous calendar year at New Year. Same-day data before 18:10 KST cannot be published as the completed day. The scheduled collection at20:30 is after this guard; the original batch start gate remains unchanged.

Daily original-price OHLC and the last two completed closes are checked against the broker's coded quote, signed change and rounded percent. Saved1/5/30-minute candles contain only09:00–15:30 KRX timestamps; their15:30 close must equal the daily close. No missing/no-trade minute is fabricated. Weekly candles are aggregated from the same saved daily series. The headline always compares the completed daily close with the previous valid daily close even when another chart interval is selected. Raw broker daily volumes are preserved as reported; no sum-of-minutes equality is invented.

Private raw evidence and results: `trading_strength/output/representative_etf_close/audit/<day>/<run>/`. The validated candidate is `output/representative_etf_close/latest.json` and its dated counterpart. Credentials, authentication headers, local paths and raw account data are never included in public JSON. All nine instruments and all retained chart modes must pass before the candidate is replaced. Failure, a missing instrument, a same-day conflict or an older candidate preserves the last normal payload. Identical values preserve the exact previous bytes, generated timestamp and date. A closed day with a verified latest candidate is a no-op. Kernel file locks are released if the process exits, without an unattended stale lock file blocking later days.

The21:00 final owner runs the independent publisher after checking the same-date candidate:

```
python -B scripts/publish_representative_etf_close.py
```

Only `representative-etf/latest.json` and its dated JSON are committed from a dedicated, reusable sparse worktree based on current origin/main. It checks for local changes before reuse and checks out only the ETF files and public verifier, so it does not duplicate the full dashboard archive each day. Other staged/working files and notifications are untouched. Concurrent unrelated remote changes are rebased without force. The same commit's Pages success, public JSON hashes and real PC/mobile DOM are required. A deployment timeout is `PUBLIC_VERIFICATION_PENDING`, not completion; resume `--verify-only` without another push. A collector failure does not block independently valid market/recommendation publication; keep the previous ETF date and recover only this supplement. No previous accepted message is resent.

For manual recovery, invoke the collector alone with `--trade-date YYYYMMDD`; `--refresh` rechecks the same completed day while retaining identical last-good bytes. A same-date source correction is held for explicit comparison. Do not rerun the entire batch for this menu.

Checks: `python -B -m unittest scripts.test_representative_etf_close`, article/calendar/CTA regressions as applicable, `node scripts/verify_representative_etf_public.cjs --expected <candidate> --as-of YYYY-MM-DD` and exact changed-file review. Bootstrap UI publication includes the catalog, view module and initial validated snapshot. Subsequent days change data files only. No browser live ETF request, ten-minute ETF timer or resize-triggered ETF HTTP fetch is allowed.
