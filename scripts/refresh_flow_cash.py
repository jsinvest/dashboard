"""Append verified KRX close data to the cash chart when the flow snapshot advances."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
from pathlib import Path
import sys


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(value):
    return int(value.replace(",", ""))


def sessions(start, end, holidays):
    day = date.fromisoformat(start)
    while day.isoformat() <= end:
        if day.weekday() < 5 and day.isoformat() not in holidays:
            yield day.isoformat()
        day += timedelta(days=1)


def annual_holidays(client, year):
    host = "https://open.krx.co.kr"
    headers = {"Referer": host + "/"}
    token = client.get(host + "/contents/COM/GenerateOTP.jspx", params={
        "name": "form", "bld": "MKD/01/0110/01100305/mkd01100305_01"
    }, headers=headers, timeout=25)
    token.raise_for_status()
    response = client.post(host + "/contents/OPN/99/OPN99000001.jspx", data={
        "code": token.text.strip(), "search_bas_yy": year, "gridTp": "KRX"
    }, headers=headers, timeout=25)
    response.raise_for_status()
    days = response.json()["block1"]
    require(len(days) >= 5 and all(r["calnd_dd"].startswith(str(year)) and
            r["holdy_nm"].strip() for r in days), "KRX annual calendar missing")
    return {date.fromisoformat(r["calnd_dd"]).isoformat() for r in days}


def fetch_period(client, expected):
    def query(code, key="output", **params):
        response = client.post("https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd", data={
            "bld": "dbms/MDC/STAT/standard/MDCSTAT" + code,
            "strtDd": expected[0].replace("-", ""), "endDd": expected[-1].replace("-", ""),
            **params
        }, timeout=35)
        response.raise_for_status()
        rows = response.json()[key]
        keyed = {row["TRD_DD"].replace("/", "-"): row for row in rows}
        require(len(keyed) == len(rows) and sorted(keyed) == expected, code + " date coverage")
        return keyed

    stk = dict(mktId="STK", etf="", etn="", elw="", trdVolVal="2", askBid="3")
    general = query("02202", inqTpCd="2", **stk)
    detail = query("02203", detailView="1", **stk)
    index = query("00301", indIdx="1", indIdx2="028")
    ownership = query("03601", "block1", locale="ko_KR", mktId="STK", money="1", share="1")
    for day in expected:
        g, d, o = general[day], detail[day], ownership[day]
        t = [number(d["TRDVAL" + str(i)]) for i in range(1, 12)]
        require(sum(t) == number(d["TRDVAL_TOT"]) == 0 and
                [sum(t[:7]), t[7], t[8], t[9]+t[10]] ==
                [number(g["TRDVAL"+str(i)]) for i in range(1, 5)], day+" investor totals")
        flow = dict(date=day, foreign=t[9]+t[10], foreign_registered=t[9], foreign_other=t[10],
                    institution=sum(t[:7]), individual=t[8], corporation_other=t[7])
        holding = dict(date=day, pct=float(o["MKTCAP_RTO"]), market_cap_won=str(number(o["MKTCAP"])),
                       foreign_market_cap_won=str(number(o["FORN_HD_MKTCAP"])))
        yield flow, holding, float(index[day]["CLSPRC_IDX"].replace(",", ""))


def validate(data, comp):
    dates = data["calendar"]["expected_sessions"]
    rows, own = data["rows"], data["ownership"]
    require(data["market"] == "KRX KOSPI (STK)" and data["unit"] == "KRW" and
            own["metric"] == "foreign_market_cap_share" and own["unit"] == "percent", "wrong units")
    require(dates[-1] == data["as_of"] == own["as_of"] == comp["asOf"], "different close dates")
    require(dates == list(sessions(dates[0], dates[-1], set(data["calendar"]["holidays"])))
            == [r["date"] for r in rows] == [r["date"] for r in own["rows"]]
            == sorted(data["index"]), "gaps or duplicates")
    for r, o in zip(rows, own["rows"]):
        day = r["date"]
        require(r["foreign"] == r["foreign_registered"] + r["foreign_other"] and
                r["foreign"] + r["institution"] + r["individual"] + r["corporation_other"] == 0,
                day+" net flow")
        cap, held = Decimal(o["market_cap_won"]), Decimal(o["foreign_market_cap_won"])
        require(0 < held <= cap and abs(held*100/cap - Decimal(str(o["pct"]))) <= Decimal(".00501")
                and 0 < data["index"][day] < float("inf"), day+" ownership or index")
    by_date = {r["date"]:r for r in rows}
    for r in comp["daily"]:
        day = r["d"]
        require(comp["index"][day] == data["index"][day] and
                all(abs(by_date[day][k] - r[field]*1000000) <= 500000
                    for k,field in [("foreign","fc"),("institution","ic")]), day+" comparison mismatch")


def update(data, comp):
    end = comp["asOf"]
    require(end >= data["as_of"], "cannot roll back cash data")
    if end > data["as_of"]:
        import requests
        cal, own = data["calendar"], data["ownership"]
        holidays = set(cal["holidays"])
        start = (date.fromisoformat(data["as_of"]) + timedelta(days=1)).isoformat()
        with requests.Session() as client:
            client.headers.update({"User-Agent":"Mozilla/5.0", "Referer":"https://data.krx.co.kr/"})
            for year in range(int(start[:4]), int(end[:4])+1):
                if not any(d.startswith(str(year)) for d in holidays):
                    holidays.update(annual_holidays(client, year))
                dates = list(sessions(max(start, f"{year}-01-01"), min(end, f"{year}-12-31"), holidays))
                if not dates:
                    continue
                for flow, holding, close in fetch_period(client, dates):
                    data["rows"].append(flow)
                    own["rows"].append(holding)
                    data["index"][flow["date"]] = close
                cal["expected_sessions"].extend(dates)
        cal["holidays"] = sorted(holidays)
        data["as_of"] = own["as_of"] = end
        data["acquired_at"] = datetime.now(timezone.utc).isoformat()
        own["coverage"].update(expected=len(data["rows"]), actual=len(own["rows"]))
        for source in data["sources"]:
            source["rows"] = len(data["rows"])
    validate(data, comp)


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    target = folder / "cash.json"
    data = json.loads(target.read_bytes())
    comp = json.loads((folder / "comparison.json").read_bytes())
    previous = data["as_of"]
    update(data, comp)
    if previous != data["as_of"]:
        content = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
        temp = target.with_suffix(".json.tmp")
        temp.write_text(content+"\n", encoding="utf-8", newline="\n")
        temp.replace(target)
    print("Verified KRX cash and ownership", data["as_of"], len(data["rows"]))
