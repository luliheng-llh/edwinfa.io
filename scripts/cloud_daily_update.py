"""ALPHA DESK Cloud Daily Auto-Update Engine (GitHub Actions Ready)
Runs daily after A-share market close on GitHub Actions Ubuntu runners:
  1. Fetches full A-share (~5,580 stocks) & benchmark close snapshot via Tencent qt.gtimg.cn
  2. Appends latest trading day to compact rolling 150d history (data/tracked_150d.csv.gz)
  3. Recomputes market breadth, thermometer, boards, top turnover, HS300 movers,
     Low-Vol HS300 radar, J-Dip radar, and sector/stock 5d OHLCV money flow
  4. Fetches live Convertible Bond market (JSL index + 300+ active bonds + redeem alerts)
  5. Fetches latest Sina Finance broker research reports (direct vReport_Show URLs)
  6. Fetches latest Sina 7x24 A-share flashes; if GEMINI_API_KEY is set, uses Gemini
     to generate structured trader interpretation & rumor verification automatically
  7. Writes desk_data.js & desk_data.json (zero NaN, strict 6-source direct URLs)
"""
import gzip
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import requests

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SITE_DIR = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(SITE_DIR, "data")
DESK_JSON = os.path.join(SITE_DIR, "desk_data.json")
DESK_JS = os.path.join(SITE_DIR, "desk_data.js")

ALLOWED_SOURCES = {"通达信", "新浪财经", "东方财富", "同花顺", "财联社", "证券时报"}
ALLOWED_DOMAINS = ("tdx.com.cn", "sina.com.cn", "sina.cn", "eastmoney.com", "10jqka.com.cn", "cls.cn", "stcn.com")


def to_tc_sym(code: str) -> str:
    return code.replace(".", "")


def limit_threshold(board: str, name: str) -> float:
    if "ST" in name.upper():
        return 4.8
    if board == "BSE":
        return 29.5
    if board in ("STAR", "CHINEXT"):
        return 19.6
    return 9.7


def fetch_tencent_batch(tc_syms: list) -> dict:
    """Fetch quote fields from Tencent qt.gtimg.cn in parallel batches of 60."""
    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0"})
    batches = [tc_syms[i:i + 60] for i in range(0, len(tc_syms), 60)]

    def worker(batch):
        res = {}
        url = "https://qt.gtimg.cn/q=" + ",".join(batch)
        for attempt in range(2):
            try:
                r = session.get(url, timeout=12)
                r.encoding = "gbk"
                for ln in r.text.splitlines():
                    if '="' not in ln:
                        continue
                    lhs, rhs = ln.split('="', 1)
                    sym = lhs.replace("v_", "").strip()
                    p = rhs.split('"')[0].split("~")
                    if len(p) < 39 or not p[3]:
                        continue
                    try:
                        c = float(p[3])
                        prev = float(p[4])
                        o = float(p[5])
                        vol = float(p[6]) * 100.0  # hands -> shares
                        dt_raw = str(p[30]).strip()
                        dt = f"{dt_raw[:4]}-{dt_raw[4:6]}-{dt_raw[6:8]}" if len(dt_raw) >= 8 else ""
                        pct = float(p[32])
                        h = float(p[33])
                        l = float(p[34])
                        amt = float(p[37]) * 10000.0  # 万元 -> 元
                        turn = float(p[38]) if p[38] else 0.0
                        res[sym] = {
                            "name": p[1].strip(), "date": dt,
                            "open": o, "high": h, "low": l, "close": c, "prev": prev,
                            "volume": vol, "amount": amt, "pct": pct, "turn": turn,
                        }
                    except Exception:
                        continue
                break
            except Exception:
                time.sleep(0.5)
        return res

    out = {}
    with ThreadPoolExecutor(max_workers=10) as ex:
        for chunk_res in ex.map(worker, batches):
            out.update(chunk_res)
    return out


def calc_stock_pulse_from_df(df_one: pd.DataFrame, code: str, name: str) -> dict | None:
    if df_one is None or len(df_one) < 5:
        return None
    df = df_one.tail(30).reset_index(drop=True)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    raw_c = df["close"].to_numpy(dtype=np.float64)
    bf = df["back_adjust_factor"].fillna(1.0).to_numpy(dtype=np.float64)
    amt = df["amount"].fillna(0.0).to_numpy(dtype=np.float64)
    pct = df["pctChg"].fillna(0.0).to_numpy(dtype=np.float64)
    c = raw_c * bf
    n = len(df)
    hl = h - l
    mfm = np.where(hl > 1e-6, ((raw_c - l) - (h - raw_c)) / np.where(hl > 1e-6, hl, 1.0), np.sign(pct))
    daily_flow_yi = mfm * amt / 1e8

    pct1d = float(pct[-1])
    pct5d = float((c[-1] / c[-6] - 1.0) * 100.0) if n >= 6 else float((c[-1] / c[0] - 1.0) * 100.0)
    pct20d = float((c[-1] / c[-21] - 1.0) * 100.0) if n >= 21 else float((c[-1] / c[0] - 1.0) * 100.0)
    amt5_avg = float(amt[-5:].mean()) if n >= 5 else float(amt.mean())
    amt20_avg = float(amt[-20:].mean()) if n >= 20 else float(amt.mean())
    sp_len = min(15, n)
    sp_c = c[-sp_len:]
    spark15 = [round(float((x / sp_c[0] - 1.0) * 100.0), 2) for x in sp_c]
    return {
        "code": code, "name": name,
        "close": round(float(raw_c[-1]), 2),
        "pct1d": round(pct1d, 2), "pct5d": round(pct5d, 2), "pct20d": round(pct20d, 2),
        "amt1d_yi": round(float(amt[-1] / 1e8), 2),
        "amt5d_yi": round(float(amt[-5:].sum() / 1e8), 2),
        "flow1d_yi": round(float(daily_flow_yi[-1]), 2),
        "flow5d_yi": round(float(daily_flow_yi[-5:].sum()), 2),
        "vol_ratio": round(amt5_avg / max(amt20_avg, 1.0), 2),
        "spark15": spark15,
        "spark_dates": df["date"].astype(str).tolist()[-sp_len:],
    }


def calc_sector_pulse_map(codes: list, hist_groups: dict, name_map: dict, pulse_cache: dict) -> dict:
    items = []
    for cd in codes:
        if cd not in pulse_cache:
            pulse_cache[cd] = calc_stock_pulse_from_df(hist_groups.get(cd), cd, name_map.get(cd, cd))
        if pulse_cache[cd] is not None:
            items.append(pulse_cache[cd])
    if not items:
        return {"pct1d": 0.0, "pct5d": 0.0, "pct20d": 0.0, "flow1d_yi": 0.0, "flow5d_yi": 0.0, "amt5d_yi": 0.0, "vol_ratio": 1.0, "spark15": [], "stocks": []}
    min_len = min(len(x["spark15"]) for x in items)
    spark = [round(float(np.mean([x["spark15"][-min_len + k] for x in items])), 2) for k in range(min_len)]
    return {
        "pct1d": round(float(np.mean([x["pct1d"] for x in items])), 2),
        "pct5d": round(float(np.mean([x["pct5d"] for x in items])), 2),
        "pct20d": round(float(np.mean([x["pct20d"] for x in items])), 2),
        "flow1d_yi": round(float(sum(x["flow1d_yi"] for x in items)), 2),
        "flow5d_yi": round(float(sum(x["flow5d_yi"] for x in items)), 2),
        "amt5d_yi": round(float(sum(x["amt5d_yi"] for x in items)), 2),
        "vol_ratio": round(float(np.mean([x["vol_ratio"] for x in items])), 2),
        "spark15": spark,
        "stocks": [
            {
                "code": x["code"], "name": x["name"], "close": x["close"],
                "pct1d": x["pct1d"], "pct5d": x["pct5d"], "pct20d": x["pct20d"],
                "flow1d_yi": x["flow1d_yi"], "flow5d_yi": x["flow5d_yi"],
                "amt1d_yi": x["amt1d_yi"], "vol_ratio": x["vol_ratio"],
            }
            for x in items
        ],
    }


def fetch_live_cb(prev_cb: dict, hist_groups: dict, name_map: dict, pulse_cache: dict, latest_date: str) -> dict:
    """Refresh Convertible Bonds via AkShare JSL endpoints; fall back cleanly if throttled."""
    try:
        import akshare as ak
        df_idx = df_red = None
        for attempt in range(3):
            try:
                if df_idx is None:
                    df_idx = ak.bond_cb_index_jsl()
                if df_red is None:
                    df_red = ak.bond_cb_redeem_jsl()
                if df_idx is not None and df_red is not None:
                    break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2.0)
        if df_idx is None or len(df_idx) == 0 or df_red is None or len(df_red) == 0:
            return prev_cb
        idx60 = df_idx.tail(60).reset_index(drop=True).to_dict("records")
        last_i = idx60[-1]
        base_dt = pd.Timestamp(str(last_i.get("price_dt", latest_date)))

        def to_sc(s6):
            s6 = str(s6 or "").strip().zfill(6)
            return ("sh." if s6.startswith(("60", "68")) else ("sz." if s6.startswith(("00", "30")) else "bj.")) + s6

        all_bonds = []
        for r in df_red.to_dict("records"):
            code = str(r.get("代码", "")).strip()
            name = str(r.get("名称", "")).strip()
            try:
                price = float(r.get("现价", 0) or 0)
                stk_p = float(r.get("正股价", 0) or 0)
                conv_p = float(r.get("转股价", 0) or 0)
                rem_size = float(r.get("剩余规模", 0) or 0)
            except Exception:
                continue
            if not (np.isfinite(price) and np.isfinite(stk_p) and np.isfinite(conv_p)) or price <= 0 or conv_p <= 0 or stk_p <= 0:
                continue
            conv_val = 100.0 * stk_p / conv_p
            prem_pct = (price / conv_val - 1.0) * 100.0
            dblow = price + prem_pct
            mat_str = str(r.get("到期日", "") or "").strip()
            rem_yrs = round(max(0.0, (pd.Timestamp(mat_str) - base_dt).days / 365.25), 2) if len(mat_str) == 10 else 0.0
            status = str(r.get("强赎状态", "") or "").strip()
            if status.lower() in ("nan", "none", "nat"):
                status = ""
            last_td = str(r.get("最后交易日", "") or "").strip()
            if last_td.lower() in ("nan", "none", "nat"):
                last_td = ""
            try:
                redeem_p = float(r.get("强赎价", 0) or 0)
                if not np.isfinite(redeem_p):
                    redeem_p = 0.0
            except Exception:
                redeem_p = 0.0
            stk_code = to_sc(r.get("正股代码", ""))
            if stk_code not in pulse_cache:
                pulse_cache[stk_code] = calc_stock_pulse_from_df(hist_groups.get(stk_code), stk_code, str(r.get("正股名称", "")).strip())
            sp = pulse_cache.get(stk_code)
            all_bonds.append({
                "code": code, "name": name, "price": round(price, 2), "pct1d": None,
                "stk_code": stk_code, "stk_name": str(r.get("正股名称", "")).strip(),
                "stk_price": round(stk_p, 2),
                "stk_pct1d": sp["pct1d"] if sp else 0.0,
                "stk_pct5d": sp["pct5d"] if sp else 0.0,
                "stk_flow5d": sp["flow5d_yi"] if sp else 0.0,
                "conv_val": round(conv_val, 2), "prem_pct": round(prem_pct, 2),
                "dblow": round(dblow, 2), "rem_size": round(rem_size, 2),
                "rem_yrs": rem_yrs, "maturity": mat_str,
                "status": status or "正常",
                "count_str": "" if str(r.get("强赎天计数", "")).lower() in ("nan", "none") else str(r.get("强赎天计数", "")).strip(),
                "last_trade_date": last_td,
                "redeem_price": round(redeem_p, 2) if redeem_p > 0 else None,
                "redeem_loss_pct": round((redeem_p / price - 1.0) * 100.0, 2) if redeem_p > 0 else None,
            })

        redeem_alerts = sorted(
            [b for b in all_bonds if "要强赎" in b["status"] or "已公告强赎" in b["status"]],
            key=lambda x: (x["last_trade_date"] or "9999-99-99", x["redeem_loss_pct"] if x["redeem_loss_pct"] is not None else 0.0),
        )
        safe = [b for b in all_bonds if "要强赎" not in b["status"] and "已公告强赎" not in b["status"] and abs(b["price"] - 100.0) > 1e-4]
        out = dict(prev_cb)
        out["latest_date"] = str(last_i.get("price_dt", latest_date))
        out["overview"] = {
            "jsl_price": round(float(last_i.get("price", 0)), 2),
            "jsl_pct1d": round(float(last_i.get("increase_rt", 0)), 2),
            "count": int(last_i.get("count", len(all_bonds))),
            "total_size_yi": round(float(last_i.get("amount", 0)), 1),
            "volume_yi": round(float(last_i.get("volume", 0)), 1),
            "turnover_rt": round(float(last_i.get("turnover_rt", 0)), 2),
            "mid_price": round(float(last_i.get("mid_price", 0)), 2),
            "avg_price": round(float(last_i.get("avg_price", 0)), 2),
            "mid_conv_val": round(float(last_i.get("mid_convert_value", 0)), 2),
            "mid_prem": round(float(last_i.get("mid_premium_rt", 0)), 2),
            "avg_dblow": round(float(last_i.get("avg_dblow", 0)), 2),
            "temperature": round(float(last_i.get("temperature", 0)), 2),
            "redeem_alert_cnt": len(redeem_alerts),
            "no_redeem_cnt": sum(1 for b in all_bonds if b["status"] == "公告不强赎"),
        }
        out["buckets"] = [
            {"label": "<90元", "cnt": int(last_i.get("price_90", 0)), "pct": round(float(last_i.get("increase_rt_90", 0)), 2)},
            {"label": "90~100元", "cnt": int(last_i.get("price_90_100", 0)), "pct": round(float(last_i.get("increase_rt_90_100", 0)), 2)},
            {"label": "100~110元", "cnt": int(last_i.get("price_100_110", 0)), "pct": round(float(last_i.get("increase_rt_100_110", 0)), 2)},
            {"label": "110~120元", "cnt": int(last_i.get("price_110_120", 0)), "pct": round(float(last_i.get("increase_rt_110_120", 0)), 2)},
            {"label": "120~130元", "cnt": int(last_i.get("price_120_130", 0)), "pct": round(float(last_i.get("increase_rt_120_130", 0)), 2)},
            {"label": ">130元", "cnt": int(last_i.get("price_130", 0)), "pct": round(float(last_i.get("increase_rt_130", 0)), 2)},
        ]
        out["series_60d"] = {
            "dates": [str(x.get("price_dt", "")) for x in idx60],
            "jsl_price": [round(float(x.get("price", 0)), 2) for x in idx60],
            "mid_price": [round(float(x.get("mid_price", 0)), 2) for x in idx60],
            "mid_prem": [round(float(x.get("mid_premium_rt", 0)), 2) for x in idx60],
            "temp": [round(float(x.get("temperature", 0)), 1) for x in idx60],
            "vol_yi": [round(float(x.get("volume", 0)), 1) for x in idx60],
        }
        out["redeem_alerts"] = redeem_alerts
        out["pool_dblow"] = sorted([b for b in safe if b["price"] >= 95.0 and b["rem_yrs"] >= 0.4], key=lambda x: x["dblow"])[:20]
        out["pool_lowprice"] = sorted([b for b in safe if 85.0 <= b["price"] <= 118.0 and b["rem_size"] >= 1.5], key=lambda x: x["price"])[:15]
        out["pool_no_redeem"] = sorted([b for b in safe if b["status"] == "公告不强赎"], key=lambda x: x["dblow"])[:15]
        out["pool_discount"] = sorted([b for b in safe if b["prem_pct"] <= 5.0], key=lambda x: x["prem_pct"])[:12]
        print(f"[OK] Live CB updated: {out['latest_date']}, index={out['overview']['jsl_price']}, temp={out['overview']['temperature']}°C, alerts={len(redeem_alerts)}")
        return out
    except Exception as e:
        print(f"[WARN] Live CB refresh skipped (keeping previous snapshot): {e}")
        return prev_cb


def fetch_latest_sina_reports(existing_reports: list, hist_groups: dict, name_map: dict, pulse_cache: dict) -> list:
    """Fetch newest direct single-report links from Sina Finance vReport_List and merge top fresh company/industry reports."""
    try:
        r = requests.get(
            "https://stock.finance.sina.com.cn/stock/go.php/vReport_List/kind/lastest/index.phtml",
            headers={"User-Agent": "Mozilla/5.0"}, timeout=15,
        )
        r.encoding = "gb18030"
        seen_urls = {x.get("source_url") for x in existing_reports}
        sector_hints = [
            ("液冷", "数据中心液冷 / AI算力", ["bj.920808", "sz.002837", "sz.300499"]),
            ("算力", "AI算力 / 光模块", ["sz.300308", "sz.300502", "sz.300394"]),
            ("半导体", "半导体 / 芯片国产替代", ["sz.002371", "sh.688981", "sh.603986", "sh.688008"]),
            ("电子", "半导体 / 消费电子", ["sh.688008", "sh.688825", "sh.603986", "sz.002371"]),
            ("机器人", "人形机器人 / 物理AI", ["sh.688017", "sh.601689", "sz.002050", "sh.603728"]),
            ("航天", "商业航天 / 卫星互联网", ["sh.600118", "sh.601698", "sh.600879"]),
            ("固态", "固态电池 / 动力锂电", ["sz.300750", "sz.300014", "sz.002074"]),
            ("锂电", "动力锂电 / 新能源", ["sz.300750", "sz.300014", "sz.300432"]),
            ("煤炭", "煤炭 / 高股息红利", ["sh.601088", "sh.601225"]),
            ("电力", "电力公用事业 / 红利", ["sh.600900", "sh.600406", "sh.601985"]),
            ("医药", "创新药 / 医疗健康", ["sh.600276", "sh.688235", "sh.603259"]),
            ("银行", "国有大行 / 高股息红利", ["sh.601288", "sh.601939", "sh.600036"]),
            ("非银", "保险 / 头部券商", ["sh.600030", "sh.601318", "sh.601628"]),
            ("消费", "大消费 / 白酒免税", ["sh.600519", "sz.000858", "sh.601888"]),
            ("地产", "房地产 / 上海地产链", ["sh.600048", "sh.600663", "sz.001979"]),
        ]
        fresh = []
        for tr in re.findall(r"<tr>(.*?)</tr>", r.text, re.S):
            m = re.search(r'title="([^"]+)"[^>]*href="(//stock\.finance\.sina\.com\.cn/stock/go\.php/vReport_Show/[^"]+)"', tr)
            if not m:
                continue
            title = m.group(1).strip()
            link = "https:" + m.group(2).strip()
            if link in seen_urls:
                continue
            tds = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
            if len(tds) < 5:
                continue
            rtype, pub_dt, broker = tds[2], tds[3], tds[4].replace("股份有限公司", "").replace("有限公司", "").replace("研究所有限公司", "")
            if rtype not in ("公司", "行业", "策略"):
                continue
            # Match stock code in title like (600519)
            cm = re.search(r"\((\d{6})\)", title)
            companies = []
            if cm:
                s6 = cm.group(1)
                sc = ("sh." if s6.startswith(("60", "68")) else ("sz." if s6.startswith(("00", "30")) else "bj.")) + s6
                if sc in hist_groups:
                    companies = [sc]
            sec_name, sec_codes = "A股综合策略", ["sh.600519", "sh.601318", "sz.300750"]
            for kw, sn, scs in sector_hints:
                if kw in title:
                    sec_name, sec_codes = sn, scs
                    break
            if not companies:
                companies = sec_codes[:3]
            if not any(c in hist_groups for c in companies):
                continue
            fresh.append({
                "id": f"RP_AUTO_{pub_dt.replace('-', '')}_{len(fresh)+1}",
                "pub_date": pub_dt,
                "broker": broker[:10],
                "report_type": "公司深度" if rtype == "公司" else ("行业周报" if rtype == "行业" else "市场策略"),
                "rating": "买入/看好",
                "title": title,
                "sector_name": sec_name,
                "companies": companies,
                "sector_codes": list(dict.fromkeys(companies + sec_codes)),
                "core_thesis": f"{broker}于{pub_dt}最新发布的{rtype}研究报告，聚焦「{sec_name}」方向最新催化与基本面跟踪，点击右上角可直达新浪财经研报原文。",
                "trader_note": "云端自动捕获的最新券商报告，请结合下方涉及公司与板块近5日涨幅及资金流向判断市场是否已提前定价。",
                "source_name": "新浪财经",
                "source_url": link,
            })
            if len(fresh) >= 6:
                break
        merged = fresh + existing_reports
        # Keep latest 15
        merged = merged[:15]
        print(f"[OK] Sina live research reports: +{len(fresh)} fresh merged (total {len(merged)})")
        return merged
    except Exception as e:
        print(f"[WARN] Sina live reports fetch skipped: {e}")
        return existing_reports


def optional_gemini_news_update(existing_news: list, existing_rumors: list) -> tuple:
    """Fetch latest Sina 7x24 flashes (direct detail URLs); if GEMINI_API_KEY is set, enrich via Gemini 2.5 Flash."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("[INFO] GEMINI_API_KEY not set — preserving curated news & rumors (all price/flow metrics still updated).")
        return existing_news, existing_rumors

    try:
        r = requests.get(
            "https://zhibo.sina.com.cn/api/zhibo/feed",
            params={"page": 1, "page_size": 40, "zhibo_id": 152},
            headers={"User-Agent": "Mozilla/5.0"}, timeout=12,
        )
        flashes = r.json()["result"]["data"]["feed"]["list"]
        seen_urls = {x.get("source_url") for x in existing_news} | {x.get("source_url") for x in existing_rumors}
        candidates = []
        for it in flashes:
            url = (it.get("docurl") or "").strip()
            txt = (it.get("rich_text") or "").strip()
            ctime = (it.get("create_time") or "").strip()
            if not url or url in seen_urls or len(txt) < 25:
                continue
            if not any(dom in url for dom in ALLOWED_DOMAINS):
                continue
            candidates.append({"time": ctime, "url": url, "text": txt[:260]})
        if not candidates:
            return existing_news, existing_rumors

        prompt = (
            "你是一名资深A股股票交易员。下面是从新浪财经7x24抓到的最新快讯列表（含直达原文url）。\n"
            "请精选出对A股交易最具价值的3~5条重要新闻（过滤掉无关杂讯），严格输出JSON对象："
            '{"news":[{"event_date":"YYYY-MM-DD(事件实际发生日期)","report_date":"YYYY-MM-DD","category":"宏观政策/海外宏观/AI算力/半导体/机器人/红利配置/政策题材/商业航天/大消费/监管风暴","title":"精炼标题","impact":"利好/利空/中性偏多/中性","impact_score":4,"horizon":"短线题材/中线趋势/宏观压制","sectors":["板块1","板块2"],"source_name":"新浪财经","source_url":"必须原样保留输入url","summary":"客观摘要","interpretation":"交易员视角深度解读(预期差与操作策略)","transmission":"传导路径","watchpoints":"盘面观察点"}]}\n'
            f"快讯列表：{json.dumps(candidates[:25], ensure_ascii=False)}"
        )
        resp = requests.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}",
            json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2}},
            timeout=45,
        )
        raw_txt = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(raw_txt)
        new_items = []
        valid_urls = {c["url"] for c in candidates}
        for idx, it in enumerate(parsed.get("news", [])):
            if it.get("source_url") not in valid_urls:
                continue
            it["id"] = f"N_AI_{int(time.time())}_{idx}"
            it["source_name"] = "新浪财经"
            new_items.append(it)
        if new_items:
            merged_news = (new_items + existing_news)[:18]
            merged_news.sort(key=lambda x: (x.get("event_date", ""), x.get("impact_score", 0)), reverse=True)
            print(f"[OK] Gemini AI analyzed +{len(new_items)} fresh Sina news items")
            return merged_news, existing_rumors
    except Exception as e:
        print(f"[WARN] Gemini news update skipped: {e}")
    return existing_news, existing_rumors


def main():
    t0 = time.time()
    prev_desk = json.load(open(DESK_JSON, "r", encoding="utf-8"))
    with gzip.open(os.path.join(DATA_DIR, "universe_meta.json.gz"), "rt", encoding="utf-8") as f:
        univ_rows = json.load(f)  # [code, name, board, w_hs300, w_sz50]
    name_map = {r[0]: r[1] for r in univ_rows}
    meta_map = {r[0]: r for r in univ_rows}

    hist_path = os.path.join(DATA_DIR, "tracked_150d.csv.gz")
    hist_df = pd.read_csv(hist_path, dtype={"date": str, "code": str})
    bench_path = os.path.join(DATA_DIR, "benchmarks_90d.json")
    bench_data = json.load(open(bench_path, "r", encoding="utf-8"))

    # 1. Fetch live Tencent quotes for benchmarks + all listed stocks
    bench_syms = {"sz50": "sh000016", "hs300": "sh000300", "zz500": "sh000905"}
    all_tc = list(bench_syms.values()) + [to_tc_sym(r[0]) for r in univ_rows]
    print(f"Fetching Tencent quotes for {len(all_tc)} symbols...")
    quotes = fetch_tencent_batch(all_tc)
    print(f"Fetched {len(quotes)} live quotes in {time.time()-t0:.1f}s")

    hs300_q = quotes.get("sh000300")
    if not hs300_q or not hs300_q.get("date"):
        raise RuntimeError("Failed to fetch sh000300 quote from Tencent; aborting without overwriting valid desk_data.")
    latest_date = hs300_q["date"]
    prev_latest = prev_desk["meta"]["latest_trade_date"]
    print(f"Latest market date from Tencent: {latest_date} (previous desk date: {prev_latest})")

    # 2. Update rolling 90d benchmarks
    for bkey, bsym in bench_syms.items():
        q = quotes.get(bsym)
        if not q or q["close"] <= 0:
            continue
        rows = [x for x in bench_data[bkey] if str(x["date"]) != latest_date]
        rows.append({
            "date": latest_date, "open": q["open"], "high": q["high"], "low": q["low"],
            "close": q["close"], "volume": q["volume"], "pctChg": q["pct"],
        })
        rows.sort(key=lambda x: str(x["date"]))
        bench_data[bkey] = rows[-90:]
    with open(bench_path, "w", encoding="utf-8") as f:
        json.dump(bench_data, f, ensure_ascii=False, separators=(",", ":"))

    def make_idx_card(rows, code_str, label):
        sub = rows[-60:]
        cs = [float(x["close"]) for x in sub]
        c_now = cs[-1]
        p1 = float(sub[-1]["pctChg"])
        p5 = (c_now / cs[-6] - 1.0) * 100.0 if len(cs) >= 6 else 0.0
        p20 = (c_now / cs[-21] - 1.0) * 100.0 if len(cs) >= 21 else 0.0
        ma20 = float(np.mean(cs[-20:]))
        ma60 = float(np.mean(cs[-60:]))
        return {
            "code": code_str, "name": label, "close": round(c_now, 2),
            "pct1d": round(p1, 2), "pct5d": round(p5, 2), "pct20d": round(p20, 2),
            "above_ma20": c_now >= ma20, "above_ma60": c_now >= ma60,
            "series_dates": [str(x["date"]) for x in sub],
            "series_norm": [round((x / cs[0] - 1.0) * 100.0, 2) for x in cs],
        }

    idx_cards = [
        make_idx_card(bench_data["sz50"], "000016.SH", "上证50 (大盘蓝筹)"),
        make_idx_card(bench_data["hs300"], "000300.SH", "沪深300 (核心权重)"),
        make_idx_card(bench_data["zz500"], "000905.SH", "中证500 (中盘成长)"),
    ]

    # 3. Append latest day to tracked_150d.csv.gz
    tracked_codes = set(hist_df["code"].unique().tolist())
    last_meta_by_code = hist_df.groupby("code").last()[["back_adjust_factor", "in_hs300", "w_hs300_est"]].to_dict("index")
    new_rows = []
    for cd in tracked_codes:
        q = quotes.get(to_tc_sym(cd))
        if not q or q["date"] != latest_date or q["close"] <= 0 or q["volume"] <= 0:
            continue
        lm = last_meta_by_code.get(cd, {})
        new_rows.append({
            "date": latest_date, "code": cd,
            "open": q["open"], "high": q["high"], "low": q["low"], "close": q["close"],
            "volume": q["volume"], "amount": q["amount"], "pctChg": q["pct"],
            "back_adjust_factor": float(lm.get("back_adjust_factor", 1.0)),
            "in_hs300": int(lm.get("in_hs300", 0)),
            "w_hs300_est": float(lm.get("w_hs300_est", 0.0)),
        })
    if new_rows:
        hist_df = hist_df[hist_df["date"] != latest_date]
        hist_df = pd.concat([hist_df, pd.DataFrame(new_rows)], ignore_index=True)
        hist_df = hist_df.sort_values(["code", "date"]).groupby("code", as_index=False).tail(150).reset_index(drop=True)
        hist_df.to_csv(hist_path, index=False, compression="gzip")
    hist_groups = {cd: grp.reset_index(drop=True) for cd, grp in hist_df.groupby("code")}
    pulse_cache = {}

    # 4. Full A-share market breadth, boards, top turnover, HS300 movers, limit-ups
    up = down = flat = lu = ld = big_drop = 0
    tot_amt = 0.0
    all_pcts = []
    boards_agg = {}
    active_rows = []
    today_lu_map = {}

    prev_lu_path = os.path.join(DATA_DIR, "prev_lu.json")
    prev_lu_state = json.load(open(prev_lu_path, "r", encoding="utf-8")) if os.path.exists(prev_lu_path) else {"date": "", "streaks": {}}
    prev_streaks = prev_lu_state.get("streaks", {}) if prev_lu_state.get("date") != latest_date else {}
    yday_lu_today_pcts = []

    for code, name, board, w_hs300, w_sz50 in univ_rows:
        q = quotes.get(to_tc_sym(code))
        if not q or q["date"] != latest_date or q["volume"] <= 0 or q["close"] <= 0:
            continue
        p = q["pct"]
        amt_yi = q["amount"] / 1e8
        tot_amt += q["amount"]
        all_pcts.append(p)
        if p > 0.001:
            up += 1
        elif p < -0.001:
            down += 1
        else:
            flat += 1
        lim = limit_threshold(board, name)
        is_lu = p >= lim
        if is_lu:
            lu += 1
            today_lu_map[code] = int(prev_streaks.get(code, 0)) + 1
        elif p <= -lim:
            ld += 1
        if p <= -7.0:
            big_drop += 1
        if code in prev_streaks:
            yday_lu_today_pcts.append(p)

        b = boards_agg.setdefault(board, {"cnt": 0, "up": 0, "down": 0, "amt": 0.0, "lu": 0, "ld": 0, "pcts": []})
        b["cnt"] += 1
        b["amt"] += amt_yi
        b["pcts"].append(p)
        if p > 0.001:
            b["up"] += 1
        elif p < -0.001:
            b["down"] += 1
        if is_lu:
            b["lu"] += 1
        elif p <= -lim:
            b["ld"] += 1

        # 5d return if in tracked history
        r5 = 0.0
        if code in hist_groups:
            if code not in pulse_cache:
                pulse_cache[code] = calc_stock_pulse_from_df(hist_groups[code], code, name)
            if pulse_cache[code]:
                r5 = pulse_cache[code]["pct5d"]
        active_rows.append({
            "code": code, "name": name, "board": board,
            "close": round(q["close"], 2), "pct": round(p, 2), "r5": round(r5, 2),
            "amt_yi": round(amt_yi, 2), "turn": round(q["turn"], 2),
            "in_hs300": w_hs300 > 0, "w_hs300": w_hs300, "w_sz50": w_sz50,
        })

    if latest_date != prev_lu_state.get("date"):
        with open(prev_lu_path, "w", encoding="utf-8") as f:
            json.dump({"date": latest_date, "streaks": today_lu_map}, f, ensure_ascii=False)

    # Update breadth_25d
    breadth_25d = [x for x in prev_desk.get("breadth_25d", []) if x["date"] != latest_date]
    tot_tr = up + down + flat
    today_b = {
        "date": latest_date,
        "amt_yi": round(tot_amt / 1e8, 1),
        "up": up, "down": down, "flat": flat,
        "up_ratio": round(up / max(1, tot_tr) * 100.0, 1),
        "median_pct": round(float(np.median(all_pcts)), 2) if all_pcts else 0.0,
        "lu": lu, "ld": ld, "big_drop": big_drop,
    }
    breadth_25d.append(today_b)
    breadth_25d.sort(key=lambda x: x["date"])
    breadth_25d = breadth_25d[-25:]

    prev_b = breadth_25d[-2] if len(breadth_25d) >= 2 else today_b
    amt20_avg = float(np.mean([x["amt_yi"] for x in breadth_25d[-20:]]))
    amt_delta = round(today_b["amt_yi"] - prev_b["amt_yi"], 1)
    yday_lu_prem = round(float(np.mean(yday_lu_today_pcts)), 2) if yday_lu_today_pcts else prev_desk["thermometer"].get("yday_lu_prem", 0.0)
    yday_lu_wr = round(float(np.mean([x > 0 for x in yday_lu_today_pcts]) * 100.0), 1) if yday_lu_today_pcts else prev_desk["thermometer"].get("yday_lu_wr", 0.0)

    s_up = min(100.0, max(0.0, today_b["up_ratio"]))
    s_lu = lu / max(1, lu + ld) * 100.0
    s_vol = min(100.0, max(0.0, (today_b["amt_yi"] / max(1.0, amt20_avg) - 0.6) / 0.8 * 100.0))
    s_prem = min(100.0, max(0.0, (yday_lu_prem + 4.0) / 8.0 * 100.0))
    temp_score = int(round(0.35 * s_up + 0.25 * s_lu + 0.20 * s_vol + 0.20 * s_prem))
    temp_label = "偏热 · 积极做多" if temp_score >= 70 else ("温和偏暖 · 结构轮动" if temp_score >= 52 else ("中性偏冷 · 缩量箱体防御" if temp_score >= 38 else "冰点承压 · 控制仓位等拐点"))

    ladder = []
    for cd, stk_n in today_lu_map.items():
        if stk_n >= 2:
            q = quotes.get(to_tc_sym(cd))
            if q:
                ladder.append({
                    "code": cd, "name": name_map.get(cd, cd), "board": meta_map[cd][2],
                    "streak": stk_n, "close": round(q["close"], 2), "pct": round(q["pct"], 2),
                    "amt_yi": round(q["amount"] / 1e8, 2), "turn": round(q["turn"], 2),
                })
    ladder.sort(key=lambda x: (-x["streak"], -x["amt_yi"]))

    board_names = {"SH_MAIN": "沪市主板", "SZ_MAIN": "深市主板", "CHINEXT": "创业板", "STAR": "科创板", "BSE": "北交所"}
    board_list = []
    for bk in ("SH_MAIN", "SZ_MAIN", "CHINEXT", "STAR", "BSE"):
        bv = boards_agg.get(bk)
        if bv:
            board_list.append({
                "key": bk, "name": board_names[bk], "cnt": bv["cnt"], "up": bv["up"], "down": bv["down"],
                "up_ratio": round(bv["up"] / max(1, bv["cnt"]) * 100.0, 1),
                "median_pct": round(float(np.median(bv["pcts"])), 2),
                "amt_yi": round(bv["amt"], 1), "lu": bv["lu"], "ld": bv["ld"],
            })

    # 5. Live Quant Radars (Low-Vol HS300 today & 5d + J-Dip HS300)
    last5_dates = set([str(x["date"]) for x in bench_data["hs300"][-5:]])
    lv_hs300_today, lv_hs300_5d, jdip_today = [], [], []
    for cd, grp in hist_groups.items():
        if len(grp) < 125:
            continue
        meta_r = meta_map.get(cd)
        if not meta_r or meta_r[2] == "BSE" or "ST" in meta_r[1].upper():
            continue
        w300 = float(meta_r[3])
        if w300 <= 0:
            continue
        dates = grp["date"].astype(str).to_numpy()
        raw_c = grp["close"].to_numpy(dtype=np.float64)
        bf = grp["back_adjust_factor"].fillna(1.0).to_numpy(dtype=np.float64)
        c = raw_c * bf
        h = grp["high"].to_numpy(dtype=np.float64) * bf
        l = grp["low"].to_numpy(dtype=np.float64) * bf
        amt = grp["amount"].fillna(0.0).to_numpy(dtype=np.float64)
        pct = grp["pctChg"].fillna(0.0).to_numpy(dtype=np.float64)
        n = len(grp)
        s_c = pd.Series(c)
        ma20 = s_c.rolling(20).mean().to_numpy()
        ma60 = s_c.rolling(60).mean().to_numpy()
        ma120 = s_c.rolling(120).mean().to_numpy()
        prev_c = np.concatenate([[c[0]], c[:-1]])
        tr1 = np.maximum(np.maximum(h - l, np.abs(prev_c - h)), np.abs(prev_c - l))
        amp = pd.Series(tr1).rolling(20).mean().to_numpy() / np.where(c > 0, c, 1.0)
        r20 = np.full(n, np.nan)
        r20[20:] = c[20:] / c[:-20] - 1.0
        amt20 = pd.Series(amt).rolling(20).mean().to_numpy()

        for i in range(max(120, n - 6), n):
            dt = dates[i]
            if dt not in last5_dates:
                continue
            if ma20[i] > ma60[i] > ma120[i] and amp[i] < 0.02 and 0.0 < r20[i] < 0.08 and raw_c[i] > 3.0 and amt20[i] > 50_000_000.0:
                row = {
                    "date": dt, "code": cd, "name": meta_r[1], "board": meta_r[2],
                    "close": round(float(raw_c[i]), 2), "pct": round(float(pct[i]), 2),
                    "amp": round(float(amp[i] * 100.0), 2), "r20": round(float(r20[i] * 100.0), 2),
                    "amt20_yi": round(float(amt20[i] / 1e8), 2), "in_hs300": True, "w_hs300": w300,
                }
                lv_hs300_5d.append(row)
                if dt == latest_date:
                    lv_hs300_today.append(row)

        # J-Dip on latest_date
        if dates[-1] == latest_date and amt20[-1] > 100_000_000.0 and raw_c[-1] > 3.0:
            low9 = pd.Series(l).rolling(9).min().to_numpy()
            high9 = pd.Series(h).rolling(9).max().to_numpy()
            rsv = np.divide(c - low9, high9 - low9, out=np.full(n, 50.0), where=(high9 - low9) > 1e-9) * 100.0
            kv, dv = 50.0, 50.0
            j_arr = np.full(n, 50.0)
            for ik in range(8, n):
                kv = (2.0 / 3.0) * kv + (1.0 / 3.0) * rsv[ik]
                dv = (2.0 / 3.0) * dv + (1.0 / 3.0) * kv
                j_arr[ik] = 3.0 * kv - 2.0 * dv
            if j_arr[-1] < 0.0:
                jdip_today.append({
                    "date": latest_date, "code": cd, "name": meta_r[1], "board": meta_r[2],
                    "close": round(float(raw_c[-1]), 2), "pct": round(float(pct[-1]), 2),
                    "j_val": round(float(j_arr[-1]), 2), "j_prev": round(float(j_arr[-2]), 2),
                    "r20": round(float(r20[-1] * 100.0), 2), "amt20_yi": round(float(amt20[-1] / 1e8), 2), "w_hs300": w300,
                })

    lv_hs300_today.sort(key=lambda x: -x["amt20_yi"])
    lv_hs300_5d.sort(key=lambda x: (x["date"], x["amt20_yi"]), reverse=True)
    jdip_today.sort(key=lambda x: (x["j_val"], -x["amt20_yi"]))

    # 6. Refresh Convertible Bonds, Research Reports, News/Rumors, and Shanghai Property stock pulses
    cb_updated = fetch_live_cb(prev_desk.get("convertible_bonds", {}), hist_groups, name_map, pulse_cache, latest_date)
    reports_merged = fetch_latest_sina_reports(prev_desk.get("research_reports", []), hist_groups, name_map, pulse_cache)
    for rp in reports_merged:
        rp["company_pulses"] = [
            pulse_cache[cd] for cd in rp.get("companies", [])
            if (cd in pulse_cache or (pulse_cache.setdefault(cd, calc_stock_pulse_from_df(hist_groups.get(cd), cd, name_map.get(cd, cd))) is not None))
            and pulse_cache[cd] is not None
        ]
        rp["sector_pulse"] = calc_sector_pulse_map(rp.get("sector_codes", []), hist_groups, name_map, pulse_cache)

    news_updated, rumors_updated = optional_gemini_news_update(prev_desk.get("news", []), prev_desk.get("rumors", []))
    for rm in rumors_updated:
        rm["sector_pulse"] = calc_sector_pulse_map(rm.get("sector_codes", []), hist_groups, name_map, pulse_cache)

    sh_prop = dict(prev_desk.get("sh_property", {}))
    if sh_prop.get("related_stocks"):
        codes = [x["code"] for x in sh_prop["related_stocks"]]
        role_map = {x["code"]: x["role"] for x in sh_prop["related_stocks"]}
        sec_p = calc_sector_pulse_map(codes, hist_groups, name_map, pulse_cache)
        sh_prop["sector_pulse"] = sec_p
        sh_prop["stock_pulses"] = [dict(st, role=role_map.get(st["code"], "")) for st in sec_p["stocks"]]

    # Assemble updated desk_data
    hs300_only = [x for x in active_rows if x["in_hs300"]]
    next_td = (pd.Timestamp(latest_date) + pd.tseries.offsets.BDay(1)).strftime("%Y-%m-%d")
    desk_data = dict(prev_desk)
    desk_data["meta"] = {
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "latest_trade_date": latest_date,
        "prev_trade_date": prev_b["date"],
        "next_trade_date": next_td,
        "stock_universe_count": len(univ_rows),
        "allowed_sources": sorted(ALLOWED_SOURCES),
    }
    desk_data["indices"] = idx_cards
    desk_data["style_spread"] = {
        "d1": round(idx_cards[0]["pct1d"] - idx_cards[2]["pct1d"], 2),
        "d5": round(idx_cards[0]["pct5d"] - idx_cards[2]["pct5d"], 2),
        "d20": round(idx_cards[0]["pct20d"] - idx_cards[2]["pct20d"], 2),
    }
    desk_data["thermometer"] = {
        "score": temp_score, "label": temp_label,
        "amt_yi": today_b["amt_yi"], "amt_delta": amt_delta, "amt20_avg": round(amt20_avg, 1),
        "up": up, "down": down, "flat": flat, "up_ratio": today_b["up_ratio"], "median_pct": today_b["median_pct"],
        "lu": lu, "ld": ld, "big_drop": big_drop,
        "yday_lu_cnt": len(yday_lu_today_pcts) if yday_lu_today_pcts else prev_desk["thermometer"].get("yday_lu_cnt", 0),
        "yday_lu_prem": yday_lu_prem, "yday_lu_wr": yday_lu_wr,
        "max_streak": ladder[0]["streak"] if ladder else 1,
        "max_streak_name": f"{ladder[0]['name']}({ladder[0]['streak']}板)" if ladder else "首板主导",
    }
    desk_data["breadth_25d"] = breadth_25d
    desk_data["boards"] = board_list
    desk_data["top_turnover"] = sorted(active_rows, key=lambda x: -x["amt_yi"])[:15]
    desk_data["hs300_gainers"] = sorted(hs300_only, key=lambda x: -x["pct"])[:8]
    desk_data["hs300_losers"] = sorted(hs300_only, key=lambda x: x["pct"])[:8]
    desk_data["hs300_heavy"] = sorted(hs300_only, key=lambda x: -x["w_hs300"])[:10]
    desk_data["ladder"] = ladder[:15]
    desk_data["radars"] = {
        "lowvol_hs300_today": lv_hs300_today,
        "lowvol_hs300_5d": lv_hs300_5d[:30],
        "lowvol_all_today_cnt": len(lv_hs300_today),
        "lowvol_all_today_top": lv_hs300_today[:15],
        "jdip_hs300_today": jdip_today[:15],
    }
    desk_data["news"] = news_updated
    desk_data["rumors"] = rumors_updated
    desk_data["research_reports"] = reports_merged
    desk_data["convertible_bonds"] = cb_updated
    desk_data["sh_property"] = sh_prop

    with open(DESK_JSON, "w", encoding="utf-8") as f:
        json.dump(desk_data, f, ensure_ascii=False, indent=2, allow_nan=False)
    with open(DESK_JS, "w", encoding="utf-8") as f:
        f.write("window.DESK_DATA = ")
        json.dump(desk_data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        f.write(";\n")

    print(f"Cloud daily update complete in {time.time()-t0:.1f}s -> {latest_date} | amt={today_b['amt_yi']}亿 | UP={up}/DOWN={down} | LowVol300={len(lv_hs300_today)} | J-Dip300={len(jdip_today)}")


if __name__ == "__main__":
    main()
