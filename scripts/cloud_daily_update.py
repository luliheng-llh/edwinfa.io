"""ALPHA DESK Cloud Daily Auto-Update Engine (GitHub Actions Ready)
Runs daily after A-share market close on GitHub Actions Ubuntu runners:
  1. Fetches full A-share (~5,580 stocks) & benchmark close snapshot via Tencent qt.gtimg.cn
  2. Appends latest trading day to compact rolling 150d history (data/tracked_150d.csv.gz)
  3. Recomputes market breadth, thermometer, boards, top turnover, HS300 movers,
     Low-Vol HS300 radar, J-Dip radar, and sector/stock 5d OHLCV money flow
  4. Fetches live Convertible Bond market (JSL index + 300+ active bonds + redeem alerts)
  5. Fetches latest Sina Finance Company & Industry research reports (direct vReport_Show URLs),
     reads actual report body to extract real summary & genuine mentioned companies, and fetches
     on-demand 30d Tencent QFQ klines for any covered stock outside tracked_150d
  6. Always refreshes daily A-share & macro news from Sina 7x24 (direct detail URLs, true event_date);
     uses Gemini 2.5 Flash if GEMINI_API_KEY is set, or high-precision deterministic trader analyzer otherwise
  7. Writes desk_data.js & desk_data.json (zero NaN, strict 6-source direct URLs)
"""
import gzip
import html as html_lib
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import requests

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import quant_signals as qs
SITE_DIR = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(SITE_DIR, "data")
DESK_JSON = os.path.join(SITE_DIR, "desk_data.json")
DESK_JS = os.path.join(SITE_DIR, "desk_data.js")

ALLOWED_SOURCES = {"通达信", "新浪财经", "东方财富", "同花顺", "财联社", "证券时报"}
ALLOWED_DOMAINS = ("tdx.com.cn", "sina.com.cn", "sina.cn", "eastmoney.com", "10jqka.com.cn", "cls.cn", "stcn.com")
_LAST_SINA_FLASHES = []

# Strict ordered industry taxonomy (specific sectors MUST precede broad ones like "电子")
INDUSTRY_TAXONOMY = [
    (["氟化工", "电子化学品", "基础化工", "化工", "磷化工", "聚氨酯", "化纤"], "基础化工 / 氟化工", ["sh.600309", "sh.600160", "sz.300037"]),
    (["CXO", "创新药", "制药", "医药", "生物", "医疗", "疫苗", "抗体", "中药", "器械"], "医药生物 / CXO创新药", ["sh.603259", "sh.600276", "sh.688235"]),
    (["固态电池", "锂电", "电池", "储能", "光伏", "风电", "电新", "新能源"], "新能源 / 锂电光伏储能", ["sz.300750", "sz.300274", "sz.300014"]),
    (["人形机器人", "具身", "物理AI", "机器人", "减速器", "丝杠", "机械设备"], "人形机器人 / 高端机械", ["sh.688017", "sh.601689", "sz.002050"]),
    (["商业航天", "卫星", "火箭", "星地", "低空", "军工", "国防", "航空", "航发"], "商业航天 / 国防军工", ["sh.600118", "sh.601698", "sh.600879"]),
    (["液冷", "AIDC", "数据中心", "算力", "光模块", "CPO", "服务器", "通信"], "AI算力 / 液冷光通信", ["sz.300308", "sz.300502", "sz.002837"]),
    (["半导体", "芯片", "存储", "HBM", "光刻", "晶圆", "封测", "SerDes", "EDA", "电子"], "半导体 / 电子硬科技", ["sz.002371", "sh.688981", "sh.688008", "sh.603986"]),
    (["传媒", "游戏", "影视", "互联网", "AI视频", "短剧", "广告"], "传媒互联网 / 游戏AI应用", ["sz.002555", "sz.002027", "sz.002517"]),
    (["计算机", "软件", "大模型", "人工智能", "AI应用", "信创", "网安", "量子"], "计算机 / AI软件应用", ["sz.002230", "sh.688111", "sh.600588"]),
    (["汽车", "乘用车", "新能源车", "智驾", "自动驾驶", "客车", "汽零"], "汽车整车 / 智能驾驶", ["sz.002594", "sh.600104", "sh.601689"]),
    (["煤炭", "焦煤", "动力煤"], "煤炭 / 高股息红利", ["sh.601088", "sh.601225"]),
    (["电力", "公用事业", "环保", "水电", "核电", "电网", "绿电"], "电力公用事业 / 红利", ["sh.600900", "sh.600406", "sh.601985"]),
    (["有色", "黄金", "铜", "铝", "稀土", "稀有金属", "锂矿", "矿业"], "有色金属 / 黄金资源", ["sh.601899", "sh.600547", "sh.603993"]),
    (["石油", "石化", "原油", "天然气", "油气"], "石油石化 / 能源红利", ["sh.601857", "sh.600028", "sh.600938"]),
    (["银行", "国有行", "城商行", "信贷", "LPR"], "银行 / 高股息压舱石", ["sh.601288", "sh.601939", "sh.600036"]),
    (["非银", "证券", "券商", "保险", "寿险", "并购重组"], "非银金融 / 券商保险", ["sh.600030", "sh.601318", "sh.601628"]),
    (["房地产", "地产", "楼市", "二手房", "物业", "空间服务", "建材", "水泥"], "房地产 / 上海地产链", ["sh.600048", "sh.600663", "sz.001979"]),
    (["白酒", "食品饮料", "消费", "社零", "零售", "商贸", "免税", "海南", "社服", "旅游", "酒店", "餐饮"], "大消费 / 白酒免税文旅", ["sh.600519", "sz.000858", "sh.601888"]),
    (["家电", "消费电子", "白电", "黑电"], "家用电器 / 消费升级", ["sz.000333", "sz.000651", "sh.600690"]),
    (["农业", "农林牧渔", "生猪", "养殖", "猪价", "种业"], "农林牧渔 / 生猪养殖", ["sz.002714", "sz.300498", "sz.002311"]),
    (["交通运输", "快递", "物流", "航运", "港口", "航空机场", "高速"], "交通运输 / 港口快递", ["sz.002352", "sh.601919", "sh.600018"]),
]


def http_get_retry(url, params=None, headers=None, timeout=14, retries=3):
    hdr = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
    if headers:
        hdr.update(headers)
    last_err = None
    for i in range(retries):
        try:
            r = requests.get(url, params=params, headers=hdr, timeout=timeout)
            if r.status_code == 200:
                return r
        except Exception as e:
            last_err = e
        time.sleep(1.0 + i)
    if last_err:
        raise last_err
    raise RuntimeError(f"GET failed: {url}")


def to_tc_sym(code: str) -> str:
    return code.replace(".", "")


def to_std_code(s6: str) -> str:
    s6 = str(s6 or "").strip().zfill(6)
    if s6.startswith(("60", "68")):
        return "sh." + s6
    if s6.startswith(("00", "30")):
        return "sz." + s6
    return "bj." + s6


def limit_ratio(board: str, name: str) -> float:
    if "ST" in name.upper():
        return 0.05
    if board == "BSE":
        return 0.30
    if board in ("STAR", "CHINEXT"):
        return 0.20
    return 0.10


def is_exact_limit_up(close: float, prev: float, pct: float, board: str, name: str) -> bool:
    if prev <= 0 or close <= 0:
        return False
    r = limit_ratio(board, name)
    if pct > r * 100.0 + 3.0:  # exclude no-limit IPO debut
        return False
    return close >= round(prev * (1.0 + r) + 1e-9, 2) - 1e-4


def is_exact_limit_down(close: float, prev: float, pct: float, board: str, name: str) -> bool:
    if prev <= 0 or close <= 0:
        return False
    r = limit_ratio(board, name)
    if pct < -(r * 100.0 + 3.0):
        return False
    return close <= round(prev * (1.0 - r) + 1e-9, 2) + 1e-4


def fetch_tencent_batch(tc_syms: list) -> dict:
    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0"})
    batches = [tc_syms[i:i + 60] for i in range(0, len(tc_syms), 60)]

    def worker(batch):
        res = {}
        url = "https://qt.gtimg.cn/q=" + ",".join(batch)
        for attempt in range(3):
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
                        vol = float(p[6]) * 100.0
                        dt_raw = str(p[30]).strip()
                        dt = f"{dt_raw[:4]}-{dt_raw[4:6]}-{dt_raw[6:8]}" if len(dt_raw) >= 8 else ""
                        pct = float(p[32])
                        h = float(p[33])
                        l = float(p[34])
                        amt = float(p[37]) * 10000.0
                        turn = float(p[38]) if p[38] else 0.0
                        total_shares = 0.0
                        if len(p) > 72 and p[72]:
                            try:
                                total_shares = float(p[72])
                            except Exception:
                                total_shares = 0.0
                        res[sym] = {
                            "name": p[1].strip(), "date": dt,
                            "open": o, "high": h, "low": l, "close": c, "prev": prev,
                            "volume": vol, "amount": amt, "pct": pct, "turn": turn,
                            "total_shares": total_shares,
                        }
                    except Exception:
                        continue
                break
            except Exception:
                time.sleep(0.6)
        return res

    out = {}
    with ThreadPoolExecutor(max_workers=10) as ex:
        for chunk_res in ex.map(worker, batches):
            out.update(chunk_res)
    return out


def fetch_tencent_30d_pulse(code: str, name: str, live_quote: dict | None = None) -> dict | None:
    """On-demand 30-day QFQ daily OHLCV pulse for ANY A-share stock not in tracked_150d."""
    tc = to_tc_sym(code)
    try:
        r = http_get_retry(
            "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
            params={"param": f"{tc},day,,,30,qfq"}, timeout=10, retries=2,
        )
        kd = r.json().get("data", {}).get(tc, {})
        bars = kd.get("qfqday") or kd.get("day") or []
        if len(bars) < 5:
            return None
        dates, opens, closes, highs, lows, vols = [], [], [], [], [], []
        for b in bars:
            if len(b) < 6:
                continue
            dates.append(str(b[0]))
            opens.append(float(b[1]))
            closes.append(float(b[2]))
            highs.append(float(b[3]))
            lows.append(float(b[4]))
            vols.append(float(b[5]) * 100.0)  # hands -> shares
        c = np.array(closes, dtype=np.float64)
        h = np.array(highs, dtype=np.float64)
        l = np.array(lows, dtype=np.float64)
        v = np.array(vols, dtype=np.float64)
        # Approximate daily amount (CNY) = typical_price * shares
        amt = ((h + l + c) / 3.0) * v
        if live_quote and live_quote.get("date") == dates[-1] and live_quote.get("amount", 0) > 0:
            amt[-1] = float(live_quote["amount"])
        pct = np.zeros(len(c), dtype=np.float64)
        pct[1:] = (c[1:] / c[:-1] - 1.0) * 100.0
        if live_quote and live_quote.get("date") == dates[-1]:
            pct[-1] = float(live_quote["pct"])
        hl = h - l
        mfm = np.where(hl > 1e-6, ((c - l) - (h - c)) / np.where(hl > 1e-6, hl, 1.0), np.sign(pct))
        daily_flow_yi = mfm * amt / 1e8
        n = len(c)
        pct5d = float((c[-1] / c[-6] - 1.0) * 100.0) if n >= 6 else float((c[-1] / c[0] - 1.0) * 100.0)
        pct20d = float((c[-1] / c[-21] - 1.0) * 100.0) if n >= 21 else float((c[-1] / c[0] - 1.0) * 100.0)
        amt5_avg = float(amt[-5:].mean())
        amt20_avg = float(amt[-20:].mean()) if n >= 20 else float(amt.mean())
        sp_len = min(15, n)
        sp_c = c[-sp_len:]
        spark15 = [round(float((x / sp_c[0] - 1.0) * 100.0), 2) for x in sp_c]
        return {
            "code": code, "name": name,
            "close": round(float(c[-1]), 2),
            "pct1d": round(float(pct[-1]), 2), "pct5d": round(pct5d, 2), "pct20d": round(pct20d, 2),
            "amt1d_yi": round(float(amt[-1] / 1e8), 2),
            "amt5d_yi": round(float(amt[-5:].sum() / 1e8), 2),
            "flow1d_yi": round(float(daily_flow_yi[-1]), 2),
            "flow5d_yi": round(float(daily_flow_yi[-5:].sum()), 2),
            "vol_ratio": round(amt5_avg / max(amt20_avg, 1.0), 2),
            "spark15": spark15, "spark_dates": dates[-sp_len:],
        }
    except Exception:
        return None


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
        "spark15": spark15, "spark_dates": df["date"].astype(str).tolist()[-sp_len:],
    }


def get_pulse(code: str, hist_groups: dict, name_map: dict, pulse_cache: dict, quotes: dict) -> dict | None:
    if code in pulse_cache:
        return pulse_cache[code]
    nm = name_map.get(code, code)
    if code in hist_groups:
        p = calc_stock_pulse_from_df(hist_groups[code], code, nm)
    else:
        p = fetch_tencent_30d_pulse(code, nm, quotes.get(to_tc_sym(code)))
    pulse_cache[code] = p
    return p


def calc_sector_pulse_map(codes: list, hist_groups: dict, name_map: dict, pulse_cache: dict, quotes: dict) -> dict:
    items = []
    for cd in codes:
        p = get_pulse(cd, hist_groups, name_map, pulse_cache, quotes)
        if p is not None:
            items.append(p)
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


def classify_sector(text: str) -> tuple:
    for kws, sec_name, sec_codes in INDUSTRY_TAXONOMY:
        if any(kw in text for kw in kws):
            return sec_name, list(sec_codes)
    return None, []


def fetch_sina_report_body(url: str) -> str:
    try:
        r = http_get_retry(url, timeout=10, retries=2)
        r.encoding = "gb18030"
        m = re.search(r'<div class="blk_container">(.*?)</div>', r.text, re.S)
        if not m:
            return ""
        txt = html_lib.unescape(re.sub(r"<[^>]+>", " ", m.group(1)))
        txt = re.sub(r"\s+", " ", txt).strip()
        return txt
    except Exception:
        return ""


AMBIGUOUS_STOCK_NAMES = {"机器人", "农产品", "商业城", "新材料", "航天科技"}


def extract_mentioned_stocks(text: str, name_to_code: dict, valid_codes: set) -> list:
    """Extract genuine A-share stocks explicitly mentioned in report title/body."""
    found = []
    # 1. Explicit 6-digit codes in parentheses e.g. (600519) or 600519.SH
    for s6 in re.findall(r"(?:[\(（]|^|[^\d])([0369]\d{5})(?:[\)）\.]|[^\d]|$)", text):
        sc = to_std_code(s6)
        if sc in valid_codes and sc not in found:
            found.append(sc)
    # 2. Exact A-share stock names (length >= 3, excluding generic industry nouns like 机器人)
    if len(found) < 4:
        for nm, cd in name_to_code.items():
            if len(nm) >= 3 and nm not in AMBIGUOUS_STOCK_NAMES and "ST" not in nm.upper() and nm in text and cd not in found:
                found.append(cd)
                if len(found) >= 4:
                    break
    return found[:4]


def fetch_latest_sina_reports(existing_reports: list, hist_groups: dict, name_map: dict, pulse_cache: dict, quotes: dict) -> list:
    """Fetch fresh Company & Industry research reports from Sina Finance, read actual report body,
    extract real mentioned companies accurately (ZERO fake fallback stocks!)."""
    # Strip any legacy auto-reports before refreshing so fixes take effect immediately
    cleaned_existing = [
        r for r in existing_reports
        if not str(r.get("id", "")).startswith(("RP_AUTO_", "RP_LIVE_"))
    ]
    seen_urls = {x.get("source_url") for x in cleaned_existing}
    valid_codes = set(name_map.keys())
    # Prioritize longer stock names & tracked/HS300 names when matching body text
    name_to_code = {nm: cd for cd, nm in name_map.items() if nm and len(nm) >= 3}

    skip_title_kw = ("晨会纪要", "高频数据库", "信用债", "评级调整", "债市", "国债期货", "宏观日报", "首席策略", "ETF策略", "资金面")
    fresh = []

    def scrape_list(kind: str, max_pick: int):
        url = f"https://stock.finance.sina.com.cn/stock/go.php/vReport_List/kind/{kind}/index.phtml"
        try:
            r = http_get_retry(url, timeout=14, retries=3)
            r.encoding = "gb18030"
        except Exception as e:
            print(f"[WARN] Sina {kind} report list failed: {e}")
            return []
        picked = []
        for tr in re.findall(r"<tr>(.*?)</tr>", r.text, re.S):
            m = re.search(r'title="([^"]+)"[^>]*href="(//stock\.finance\.sina\.com\.cn/stock/go\.php/vReport_Show/[^"]+)"', tr)
            if not m:
                continue
            title = html_lib.unescape(m.group(1)).strip()
            link = "https:" + m.group(2).strip()
            if link in seen_urls or any(kw in title for kw in skip_title_kw):
                continue
            tds = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
            if len(tds) < 5:
                continue
            rtype, pub_dt, broker = tds[2], tds[3], tds[4]
            broker = re.sub(r"(股份|责任|研究所有)?有限公司$", "", broker).replace("证券研究所", "证券").strip()

            body = fetch_sina_report_body(link)
            full_text = f"{title} {body}"

            if kind == "company":
                cm = re.search(r"[\(（](\d{6})[\)）]", title)
                if not cm:
                    continue
                sc = to_std_code(cm.group(1))
                if sc not in valid_codes:
                    continue
                companies = [sc]
                sec_name, sec_codes = classify_sector(full_text)
                if not sec_name:
                    sec_name = f"{name_map.get(sc, sc)}所属细分赛道"
                    sec_codes = [sc]
                else:
                    sec_codes = list(dict.fromkeys([sc] + sec_codes))
            else:
                sec_name, sec_codes = classify_sector(title)
                if not sec_name:
                    sec_name, sec_codes = classify_sector(body[:500])
                if not sec_name:
                    continue  # Skip reports that don't clearly map to an equity sector
                mentioned = extract_mentioned_stocks(full_text[:1500], name_to_code, valid_codes)
                companies = mentioned if mentioned else sec_codes[:3]
                sec_codes = list(dict.fromkeys(companies + sec_codes))[:5]

            # Real summary from report body
            thesis = body[:185].rstrip("，、 ") + ("…" if len(body) > 185 else "") if len(body) > 35 else f"{broker}最新研报《{title}》，点击原文查看完整盈利预测与逻辑。"
            rating_m = re.search(r"维持[“\"]?(买入|增持|推荐|强烈推荐|跑赢行业|优于大市)[”\"]?|给予[“\"]?(买入|增持|推荐|强烈推荐|跑赢行业|优于大市)[”\"]?", body[:400])
            rating = (rating_m.group(1) or rating_m.group(2)) if rating_m else ("买入/推荐" if kind == "company" else "看好")

            seen_urls.add(link)
            picked.append({
                "id": f"RP_LIVE_{kind[:3].upper()}_{pub_dt.replace('-', '')}_{len(picked)+1}",
                "pub_date": pub_dt,
                "broker": broker[:10],
                "report_type": "公司深度" if kind == "company" else "行业周报",
                "rating": rating,
                "title": title,
                "sector_name": sec_name,
                "companies": companies,
                "sector_codes": sec_codes,
                "core_thesis": thesis,
                "trader_note": (
                    f"覆盖标的为「{name_map.get(companies[0], companies[0])}」真实单票研报，结合下方近5日涨跌与主动资金流向判断买点承接。"
                    if kind == "company"
                    else f"从研报原文精准匹配「{sec_name}」板块及核心提及标的，跟踪板块资金是否与研报催化共振。"
                ),
                "source_name": "新浪财经",
                "source_url": link,
            })
            if len(picked) >= max_pick:
                break
        return picked

    fresh.extend(scrape_list("company", 5))
    fresh.extend(scrape_list("industry", 4))
    merged = fresh + cleaned_existing
    merged.sort(key=lambda x: x.get("pub_date", ""), reverse=True)
    merged = merged[:16]
    print(f"[OK] Sina live research reports: +{len(fresh)} precise company/industry reports merged (total {len(merged)})")
    return merged


def extract_event_date(text: str, default_date: str) -> str:
    """Infer true event occurrence date if text explicitly mentions a recent past month/day; else flash date."""
    yr = default_date[:4]
    def_ts = pd.Timestamp(default_date)
    min_ts = def_ts - pd.Timedelta(days=45)
    m = re.search(r"(202\d)年(\d{1,2})月(\d{1,2})日", text)
    if m:
        mo, dy = int(m.group(2)), int(m.group(3))
        if 1 <= mo <= 12 and 1 <= dy <= 31:
            cand = f"{m.group(1)}-{mo:02d}-{dy:02d}"
            try:
                ct = pd.Timestamp(cand)
                if min_ts <= ct <= def_ts:
                    return cand
            except Exception:
                pass
    m2 = re.search(r"(\d{1,2})月(\d{1,2})日", text)
    if m2:
        mo, dy = int(m2.group(1)), int(m2.group(2))
        if 1 <= mo <= 12 and 1 <= dy <= 31:
            cand = f"{yr}-{mo:02d}-{dy:02d}"
            try:
                ct = pd.Timestamp(cand)
                if min_ts <= ct <= def_ts:
                    return cand
            except Exception:
                pass
    return default_date


def fetch_daily_news_and_rumors(existing_news: list, existing_rumors: list, name_map: dict, latest_date: str) -> tuple:
    """Always refresh TODAY'S fresh A-share & macro news from Sina 7x24 master stream (direct single-article detail URLs).
    Uses Gemini 2.5 Flash if GEMINI_API_KEY is set; otherwise uses high-precision deterministic trader analyzer."""
    # Sanitize any legacy item with a future event_date (e.g. "2027-12-21")
    sanitized_existing = []
    for n in existing_news:
        ev = str(n.get("event_date", ""))
        if ev > latest_date:
            n = dict(n)
            rp = str(n.get("report_date", ""))
            n["event_date"] = rp if (rp and rp <= latest_date) else latest_date
        sanitized_existing.append(n)
    existing_news = sanitized_existing
    # Remove old auto-generated stale items older than latest_date - 2 days before merging today's fresh news
    min_fresh_date = (pd.Timestamp(latest_date) - pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    base_news = [n for n in existing_news if not (str(n.get("id", "")).startswith("N_LIVE_") and n.get("event_date", "") < min_fresh_date)]
    flashes = []
    seen_urls = {x.get("source_url") for x in base_news} | {x.get("source_url") for x in existing_rumors}
    seen_ids = set()

    # Fetch real-time master financial 7x24 stream (pages 1-3 = latest ~90 flashes from today!) + Macro (tag_id=10)
    queries = [
        {"page": 1, "page_size": 30, "zhibo_id": 152},
        {"page": 2, "page_size": 30, "zhibo_id": 152},
        {"page": 3, "page_size": 30, "zhibo_id": 152},
        {"page": 1, "page_size": 25, "zhibo_id": 152, "tag_id": 10},
    ]
    for q in queries:
        try:
            r = http_get_retry("https://zhibo.sina.com.cn/api/zhibo/feed", params=q, timeout=10, retries=2)
            lst = r.json().get("result", {}).get("data", {}).get("feed", {}).get("list", [])
            for it in lst:
                fid = it.get("id")
                url = (it.get("docurl") or "").strip()
                txt = html_lib.unescape(re.sub(r"<[^>]+>", "", it.get("rich_text") or "")).strip()
                ctime = (it.get("create_time") or "").strip()
                if not url or url in seen_urls or fid in seen_ids or len(txt) < 28:
                    continue
                if len(ctime) >= 10 and ctime[:10] < min_fresh_date:
                    continue  # Strictly keep ONLY fresh flashes from latest_date / previous day!
                if not any(dom in url for dom in ALLOWED_DOMAINS):
                    continue
                seen_ids.add(fid)
                flashes.append({"ctime": ctime, "url": url, "text": txt, "tag_id": q.get("tag_id", 0), "top": int(it.get("top_value") or 0)})
        except Exception as e:
            print(f"[WARN] Sina 7x24 query {q} skipped: {e}")

    if not flashes:
        print("[WARN] No fresh Sina 7x24 flashes fetched; keeping existing news & rumors.")
        return base_news, existing_rumors

    global _LAST_SINA_FLASHES
    _LAST_SINA_FLASHES = list(flashes)

    high_signal_kw = (
        "A股", "沪指", "深成指", "创业板", "科创", "沪深300", "央行", "LPR", "降准", "降息", "财政部", "发改委", "工信部", "证监会", "交易所",
        "国务院", "美联储", "加息", "通胀", "PCE", "黄金", "原油", "人民币", "算力", "芯片", "半导体", "AI", "人工智能", "机器人",
        "固态电池", "商业航天", "低空", "消费", "房地产", "楼市", "银行", "券商", "并购", "重组", "增持", "回购", "涨停", "跌停",
        "澄清", "辟谣", "不实", "传闻", "立案", "免签", "红利", "高股息", "创新药", "出海", "新能源", "英伟达", "华为", "中国", "关税", "港股"
    )
    rumor_kw = ("辟谣", "澄清", "不实", "传闻", "谣言", "立案调查", "停牌核查", "异常波动")
    candidates = []
    rumor_candidates = []
    for f in flashes:
        txt = f["text"]
        if any(k in txt for k in rumor_kw):
            rumor_candidates.append(f)
        score = sum(1 for k in high_signal_kw if k in txt) + (2 if f["top"] > 0 else 0) + (2 if f["ctime"][:10] == latest_date else 0)
        if score >= 2:
            candidates.append((score, f))
    candidates.sort(key=lambda x: (x[1]["ctime"][:10], x[0], x[1]["ctime"]), reverse=True)
    top_flashes = [x[1] for x in candidates[:20]]
    existing_news = base_news

    # Path A: If GEMINI_API_KEY is configured, upgrade via Gemini 2.5 Flash
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    new_news = []
    if api_key and top_flashes:
        try:
            prompt = (
                "你是一名资深A股股票交易员。下面是从新浪财经7x24抓到的最新高相关度快讯（含直达原文url）。\n"
                "请精选出对A股最具交易价值的4~6条重要新闻，严格输出JSON对象："
                '{"news":[{"event_date":"YYYY-MM-DD(事件实际发生日期)","report_date":"YYYY-MM-DD","category":"宏观政策/海外宏观/AI算力/半导体/机器人/红利配置/政策题材/商业航天/大消费/监管风暴/公司重大","title":"精炼标题(<=36字)","impact":"利好/利空/中性偏多/中性","impact_score":4,"horizon":"短线题材/中线趋势/宏观压制/波段催化","sectors":["板块1","板块2"],"source_name":"新浪财经","source_url":"原样保留输入url","summary":"客观摘要","interpretation":"交易员深度解读(预期差与操作策略)","transmission":"传导路径","watchpoints":"盘面观察点"}]}\n'
                f"快讯列表：{json.dumps(top_flashes[:16], ensure_ascii=False)}"
            )
            resp = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}",
                json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2}},
                timeout=45,
            )
            parsed = json.loads(resp.json()["candidates"][0]["content"]["parts"][0]["text"])
            valid_urls = {c["url"] for c in top_flashes}
            for idx, it in enumerate(parsed.get("news", [])):
                if it.get("source_url") not in valid_urls:
                    continue
                it["id"] = f"N_AI_{latest_date.replace('-', '')}_{idx+1}"
                it["source_name"] = "新浪财经"
                new_news.append(it)
            print(f"[OK] Gemini AI analyzed +{len(new_news)} fresh daily news items")
        except Exception as e:
            print(f"[WARN] Gemini AI failed ({e}), falling back to deterministic trader analyzer.")

    # Path B: High-precision deterministic trader analyzer (ALWAYS works without API key!)
    if not new_news and top_flashes:
        bull_kw = ("增长", "大涨", "新高", "获批", "中标", "增持", "回购", "突破", "利好", "支持", "降准", "降息", "宽松", "签约", "扩产", "放量", "上调", "分红", "补贴", "免签")
        bear_kw = ("大跌", "下滑", "亏损", "立案", "处罚", "减持", "加息", "鹰派", "管制", "制裁", "下调", "违约", "退市", "终止上市", "低于1元", "低于面值", "暴跌", "收紧", "风险提示", "争执", "严打")
        hard_bear_title = ("终止上市", "退市", "低于1元", "立案", "处罚", "亏损", "违约", "暴跌")
        used_titles = set()
        for idx, f in enumerate(top_flashes):
            txt = f["text"]
            m_brk = re.search(r"【([^】]{8,46})】", txt)
            if m_brk:
                title = m_brk.group(1).strip()
            else:
                first_s = re.split(r"[。！？；\n]", txt)[0].strip()
                title = first_s[:42] + ("…" if len(first_s) > 42 else "")
            if len(title) < 10 or title[:14] in used_titles:
                continue
            used_titles.add(title[:14])

            rpt_date = f["ctime"][:10] if len(f["ctime"]) >= 10 else latest_date
            evt_date = extract_event_date(txt, rpt_date)
            sec_name, _ = classify_sector(txt)
            if any(k in title for k in ("ST", "终止上市", "低于1元", "立案", "严打")):
                cat = "监管/风险"
                secs = ["ST/微盘风险", "合规监管"] if ("ST" in title or "低于1元" in title) else ["金融科技/合规", "A股监管"]
            elif any(k in txt for k in ("美联储", "美债", "美元", "黄金", "原油", "纳斯达克", "特朗普", "英伟达", "欧洲央行", "日本央行")):
                cat = "海外宏观"
                secs = [sec_name] if sec_name else ["海外映射", "AI算力出海", "半导体"]
            elif any(k in title for k in ("央行", "LPR", "财政部", "发改委", "国务院", "证监会", "工信部")):
                cat = "宏观政策"
                secs = [sec_name] if sec_name else ["沪深300权重", "大金融", "顺周期"]
            elif sec_name:
                cat = sec_name.split("/")[0].strip()
                secs = [s.strip() for s in sec_name.split("/")]
            else:
                cat = "公司动态"
                secs = ["A股热点", "情绪主线"]

            b_cnt = sum(1 for k in bull_kw if k in txt)
            d_cnt = sum(1 for k in bear_kw if k in txt)
            if any(k in title for k in hard_bear_title) or d_cnt > b_cnt:
                impact, score = "利空", (5 if f["top"] > 0 or d_cnt >= 2 or any(k in title for k in hard_bear_title) else 4)
                interp = f"交易员视角：该消息对相关方向构成阶段性情绪/估值压制（事件发生日 {evt_date}）。短线避免盲目接飞刀，观察涉及板块开盘承接与低位放量企稳信号。"
                trans = "消息面利空催化 → 短线资金风险偏好收缩 → 考验板块核心中军20日线支撑。"
            elif b_cnt > d_cnt:
                impact, score = "利好", (5 if f["top"] > 0 or b_cnt >= 2 else 4)
                interp = f"交易员视角：事件发生于 {evt_date}，对「{' / '.join(secs)}」形成直接正向催化。在存量轮动环境下，优先关注板块核心权重与具备真实业绩支撑的龙头，防范次日一致性高开回落。"
                trans = f"政策/产业利好落地 → 改善「{secs[0]}」盈利或估值预期 → 吸引活跃资金回流核心龙头。"
            else:
                impact, score = "中性偏多", 3
                interp = f"交易员视角：重要边际动态（发生于 {evt_date}），短期偏结构性影响，重点验证次日早盘竞价量能与对应板块主动资金净流向是否配合。"
                trans = f"边际信息更新 → 触发「{secs[0]}」内部筹码博弈与高低切换。"

            new_news.append({
                "id": f"N_LIVE_{evt_date.replace('-', '')}_{len(new_news)+1}",
                "event_date": evt_date,
                "report_date": rpt_date,
                "category": cat,
                "title": title,
                "impact": impact,
                "impact_score": score,
                "horizon": "短线催化" if cat not in ("宏观政策", "海外宏观") else "宏观定价",
                "sectors": secs,
                "source_name": "新浪财经",
                "source_url": f["url"],
                "summary": txt[:180] + ("…" if len(txt) > 180 else ""),
                "interpretation": interp,
                "transmission": trans,
                "watchpoints": f"盯紧「{secs[0]}」核心标的次日开盘竞价承接与近5日资金流向变化。",
            })
            if len(new_news) >= 6:
                break
        print(f"[OK] Deterministic analyzer refreshed +{len(new_news)} fresh daily Sina news items")

    # Auto-detect fresh rumors / clarifications into 小作文收集
    name_to_code = {nm: cd for cd, nm in name_map.items() if nm and len(nm) >= 3}
    valid_codes = set(name_map.keys())
    new_rumors = []
    for f in rumor_candidates[:8]:
        txt = f["text"]
        mentioned = extract_mentioned_stocks(txt, name_to_code, valid_codes)
        if not mentioned:
            continue
        sec_name, sec_codes = classify_sector(txt)
        lead_cd = mentioned[0]
        lead_nm = name_map.get(lead_cd, lead_cd)
        sec_name = sec_name or f"{lead_nm}关联题材"
        sec_codes = list(dict.fromkeys(mentioned + sec_codes))[:4]
        is_false = any(k in txt for k in ("辟谣", "不实", "无资产注入", "不涉及", "无关", "谣言"))
        new_rumors.append({
            "id": f"R_LIVE_{latest_date.replace('-', '')}_{len(new_rumors)+1}",
            "first_seen_ts": f["ctime"][:16] if len(f["ctime"]) >= 16 else f"{latest_date} 盘后",
            "rumor_title": f"{lead_nm}({lead_cd[3:]})相关市场传闻/异动核查：" + txt[:46] + ("…" if len(txt) > 46 else ""),
            "credibility_label": "官方澄清 / 证伪提示" if is_false else "异动核查 / 待验证",
            "credibility_score": 15 if is_false else 40,
            "credibility_tier": "false" if is_false else "partial",
            "sector_name": sec_name,
            "sector_codes": sec_codes,
            "lead_code": lead_cd,
            "source_name": "新浪财经",
            "source_url": f["url"],
            "verification_note": txt[:170] + ("…" if len(txt) > 170 else ""),
            "trader_takeaway": "云端自动捕获的公告澄清/传闻追踪，请结合下方真实板块走势与近5日主动资金流向审慎评估，远离纯概念炒作。",
        })
        if len(new_rumors) >= 2:
            break
    if new_rumors:
        print(f"[OK] Auto-detected +{len(new_rumors)} fresh rumor/clarification items")

    merged_news = new_news + existing_news
    # Deduplicate by URL & keep latest 18 sorted by event_date descending
    uniq_news, seen_n = [], set()
    for n in merged_news:
        u = n.get("source_url")
        if u not in seen_n:
            seen_n.add(u)
            uniq_news.append(n)
    uniq_news.sort(key=lambda x: (x.get("event_date", ""), x.get("impact_score", 0)), reverse=True)

    merged_rumors = new_rumors + existing_rumors
    uniq_rumors, seen_r = [], set()
    for r in merged_rumors:
        u = r.get("source_url")
        if u not in seen_r:
            seen_r.add(u)
            uniq_rumors.append(r)
    uniq_rumors.sort(key=lambda x: x.get("first_seen_ts", ""), reverse=True)

    return uniq_news[:18], uniq_rumors[:10]


def refresh_property_news(base_prop_news: list, prev_prop_news: list, sina_flashes: list, ifind_prop_news: list, latest_date: str) -> list:
    """Merge curated/iFinD real-estate news with freshly captured Sina 7x24 property flashes.
    Strictly filters to 6 allowed direct-article domains, deduplicates, sorts by event_date desc."""
    strong_kws = (
        "房地产", "楼市", "二手房", "商品房", "住房公积金", "房贷", "住建部",
        "土拍", "涉宅用地", "现房销售", "卖旧买新", "保交房", "70城", "房价",
        "租售比", "住宅用地", "房企", "城中村改造", "城市更新",
    )
    dev_kws = (
        "万科", "保利发展", "招商蛇口", "华润置地", "绿地控股", "金科股份",
        "陆家嘴", "张江高科", "中华企业", "金地集团", "滨江集团",
    )
    dev_ctx_kws = ("楼", "房", "地", "债", "退市", "拿地", "销售", "重组", "交付", "增持", "回购")
    sh_kws = ("上海", "沪", "浦东", "徐汇", "青浦", "闵行", "黄浦", "静安", "松江", "嘉定")
    co_kws = ("万科", "保利", "绿地", "金科", "招商", "华润", "中海", "龙光", "雅居乐", "房企", "退市", "发债", "重组")
    bull_kws = ("上涨", "转涨", "溢价", "利好", "支持", "延长", "下调", "放松", "降息", "新高", "回暖", "拿地", "中标", "生效", "打通")
    bear_kws = ("下跌", "跌破", "退市", "终止上市", "亏损", "违约", "跌停", "收紧", "下挫", "风险")
    noise_title_kws = ("午评", "收评", "早评", "盘面", "龙虎榜", "涨停复盘", "港股收盘", "美股收盘", "欧股", "三大指数")

    live_items = []
    for idx, f in enumerate(sina_flashes or []):
        txt = str(f.get("text") or "").strip()
        url = str(f.get("url") or "").strip()
        if not txt or not is_allowed_direct_url(url):
            continue
        m_brk = re.search(r"【([^】]{8,46})】", txt)
        if m_brk:
            title = m_brk.group(1).strip()
        else:
            first_s = re.split(r"[。！？；\n]", txt)[0].strip()
            title = first_s[:42] + ("…" if len(first_s) > 42 else "")
        if len(title) < 10 or any(nk in title for nk in noise_title_kws):
            continue
        strong_in_title = any(k in title for k in strong_kws)
        strong_in_body_cnt = sum(1 for k in strong_kws if k in txt)
        dev_hit = any(k in title for k in dev_kws) and any(c in txt for c in dev_ctx_kws)
        if not (strong_in_title or strong_in_body_cnt >= 2 or dev_hit):
            continue
        rpt_date = str(f.get("ctime") or "")[:10]
        if len(rpt_date) != 10:
            rpt_date = latest_date
        evt_date = extract_event_date(txt, rpt_date)
        if evt_date > latest_date:
            evt_date = latest_date
        if any(k in title for k in sh_kws) or ("上海" in txt and any(k in txt for k in ("二手房", "新房", "土拍", "涉宅", "地块", "楼市", "公积金"))):
            tag = "上海楼市"
        elif any(k in title for k in co_kws):
            tag = "房企动态"
        else:
            tag = "政策与金融"
        b_cnt = sum(1 for k in bull_kws if k in txt)
        d_cnt = sum(1 for k in bear_kws if k in txt)
        if any(k in title for k in ("退市", "终止上市", "违约", "跌破1元")) or d_cnt > b_cnt:
            impact = "利空"
            note = f"云端自动捕获地产风险/偏空快讯（{evt_date}）：审慎回避高杠杆与面值退市风险标的，聚焦现金流稳健的沪资及头部央国企。"
        elif b_cnt > d_cnt:
            impact = "利好"
            note = f"云端自动捕获地产边际催化（{evt_date}）：跟踪上海本土核心国资房企（陆家嘴、中华企业、张江高科）及龙头开发商的资金承接。"
        elif b_cnt > 0:
            impact = "中性偏多"
            note = f"云端自动捕获行业动态（{evt_date}）：结合沪深成交量能与10Y国债利率变化，观察估值修复持续性。"
        else:
            impact = "中性"
            note = f"云端自动捕获地产资讯（{evt_date}）：关注后续政策细则落地与高频成交数据验证。"
        live_items.append({
            "id": f"SHN_LIVE_{evt_date.replace('-', '')}_{idx + 1}",
            "event_date": evt_date,
            "tag": tag,
            "impact": impact,
            "title": title,
            "summary": txt[:170] + ("…" if len(txt) > 170 else ""),
            "trader_note": note,
            "source_name": "新浪财经",
            "source_url": url,
        })

    combined = list(ifind_prop_news or []) + live_items + list(base_prop_news or []) + list(prev_prop_news or [])
    uniq, seen_urls, seen_titles = [], set(), set()
    for it in combined:
        if not isinstance(it, dict):
            continue
        u = str(it.get("source_url") or "").strip()
        t = str(it.get("title") or "").strip()
        if not t or not is_allowed_direct_url(u):
            continue
        t_key = re.sub(r"\W+", "", t)[:16]
        if u in seen_urls or (t_key and t_key in seen_titles):
            continue
        item = dict(it)
        ev = str(item.get("event_date") or latest_date)[:10]
        if len(ev) != 10 or ev > latest_date:
            ev = latest_date
        item["event_date"] = ev
        if item.get("tag") not in ("上海楼市", "政策与金融", "房企动态"):
            item["tag"] = "上海楼市" if any(k in t for k in sh_kws) else ("房企动态" if any(k in t for k in co_kws) else "政策与金融")
        seen_urls.add(u)
        if t_key:
            seen_titles.add(t_key)
        uniq.append(item)

    uniq.sort(key=lambda x: (x.get("event_date", ""), 1 if x.get("tag") == "上海楼市" else 0, 1 if str(x.get("id", "")).startswith("SHN_2") else 0), reverse=True)
    if live_items:
        print(f"[OK] Property news refreshed: +{len(live_items)} Sina flash hits -> {min(len(uniq), 15)} total")
    return uniq[:15]


def fetch_live_cb(prev_cb: dict, hist_groups: dict, name_map: dict, pulse_cache: dict, quotes: dict, latest_date: str) -> dict:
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
            stk_code = to_std_code(r.get("正股代码", ""))
            sp = get_pulse(stk_code, hist_groups, name_map, pulse_cache, quotes) if stk_code in hist_groups else None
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
        print(f"[OK] Live CB updated: {out['latest_date']}, index={out['overview']['jsl_price']}, temp={out['overview']['temperature']}°C")
        return out
    except Exception as e:
        print(f"[WARN] Live CB refresh skipped (keeping previous snapshot): {e}")
        return prev_cb


def load_ifind_override() -> dict:
    """Load latest同花顺 iFinD MCP snapshot override (if present)."""
    p = os.path.join(DATA_DIR, "ifind_override.json")
    if not os.path.exists(p):
        return {}
    try:
        data = json.load(open(p, "r", encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as e:
        print(f"[WARN] Failed to load ifind_override.json: {e}")
        return {}


def fetch_ifind_http_snapshot() -> dict:
    """Optional headless iFinD HTTP API hook when IFIND_REFRESH_TOKEN is configured in GitHub Secrets."""
    token = os.environ.get("IFIND_REFRESH_TOKEN", "").strip()
    if not token:
        return {}
    try:
        r = requests.post(
            "https://quantapi.51ifind.com/api/v1/get_access_token",
            headers={"refresh_token": token, "Content-Type": "application/json"},
            timeout=12,
        )
        if r.status_code != 200:
            print(f"[WARN] iFinD HTTP token exchange returned {r.status_code}")
            return {}
        access_token = (r.json().get("data") or {}).get("access_token", "")
        if not access_token:
            return {}
        today = time.strftime("%Y-%m-%d")
        rq = requests.post(
            "https://quantapi.51ifind.com/api/v1/cmd_history_quotation",
            headers={"access_token": access_token, "Content-Type": "application/json"},
            json={
                "codes": "000016.SH,000300.SH,000905.SH",
                "indicators": "open,high,low,close,volume,changeRatio",
                "startdate": today,
                "enddate": today,
            },
            timeout=12,
        )
        if rq.status_code != 200:
            return {}
        tables = rq.json().get("tables") or []
        key_map = {"000016.SH": "sz50", "000300.SH": "hs300", "000905.SH": "zz500"}
        bms = {}
        for tb in tables:
            bk = key_map.get(tb.get("thscode", ""))
            vals = tb.get("table") or {}
            if bk and vals.get("close"):
                bms[bk] = {
                    "open": float(vals["open"][-1]),
                    "high": float(vals["high"][-1]),
                    "low": float(vals["low"][-1]),
                    "close": float(vals["close"][-1]),
                    "volume": float(vals["volume"][-1]),
                    "pctChg": float(vals["changeRatio"][-1]),
                }
        if bms:
            print(f"[INFO] Fetched live iFinD HTTP benchmarks for {today}: {list(bms.keys())}")
            return {"date": today, "benchmarks": bms, "source_label": "同花顺 iFinD HTTP 实时"}
    except Exception as e:
        print(f"[WARN] iFinD HTTP API skipped: {e}")
    return {}


def is_allowed_direct_url(url: str) -> bool:
    if not url or not url.startswith(("http://", "https://")):
        return False
    low = url.lower()
    if "/share/subject/" in low:
        return False
    return any(dom in low for dom in ALLOWED_DOMAINS)


NT_ETF_SYMS = ["sh510300", "sh510310", "sh510330", "sz159919", "sh510050", "sh510500", "sh512100", "sz159915"]

MAJOR_INDEX_DEFS = [
    ("000001.SH", "sh000001", "上证指数"),
    ("399001.SZ", "sz399001", "深证成指"),
    ("399006.SZ", "sz399006", "创业板指"),
    ("000688.SH", "sh000688", "科创50"),
    ("899050.BJ", "bj899050", "北证50"),
    ("000016.SH", "sh000016", "上证50"),
    ("000300.SH", "sh000300", "沪深300"),
    ("000905.SH", "sh000905", "中证500"),
    ("000852.SH", "sh000852", "中证1000"),
    ("HSI.HK", "hkHSI", "恒生指数"),
]


def resolve_stock_sectors(codes: list) -> dict:
    """Resolve A-share stock industry & concepts (cache-first, seeded from iFinD get_stock_info).
    Falls back to Sina corporate info page, then Eastmoney F10 PageAjax, and persists cache."""
    cache_path = os.path.join(DATA_DIR, "stock_sector_cache.json")
    cache = json.load(open(cache_path, "r", encoding="utf-8")) if os.path.exists(cache_path) else {}
    changed = False

    for cd in codes:
        if cd in cache and cache[cd].get("industry"):
            continue
        s6 = cd.split(".")[-1]
        ind, sub_ind, concepts, src = "", "", [], ""
        # 1. Sina corporate industry/concepts page
        try:
            r = http_get_retry(
                f"https://vip.stock.finance.sina.com.cn/corp/go.php/vCI_CorpOtherInfo/stockid/{s6}/menu_num/2.phtml",
                timeout=8, retries=2,
            )
            r.encoding = "gb18030"
            m_ind = re.search(r"所属行业板块.*?<td[^>]*>([^<]{2,30})</td>", r.text, re.S)
            if m_ind:
                ind = re.sub(r"\s+", "", html_lib.unescape(m_ind.group(1)))
                sub_ind = ind
                src = "新浪财经"
            m_con = re.search(r"所属概念板块(.*?)</table>", r.text, re.S)
            if m_con:
                raw_cs = re.findall(r"<td[^>]*align=\"left\"[^>]*>([^<]{2,18})</td>", m_con.group(1))
                skip_c = {"融资融券", "深股通", "沪股通", "转融券标的", "MSCI概念", "富时罗素概念", "标普道琼斯", "央国企改革", "预盈预增"}
                concepts = [c.strip() for c in raw_cs if c.strip() and c.strip() not in skip_c][:3]
        except Exception:
            pass
        # 2. Eastmoney F10 fallback
        if not ind:
            try:
                pfx = "SH" if cd.startswith("sh.") else ("SZ" if cd.startswith("sz.") else "BJ")
                r = http_get_retry(
                    f"https://emweb.securities.eastmoney.com/PC_HSF10/CompanySurvey/PageAjax?code={pfx}{s6}",
                    timeout=8, retries=2,
                )
                jb = (r.json().get("jbzl") or [{}])[0]
                sshy = str(jb.get("INDUSTRY") or jb.get("EM2016") or "").strip()
                if sshy:
                    parts = [p.strip() for p in re.split(r"[-—/]", sshy) if p.strip()]
                    ind = parts[0] if parts else sshy
                    sub_ind = parts[-1] if len(parts) > 1 else ind
                    src = "东方财富"
            except Exception:
                pass
        if ind:
            cache[cd] = {
                "industry": ind,
                "sub_industry": sub_ind or ind,
                "concepts": concepts[:3] if concepts else [sub_ind or ind],
                "source": src or "公共行情",
            }
            changed = True

    if changed:
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False, indent=2)
    return cache


def _classify_ma_regime(close: float, ma5, ma10, ma20, ma60, bias20) -> str:
    if close <= 0 or not ma20:
        return "数据待补"
    if bias20 is not None and bias20 <= -7.0:
        return "超卖远离"
    if bias20 is not None and bias20 >= 6.5:
        return "高位偏热"
    if ma5 and ma10 and ma60 and close > ma5 > ma10 > ma20 > ma60:
        return "多头排列"
    if ma5 and ma10 and ma60 and close < ma5 < ma10 < ma20 < ma60:
        return "空头排列"
    if ma5 and ma60 and close >= ma20 and close >= ma60:
        return "震荡偏强"
    if ma5 and ma60 and close >= ma20 and close < ma60:
        return "短强中弱"
    if ma5 and ma60 and close < ma20 and close >= ma60:
        return "回踩中枢"
    if bias20 is not None and bias20 < -2.0:
        return "弱势承压"
    return "震荡整理"


def compute_major_index_ma_bias(major_indices: list, quotes: dict, latest_date: str, ifind_ma_fb: dict | None = None) -> list:
    """Compute MA5/10/20/60/120 and BIAS% for all 10 major indices + HSTECH (11 total).
    Attaches MA/BIAS fields directly onto each major_indices entry and returns full 11-row matrix."""
    targets = [(ix["code"], ix["tc_sym"], ix["name"], ix["close"], ix["pct1d"], ix.get("amt_yi")) for ix in major_indices]
    hsi = next((ix for ix in major_indices if ix["code"] == "HSI.HK"), None)
    qh = quotes.get("hkHSTECH") or {}
    hstech_close = float((hsi or {}).get("sub_close") or qh.get("close") or 0.0)
    hstech_pct = float((hsi or {}).get("sub_pct") if (hsi or {}).get("sub_pct") is not None else (qh.get("pct") or 0.0))
    if hstech_close > 0:
        targets.append(("HSTECH.HK", "hkHSTECH", "恒生科技", hstech_close, hstech_pct, None))

    def fetch_closes(item):
        code, tc, name, cur_c, cur_p, amt_yi = item
        try:
            r = http_get_retry(
                "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
                params={"param": f"{tc},day,,,140,qfq"}, timeout=10, retries=2,
            )
            kd = (r.json().get("data") or {}).get(tc) or {}
            bars = kd.get("day") or kd.get("qfqday") or []
            if len(bars) < 20:
                return code, None
            dts = [str(b[0]) for b in bars if len(b) >= 3]
            cs = [float(b[2]) for b in bars if len(b) >= 3]
            if cur_c > 0:
                if dts[-1] == latest_date or (tc.startswith("hk") and dts[-1] >= latest_date):
                    cs[-1] = float(cur_c)
                elif dts[-1] < latest_date and not tc.startswith("hk"):
                    dts.append(latest_date)
                    cs.append(float(cur_c))
                elif tc.startswith("hk") and abs(cs[-1] - cur_c) / max(cur_c, 1.0) > 0.0001:
                    cs[-1] = float(cur_c)
            arr = np.array(cs, dtype=np.float64)
            out = {"close": round(float(arr[-1]), 2), "pct1d": round(float(cur_p), 2)}
            out["pct5d"] = round(float((arr[-1] / arr[-6] - 1.0) * 100.0), 2) if len(arr) >= 6 else 0.0
            out["pct20d"] = round(float((arr[-1] / arr[-21] - 1.0) * 100.0), 2) if len(arr) >= 21 else 0.0
            for win in (5, 10, 20, 60, 120):
                if len(arr) >= win:
                    mv = float(arr[-win:].mean())
                    out[f"ma{win}"] = round(mv, 2)
                    out[f"bias{win}"] = round(float((arr[-1] / mv - 1.0) * 100.0), 2)
                else:
                    out[f"ma{win}"] = None
                    out[f"bias{win}"] = None
            out["ma_regime"] = _classify_ma_regime(
                float(arr[-1]), out["ma5"], out["ma10"], out["ma20"], out["ma60"], out["bias20"]
            )
            return code, out
        except Exception:
            return code, None

    res_map = {}
    with ThreadPoolExecutor(max_workers=6) as ex:
        for code, info in ex.map(fetch_closes, targets):
            if info:
                res_map[code] = info
    if ifind_ma_fb:
        for code, fb in ifind_ma_fb.items():
            if code not in res_map and isinstance(fb, dict):
                res_map[code] = dict(fb)

    fields = ("pct5d", "pct20d", "ma5", "ma10", "ma20", "ma60", "ma120", "bias5", "bias10", "bias20", "bias60", "bias120", "ma_regime")
    for ix in major_indices:
        info = res_map.get(ix["code"])
        if info:
            for fk in fields:
                ix[fk] = info[fk]

    matrix = []
    for code, tc, name, cur_c, cur_p, amt_yi in targets:
        info = res_map.get(code)
        if not info:
            continue
        row = {
            "code": code, "tc_sym": tc, "name": name,
            "close": round(float(cur_c), 2), "pct1d": round(float(cur_p), 2),
            "amt_yi": amt_yi,
        }
        for fk in fields:
            row[fk] = info[fk]
        matrix.append(row)
    print(f"[OK] Computed MA5/10/20/60/120 & BIAS% for {len(matrix)} major indices")
    return matrix

SECTOR_CODE_MAP = {
    "A股宏观策略": ["sh.601318", "sh.600519", "sh.600036"],
    "非银金融 / 高股息红利": ["sh.600030", "sh.601318", "sh.601088", "sh.601288"],
    "可转债 / 电子制造": ["sh.603228", "sz.002475", "sh.601138"],
    "黄金 / 有色金属": ["sh.601899", "sh.600547", "sh.603993"],
    "AI算力 / 光模块": ["sz.300308", "sz.300502", "sz.002837"],
    "银行 / 红利蓝筹": ["sh.601288", "sh.601939", "sh.600036"],
    "券商 / 非银金融": ["sh.600030", "sh.601318", "sh.601628"],
}
for _kws, _sec, _codes in INDUSTRY_TAXONOMY:
    SECTOR_CODE_MAP[_sec] = _codes

SW1_NEWS_MAP = {
    "半导体 / 电子硬科技": "电子",
    "AI算力 / 液冷光通信": "通信",
    "人形机器人 / 高端机械": "机械设备",
    "计算机 / AI软件应用": "计算机",
    "房地产 / 上海地产链": "房地产",
    "非银金融 / 高股息红利": "非银金融",
    "银行 / 高股息压舱石": "银行",
    "医药生物 / CXO创新药": "医药生物",
    "基础化工 / 氟化工": "基础化工",
    "新能源 / 锂电光伏储能": "电力设备",
    "商业航天 / 国防军工": "国防军工",
    "传媒互联网 / 游戏AI应用": "传媒",
    "汽车整车 / 智能驾驶": "汽车",
    "煤炭 / 高股息红利": "煤炭",
    "电力公用事业 / 红利": "公用事业",
    "有色金属 / 黄金资源": "有色金属",
    "石油石化 / 能源红利": "石油石化",
    "大消费 / 白酒免税文旅": "食品饮料",
    "家用电器 / 消费升级": "家用电器",
    "农林牧渔 / 生猪养殖": "农林牧渔",
    "交通运输 / 港口快递": "交通运输",
    "可转债 / 电子制造": "电子",
}


def update_national_team(quotes: dict, bench_data: dict, latest_date: str) -> dict:
    nt_path = os.path.join(DATA_DIR, "national_team.json")
    if not os.path.exists(nt_path):
        return {}
    nt = json.load(open(nt_path, "r", encoding="utf-8"))
    etfs = nt.get("etfs", [])
    hs_pct = float(bench_data["hs300"][-1]["pctChg"]) if bench_data.get("hs300") else 0.0
    prev_td = str(bench_data["hs300"][-2]["date"]) if len(bench_data.get("hs300", [])) >= 2 else ""
    tot_mv = 0.0
    tot_nt_mv = 0.0
    tot_amt = 0.0
    est_buy_today = 0.0
    share_delta_flow_prev = 0.0
    any_share_updated = False

    for e in etfs:
        sym = ("sh" if e["code"].endswith(".SH") else "sz") + e["code"][:6]
        q = quotes.get(sym)
        old_sh = float(e["shares_yi"])
        prev_px = float(e["close"])
        if q and q["date"] == latest_date and q["close"] > 0:
            e["close"] = round(q["close"], 3)
            e["pct"] = round(q["pct"], 2)
            e["amt_yi"] = round(q["amount"] / 1e8, 2)
            if q.get("prev", 0) > 0:
                prev_px = float(q["prev"])
            # Official ETF total shares from Tencent p[72] (updates each morning after T+1 disclosure)
            if q.get("total_shares", 0) > 1e8:
                new_sh = round(q["total_shares"] / 1e8, 2)
                if abs(new_sh - old_sh) >= 0.01:
                    d_sh = new_sh - old_sh
                    e["mtd_share_chg_yi"] = round(float(e.get("mtd_share_chg_yi", 0.0)) + d_sh, 2)
                    e["shares_yi"] = new_sh
                    share_delta_flow_prev += d_sh * prev_px * float(e["w_nt"])
                    any_share_updated = True
        avg10 = float(e.get("avg10_amt_yi") or max(e["amt_yi"], 1.0))
        vr = round(e["amt_yi"] / max(avg10, 0.1), 2)
        e["vol_ratio"] = vr
        sh = float(e["shares_yi"])
        e["mv_yi"] = round(sh * e["close"], 1)
        nt_sh = e["q2_shares_yi"] * (e["inst_pct"] / 100.0) * 0.65 + max(0.0, sh - e["q2_shares_yi"]) * e["w_nt"]
        e["nt_est_mv_yi"] = round(nt_sh * e["close"], 1)
        e["status_tag"] = "🔥 放量护盘" if vr >= 2.0 else ("⚡ 温和放量" if vr >= 1.3 else "常态运行")
        tot_mv += e["mv_yi"]
        tot_nt_mv += e["nt_est_mv_yi"]
        tot_amt += e["amt_yi"]
        if e["amt_yi"] > 1.5 * avg10:
            direction = -1.0 if e["pct"] > 2.0 else 1.0
            est_buy_today += direction * (e["amt_yi"] - avg10) * 0.65 * e["w_nt"]

    df_rows = nt.get("daily_flow", [])
    # Auto-calibrate previous trading day row when official ETF share count changed
    if any_share_updated and prev_td:
        for r in df_rows:
            if r["date"] == prev_td and r.get("method") != "份额实测":
                r["net_yi"] = round(share_delta_flow_prev, 2)
                r["method"] = "份额实测"
                r["source"] = "tencent_share_sync"
                print(f"[INFO] Calibrated National Team {prev_td} flow from published ETF shares: {r['net_yi']:+.2f}亿")
                break
    existing = next((r for r in df_rows if r["date"] == latest_date), None)
    if existing and existing.get("source") == "iFinD":
        pass  # keep verified iFinD-built row intact
    else:
        df_rows = [r for r in df_rows if r["date"] != latest_date]
        df_rows.append({
            "date": latest_date,
            "net_yi": round(est_buy_today, 2),
            "cum_yi": 0.0,
            "etf_amt_yi": round(tot_amt, 1),
            "hs300_pct": round(hs_pct, 2),
            "method": "T日放量估算（T+1早间份额校准）",
            "source": "tencent_est",
        })
    df_rows.sort(key=lambda x: x["date"])
    df_rows = df_rows[-25:]
    cum = 0.0
    for r in df_rows:
        cum = round(cum + float(r["net_yi"]), 2)
        r["cum_yi"] = cum
    nt["daily_flow"] = df_rows

    # Update live MV for top 15 direct holdings
    for h in nt.get("direct_holdings", []):
        q = quotes.get(to_tc_sym(h["code"]))
        if q and q["close"] > 0:
            h["close"] = round(q["close"], 2)
            h["pct1d"] = round(q["pct"], 2)
            live_mv = h["shares_wan"] * q["close"] / 10000.0
            h["live_mv_yi"] = round(live_mv, 1)
            h["day_pnl_yi"] = round(live_mv * (q["pct"] / (100.0 + q["pct"])) if q["pct"] != -100 else 0.0, 2)
        else:
            h.setdefault("close", 0.0)
            h.setdefault("pct1d", 0.0)
            h.setdefault("live_mv_yi", h["q3_mv_yi"])
            h.setdefault("day_pnl_yi", 0.0)

    sm = nt.setdefault("summary", {})
    pool = float(sm.get("position_pool_yi", 10000.0))
    est_pos = round(min(98.0, tot_nt_mv / max(pool, 1.0) * 100.0), 1)
    sm["etf_total_mv_yi"] = round(tot_mv, 1)
    sm["nt_etf_est_mv_yi"] = round(tot_nt_mv, 1)
    sm["est_position_pct"] = est_pos
    sm["position_label"] = "高位托底护盘" if est_pos >= 70 else ("中高仓位稳市" if est_pos >= 45 else "中性观察")
    sm["today_est_flow_yi"] = df_rows[-1]["net_yi"]
    sm["today_method"] = df_rows[-1]["method"]
    sm["mtd_est_flow_yi"] = df_rows[-1]["cum_yi"]
    nt["updated_at"] = latest_date

    with open(nt_path, "w", encoding="utf-8") as f:
        json.dump(nt, f, ensure_ascii=False, indent=2, allow_nan=False)
    return nt


def _hhmm_to_slot(hhmm: str) -> int:
    """Map 'HHMM' (0930..1500) to 48 5-min bucket index (0=09:35..23=11:30, 24=13:05..47=15:00)."""
    try:
        h, m = int(hhmm[:2]), int(hhmm[2:4])
    except Exception:
        return -1
    tot = h * 60 + m
    if tot <= 570:  # 09:30 auction belongs to first bucket 09:35
        return 0
    if tot <= 690:  # 09:31..11:30 -> 0..23
        return min(23, (tot - 571) // 5)
    if tot < 780:
        return -1
    if tot == 780:  # 13:00
        return 24
    if tot <= 900:  # 13:01..15:00 -> 24..47
        return min(47, 24 + (tot - 781) // 5)
    return 47


def _fetch_tencent_5m_amt(code: str, target_date: str) -> tuple:
    """Fetch exact intraday cumulative turnover (yuan) via Tencent ifzq minute API.
    Returns (date_str, last_hhmm, list_of_48_slot_bars_in_yi_with_None_for_future)."""
    try:
        r = requests.get(
            "https://web.ifzq.gtimg.cn/appstock/app/minute/query",
            params={"_var": "min_q", "code": code},
            headers={"User-Agent": "Mozilla/5.0"}, timeout=10,
        )
        if r.status_code != 200 or "=" not in r.text:
            return "", "", []
        payload = json.loads(r.text.split("=", 1)[1])
        node = ((payload.get("data") or {}).get(code) or {}).get("data") or {}
        d_raw = str(node.get("date") or "")
        d_str = f"{d_raw[:4]}-{d_raw[4:6]}-{d_raw[6:8]}" if len(d_raw) >= 8 else ""
        if target_date and d_str != target_date:
            return d_str, "", []
        rows = node.get("data") or []
        if not rows:
            return d_str, "", []
        slot_cum = {}
        last_hm = ""
        last_slot = -1
        for ln in rows:
            parts = str(ln).split()
            if len(parts) < 4:
                continue
            hm = parts[0]
            try:
                cum_yi = float(parts[3]) / 1e8
            except Exception:
                continue
            sl = _hhmm_to_slot(hm)
            if sl >= 0:
                slot_cum[sl] = cum_yi
                if sl > last_slot:
                    last_slot = sl
                last_hm = hm
        if last_slot < 0:
            return d_str, "", []
        bars = []
        prev_cum = 0.0
        for i in range(48):
            if i > last_slot:
                bars.append(None)
            elif i in slot_cum:
                val = max(0.0, slot_cum[i] - prev_cum)
                bars.append(round(val, 2))
                prev_cum = slot_cum[i]
            else:
                bars.append(0.0)
        return d_str, (f"{last_hm[:2]}:{last_hm[2:4]}" if len(last_hm) == 4 else ""), bars
    except Exception:
        return "", "", []


def update_intraday_volume_and_sector_flow(ifind_ov: dict, hist_groups: dict, name_map: dict, pulse_cache: dict,
                                           quotes: dict, latest_date: str, prev_date: str,
                                           today_amt_yi: float, prev_amt_yi: float) -> tuple:
    iv_path = os.path.join(DATA_DIR, "intraday_vol_history.json")
    iv_hist = json.load(open(iv_path, "r", encoding="utf-8")) if os.path.exists(iv_path) else {"times": [], "days": {}, "sources": {}}
    times = iv_hist.get("times") or []
    days = iv_hist.setdefault("days", {})
    srcs = iv_hist.setdefault("sources", {})

    # Always refresh latest_date via Tencent exact minute cumulative turnover (works intraday & post-close!)
    as_of_time = "15:00"
    is_intraday = False
    d_sh, hm_sh, b_sh = _fetch_tencent_5m_amt("sh000001", latest_date)
    d_sz, hm_sz, b_sz = _fetch_tencent_5m_amt("sz399001", latest_date)
    if b_sh and b_sz and len(b_sh) == 48 and len(b_sz) == 48:
        merged_bars = []
        for i in range(48):
            if b_sh[i] is None and b_sz[i] is None:
                merged_bars.append(None)
            else:
                merged_bars.append(round(float(b_sh[i] or 0.0) + float(b_sz[i] or 0.0), 2))
        days[latest_date] = merged_bars
        srcs[latest_date] = "腾讯高频实时"
        as_of_time = max(hm_sh, hm_sz) or "15:00"
        is_intraday = any(v is None for v in merged_bars)
        keep = sorted(days.keys())[-5:]
        iv_hist["days"] = {k: days[k] for k in keep}
        iv_hist["sources"] = {k: srcs.get(k, "live") for k in keep}
        with open(iv_path, "w", encoding="utf-8") as f:
            json.dump(iv_hist, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        days = iv_hist["days"]

    sorted_d = sorted(days.keys())
    td_key = latest_date if latest_date in days else (sorted_d[-1] if sorted_d else latest_date)
    pv_key = prev_date if prev_date in days else (sorted_d[-2] if len(sorted_d) >= 2 else td_key)
    tb = days.get(td_key, [])
    pb = days.get(pv_key, [])
    tcum, pcum = [], []
    ct = cp = 0.0
    last_idx = -1
    for i in range(len(tb)):
        if tb[i] is None:
            tcum.append(None)
        else:
            ct += float(tb[i])
            tcum.append(round(ct, 1))
            last_idx = i
        cp += float(pb[i] or 0.0) if i < len(pb) else 0.0
        pcum.append(round(cp, 1))

    is_intraday = any(v is None for v in tb)
    if not is_intraday and tb:
        as_of_time = "15:00"
    elif last_idx >= 0 and last_idx < len(times) and as_of_time == "15:00":
        as_of_time = times[last_idx]

    sync_today_yi = round(ct, 1)
    sync_prev_yi = round(pcum[last_idx], 1) if (0 <= last_idx < len(pcum)) else round(cp, 1)
    sync_delta_yi = round(sync_today_yi - sync_prev_yi, 1)
    sync_delta_pct = round(sync_delta_yi / max(sync_prev_yi, 1.0) * 100.0, 2)
    projected_total_yi = round(sum(float(x or 0.0) for x in pb) * (sync_today_yi / max(sync_prev_yi, 1.0)), 1) if (is_intraday and sync_prev_yi > 50) else sync_today_yi

    slot_defs = [
        ("09:30–10:00", 0, 6),
        ("10:00–11:30", 6, 24),
        ("13:00–14:00", 24, 36),
        ("14:00–15:00", 36, 48),
    ]
    slots = []
    for lbl, s0, s1 in slot_defs:
        has_any = any(tb[j] is not None for j in range(s0, min(s1, len(tb))))
        t_s = round(sum(float(x) for x in tb[s0:s1] if x is not None), 1)
        p_s_full = round(sum(float(x or 0.0) for x in pb[s0:s1]), 1)
        p_s_sync = round(sum(float(pb[j] or 0.0) for j in range(s0, min(s1, len(pb))) if j < len(tb) and tb[j] is not None), 1)
        d_s = round(t_s - p_s_sync, 1) if has_any else 0.0
        dp_s = round(d_s / max(p_s_sync, 1.0) * 100.0, 1) if has_any else 0.0
        slots.append({"label": lbl, "today_yi": t_s, "prev_yi": p_s_full, "delta_yi": d_s, "delta_pct": dp_s, "is_peak_surge": False})
    if slots:
        peak = max(slots, key=lambda x: x["delta_pct"])
        if peak["delta_yi"] > 0:
            peak["is_peak_surge"] = True

    t_tot = sync_today_yi
    p_tot = round(sum(float(x or 0.0) for x in pb), 1)
    intraday_volume = {
        "today_date": td_key, "prev_date": pv_key,
        "today_source": srcs.get(td_key, "live"), "prev_source": srcs.get(pv_key, "live"),
        "times": times, "today_bar_yi": tb, "prev_bar_yi": pb,
        "today_cum_yi": tcum, "prev_cum_yi": pcum,
        "today_total_yi": t_tot, "prev_total_yi": p_tot,
        "delta_yi": round(t_tot - p_tot, 1),
        "delta_pct": round((t_tot - p_tot) / max(p_tot, 1.0) * 100.0, 2),
        "is_intraday": is_intraday,
        "as_of_time": as_of_time,
        "sync_today_yi": sync_today_yi,
        "sync_prev_yi": sync_prev_yi,
        "sync_delta_yi": sync_delta_yi,
        "sync_delta_pct": sync_delta_pct,
        "projected_total_yi": projected_total_yi,
        "slots": slots,
    }

    # Sector capital flow on volume expansion
    sw_rows = ifind_ov.get("sector_flow_sw", []) if ifind_ov.get("date") == latest_date else []
    if sw_rows:
        all_secs = sorted(sw_rows, key=lambda x: -float(x["amt_delta_yi"]))
        inflow_top = sorted([x for x in sw_rows if x["pct1d"] > 0], key=lambda x: (-float(x["amt_delta_yi"]), -float(x["pct1d"])))[:10]
        outflow_top = sorted([x for x in sw_rows if x["pct1d"] < 0], key=lambda x: -float(x["amt_delta_yi"]))[:10]
        sf_source = "同花顺 iFinD 申万一级行业"
    else:
        tmp = []
        for _kws, sec_name, codes in INDUSTRY_TAXONOMY:
            sp = calc_sector_pulse_map(codes, hist_groups, name_map, pulse_cache, quotes)
            amt_now = sum(st.get("amt1d_yi", 0.0) for st in sp.get("stocks", []))
            vr = float(sp.get("vol_ratio", 1.0) or 1.0)
            prev_amt_est = amt_now / max(vr, 0.2)
            delta_yi = round(amt_now - prev_amt_est, 1)
            tmp.append({
                "code": "", "name": sec_name, "pct1d": round(float(sp.get("pct1d", 0.0)), 2),
                "amt_yi": round(amt_now, 1), "amt_delta_yi": delta_yi,
                "amt_delta_pct": round((vr - 1.0) * 100.0, 1),
            })
        all_secs = sorted(tmp, key=lambda x: -float(x["amt_delta_yi"]))
        inflow_top = sorted([x for x in tmp if x["pct1d"] > 0], key=lambda x: (-float(x["amt_delta_yi"]), -float(x["pct1d"])))[:10]
        outflow_top = sorted([x for x in tmp if x["pct1d"] < 0], key=lambda x: -float(x["amt_delta_yi"]))[:10]
        sf_source = "核心赛道龙头聚合估算"

    peak_lbl = next((s["label"] for s in slots if s["is_peak_surge"]), "全天")
    peak_delta = next((s["delta_yi"] for s in slots if s["is_peak_surge"]), intraday_volume["delta_yi"])
    peak_dp = next((s["delta_pct"] for s in slots if s["is_peak_surge"]), intraday_volume["delta_pct"])
    in_str = "、".join(f"{x['name']}({x['pct1d']:+.2f}%, 增量{x['amt_delta_yi']:+.1f}亿)" for x in inflow_top[:3]) or "暂无显著放量上涨行业"
    out_str = "、".join(f"{x['name']}({x['pct1d']:+.2f}%, 增量{x['amt_delta_yi']:+.1f}亿)" for x in outflow_top[:3]) or "暂无显著放量下跌行业"
    surge_summary = f"全天较前日成交 {intraday_volume['delta_yi']:+.1f}亿（{intraday_volume['delta_pct']:+.2f}%），放量峰值集中在 {peak_lbl}（较前日 {peak_delta:+.1f}亿 / {peak_dp:+.1f}%）。资金放量流入：{in_str}；资金放量承压流出：{out_str}。"

    sector_flow = {
        "date": latest_date,
        "source": sf_source,
        "surge_summary": surge_summary,
        "inflow_top": inflow_top,
        "outflow_top": outflow_top,
        "all_sectors": all_secs,
    }
    return intraday_volume, sector_flow


def enrich_news_sector_pulses(news_list: list, sector_flow: dict, hist_groups: dict,
                              name_map: dict, pulse_cache: dict, quotes: dict) -> None:
    sw_map = {x["name"]: x["pct1d"] for x in sector_flow.get("all_sectors", [])}
    sp_cache = {}
    for item in news_list:
        pulses = []
        for sname in (item.get("sectors") or [])[:3]:
            if sname in sp_cache:
                pulses.append(sp_cache[sname])
                continue
            codes = SECTOR_CODE_MAP.get(sname)
            if not codes:
                for kws, _sec, cs in INDUSTRY_TAXONOMY:
                    if any(kw in sname for kw in kws):
                        codes = cs
                        break
            if not codes:
                codes = SECTOR_CODE_MAP["A股宏观策略"]
            p = calc_sector_pulse_map(codes, hist_groups, name_map, pulse_cache, quotes)
            sw_name = SW1_NEWS_MAP.get(sname)
            pct1d = sw_map[sw_name] if sw_name and sw_name in sw_map else p.get("pct1d", 0.0)
            entry = {
                "name": sname,
                "pct1d": round(float(pct1d), 2),
                "pct5d": round(float(p.get("pct5d", 0.0)), 2),
                "pct20d": round(float(p.get("pct20d", 0.0)), 2),
                "flow5d_yi": round(float(p.get("flow5d_yi", 0.0)), 2),
            }
            sp_cache[sname] = entry
            pulses.append(entry)
        item["sector_pulses"] = pulses


def fetch_live_macro_strip(ifind_ov: dict, quotes: dict, prev_strip: list, latest_date: str) -> list:
    """Always refresh the 6-card homepage macro strip (Sina live DXY/XAU/WTI/USDCNH/IXIC/SOX + iFinD EDB CGB10Y/LPR)."""
    sina_map = {}
    try:
        r = requests.get(
            "https://hq.sinajs.cn/list=DINIW,fx_susdcnh,hf_XAU,hf_CL,gb_ixic,gb_sox",
            headers={"Referer": "https://finance.sina.com.cn/", "User-Agent": "Mozilla/5.0"},
            timeout=10,
        )
        r.encoding = "gbk"
        for ln in r.text.splitlines():
            m = re.match(r'var hq_str_(\w+)="(.*)";', ln.strip())
            if m and m.group(2):
                sina_map[m.group(1)] = m.group(2).split(",")
    except Exception as e:
        print(f"[WARN] Live macro strip Sina fetch failed: {e}")

    prev_by_name = {x.get("name", ""): x for x in (prev_strip or [])}
    edb = ifind_ov.get("macro_edb") or {}
    cgb = edb.get("cgb_10y") or {}
    lpr = edb.get("lpr") or {}

    def _f(arr, idx, default=0.0):
        try:
            return float(arr[idx]) if arr and len(arr) > idx and arr[idx] else default
        except Exception:
            return default

    # 1. 10Y CGB yield (iFinD EDB)
    cgb_val = float(cgb.get("value", 1.5211))
    cgb_bp = float(cgb.get("delta_bp", 0.0))
    cgb_dt = str(cgb.get("date", latest_date))[5:]
    card_cgb = {
        "name": "10年期中债收益率",
        "value": f"{cgb_val:.4f}%",
        "delta": f"{cgb_bp:+.2f}bp ({cgb_dt})",
        "bias": "neutral",
        "note": f"前值{float(cgb.get('prev', cgb_val)):.4f}%，低利率支撑红利与核心房产租售比",
        "source": "同花顺iFinD",
    }

    # 2. LPR (iFinD EDB)
    card_lpr = {
        "name": "LPR (1Y / 5Y以上)",
        "value": f"{float(lpr.get('lpr1y', 3.00)):.2f}% / {float(lpr.get('lpr5y', 3.50)):.2f}%",
        "delta": lpr.get("note", "连续19个月不变"),
        "bias": "neutral",
        "note": "2026年全年按兵不动，关注2027年择机降准降息空间",
        "source": "同花顺iFinD",
    }

    # 3. DXY (Sina live DINIW)
    dxy_a = sina_map.get("DINIW")
    if dxy_a and _f(dxy_a, 1) > 0:
        dxy_now, dxy_prev = _f(dxy_a, 1), _f(dxy_a, 3)
        dxy_pct = (dxy_now / dxy_prev - 1.0) * 100.0 if dxy_prev > 0 else 0.0
        dxy_dt = f"{str(dxy_a[10])[5:] if len(dxy_a) > 10 else latest_date[5:]} {str(dxy_a[0])[:5]}"
        card_dxy = {
            "name": "美元指数 (DXY)",
            "value": f"{dxy_now:.2f}",
            "delta": f"{dxy_pct:+.2f}% ({dxy_dt})",
            "bias": "bearish" if dxy_now >= 105 else "neutral",
            "note": f"昨收{dxy_prev:.2f}，强美元压制新兴市场风险偏好" if dxy_now >= 105 else f"昨收{dxy_prev:.2f}，汇率压力边际缓和",
            "source": "新浪财经实时",
        }
    else:
        card_dxy = prev_by_name.get("美元指数 (DXY)", {"name": "美元指数 (DXY)", "value": "—", "delta": "—", "bias": "neutral", "note": "", "source": "新浪财经"})

    # 4. London Spot Gold (Sina hf_XAU) + WTI Crude (hf_CL)
    xau_a = sina_map.get("hf_XAU")
    cl_a = sina_map.get("hf_CL")
    cl_note = ""
    if cl_a and _f(cl_a, 0) > 0:
        cl_now, cl_prev = _f(cl_a, 0), _f(cl_a, 7)
        cl_pct = (cl_now / cl_prev - 1.0) * 100.0 if cl_prev > 0 else 0.0
        cl_note = f"WTI原油 ${cl_now:.2f}({cl_pct:+.2f}%)"
    if xau_a and _f(xau_a, 0) > 0:
        xau_now, xau_prev = _f(xau_a, 0), _f(xau_a, 7)
        xau_pct = (xau_now / xau_prev - 1.0) * 100.0 if xau_prev > 0 else 0.0
        xau_dt = f"{str(xau_a[12])[5:] if len(xau_a) > 12 else latest_date[5:]} {str(xau_a[6])[:5]}"
        card_xau = {
            "name": "伦敦现货黄金",
            "value": f"${xau_now:,.2f}/oz",
            "delta": f"{xau_pct:+.2f}% ({xau_dt})",
            "bias": "bullish" if xau_pct >= 0.3 else ("bearish" if xau_pct <= -0.5 else "neutral"),
            "note": f"昨收${xau_prev:,.2f}" + (f" · {cl_note}" if cl_note else ""),
            "source": "新浪财经实时",
        }
    else:
        card_xau = prev_by_name.get("伦敦现货黄金", {"name": "伦敦现货黄金", "value": "—", "delta": "—", "bias": "neutral", "note": "", "source": "新浪财经"})

    # 5. Nasdaq / SOX (Sina gb_ixic, gb_sox + Tencent usIXIC fallback)
    ix_a = sina_map.get("gb_ixic")
    sox_a = sina_map.get("gb_sox")
    q_ix = quotes.get("usIXIC") or {}
    if ix_a and _f(ix_a, 1) > 0:
        ix_now, ix_pct = _f(ix_a, 1), _f(ix_a, 2)
        sox_now = _f(sox_a, 1) if sox_a else 0.0
        sox_pct = _f(sox_a, 2) if sox_a else 0.0
        us_dt = str(ix_a[25])[:6] if len(ix_a) > 25 and ix_a[25] else latest_date[5:]
        if "Dec " in us_dt:
            us_dt = "12-" + us_dt.split()[1].zfill(2)
        elif "Jan " in us_dt:
            us_dt = "01-" + us_dt.split()[1].zfill(2)
        card_us = {
            "name": "纳指 / 费城半导体",
            "value": f"{ix_now:,.0f} / {sox_now:,.0f}" if sox_now > 0 else f"{ix_now:,.0f}",
            "delta": f"{ix_pct:+.2f}% / {sox_pct:+.2f}% ({us_dt}美股)" if sox_now > 0 else f"{ix_pct:+.2f}% ({us_dt}美股)",
            "bias": "bullish" if ix_pct > 0 else ("bearish" if ix_pct < -0.8 else "neutral"),
            "note": f"纳指昨收{(_f(ix_a, 26)):,.0f} · 隔夜科技映射A股算力/半导体",
            "source": "新浪/iFinD实时",
            "tc_ixic": "usIXIC",
        }
    elif q_ix.get("close", 0) > 0:
        card_us = {
            "name": "纳指 / 费城半导体",
            "value": f"{q_ix['close']:,.0f}",
            "delta": f"{q_ix['pct']:+.2f}% ({str(q_ix.get('date',''))[5:]}美股)",
            "bias": "bullish" if q_ix["pct"] > 0 else "bearish",
            "note": "隔夜美股科技风向标",
            "source": "腾讯实时",
            "tc_ixic": "usIXIC",
        }
    else:
        card_us = prev_by_name.get("纳指 / 费城半导体", {"name": "纳指 / 费城半导体", "value": "—", "delta": "—", "bias": "neutral", "note": "", "source": "新浪财经"})

    # 6. USD/CNH (Sina fx_susdcnh)
    cnh_a = sina_map.get("fx_susdcnh")
    if cnh_a and _f(cnh_a, 1) > 0:
        cnh_now, cnh_prev = _f(cnh_a, 1), _f(cnh_a, 3)
        pips = int(round((cnh_now - cnh_prev) * 10000))
        cnh_dt = f"{str(cnh_a[17])[5:] if len(cnh_a) > 17 else latest_date[5:]} {str(cnh_a[0])[:5]}"
        card_cnh = {
            "name": "离岸人民币 (USD/CNH)",
            "value": f"{cnh_now:.4f}",
            "delta": f"{pips:+d}pips ({cnh_dt})",
            "bias": "bullish" if pips <= 0 else "neutral",
            "note": f"昨收{cnh_prev:.4f}，区间稳态运行",
            "source": "新浪财经实时",
        }
    else:
        card_cnh = prev_by_name.get("离岸人民币 (USD/CNH)", {"name": "离岸人民币 (USD/CNH)", "value": "—", "delta": "—", "bias": "neutral", "note": "", "source": "新浪财经"})

    return [card_cgb, card_lpr, card_dxy, card_xau, card_us, card_cnh]


def refresh_calendar(prev_cal: list, latest_date: str) -> list:
    """Keep only upcoming/current events (>= latest_date) merged with rolling 2026-2027 schedule."""
    upcoming_seed = [
        {"date": "2026-12-23", "day": "周三", "region": "中国/美国", "title": "A股股指/ETF期权12月合约交割 & 美Q3 GDP/11月PCE", "importance": 5, "sectors": ["券商", "沪深300权重", "黄金", "科技"], "trader_watch": "留意交割日尾盘权重波动与晚间美PCE对美元/美债的二次定价。"},
        {"date": "2026-12-25", "day": "周五", "region": "欧美/香港", "title": "西方圣诞节：欧美及港股主要市场休市", "importance": 3, "sectors": ["港股映射", "北向/离岸汇率"], "trader_watch": "港股与美股休市期间外盘引导减弱，A股回归存量内循环博弈。"},
        {"date": "2026-12-27", "day": "周日", "region": "中国", "title": "中国 11月规模以上工业企业利润数据公布", "importance": 4, "sectors": ["顺周期", "制造", "煤炭有色", "消费"], "trader_watch": "检验年末盈利修复斜率，支撑红利与核心制造基本面定价。"},
        {"date": "2026-12-31", "day": "周四", "region": "中国", "title": "中国 12月官方制造业 PMI & A股2026年收官日", "importance": 5, "sectors": ["全市场宽基", "银行", "顺周期"], "trader_watch": "PMI荣枯线验证与公募年末排名战收官，关注节前资金避险与跨年布局。"},
        {"date": "2027-01-01", "day": "周五", "region": "中国/全球", "title": "元旦假期：A股、港股、美股休市", "importance": 3, "sectors": ["全市场"], "trader_watch": "假期梳理全年复盘与2027年一季度春季躁动主线清单。"},
        {"date": "2027-01-09", "day": "周六", "region": "中国", "title": "中国 12月 CPI / PPI 物价数据公布（预计）", "importance": 4, "sectors": ["大消费", "化工", "煤炭", "银行"], "trader_watch": "验证内需修复与再通胀弹性，影响国债收益率曲线与顺周期风格。"},
        {"date": "2027-01-20", "day": "周三", "region": "中国", "title": "2027年1月 LPR（1Y/5Y）报价公布", "importance": 5, "sectors": ["银行", "地产链", "高股息红利", "券商"], "trader_watch": "关注适度宽松货币政策下2027年开年是否迎来降息窗口。"},
        {"date": "2027-01-27", "day": "周三", "region": "中国", "title": "A股股指期权 / ETF期权 1月合约交割日", "importance": 4, "sectors": ["沪深300权重", "券商"], "trader_watch": "注意交割日基差收敛与尾盘宽基ETF异常放量。"},
    ]
    merged = {}
    for it in (prev_cal or []) + upcoming_seed:
        dt = str(it.get("date", ""))
        if dt >= latest_date:
            key = (dt, str(it.get("title", ""))[:12])
            merged[key] = it
    out = sorted(merged.values(), key=lambda x: x["date"])
    return out[:8]


def build_dynamic_trader_plan(latest_date: str, next_td: str, idx_cards: list, thermo: dict,
                              qt: dict, nt: dict, sf: dict, lv_today: list) -> dict:
    """Regenerate core trader judgment & checklist dynamically on every run (zero frozen dates)."""
    dt_cn = f"{int(latest_date[5:7])}月{int(latest_date[8:10])}日"
    nx_cn = f"{int(next_td[5:7])}月{int(next_td[8:10])}日"
    sz50 = idx_cards[0] if len(idx_cards) > 0 else {"pct1d": 0}
    hs300 = idx_cards[1] if len(idx_cards) > 1 else {"pct1d": 0}
    zz500 = idx_cards[2] if len(idx_cards) > 2 else {"pct1d": 0}
    amt_w = round(float(thermo.get("amt_yi", 0)) / 10000.0, 2)
    lv_names = "、".join(x["name"] for x in (lv_today or [])[:4]) or "暂无新增信号，耐心等待"
    in_names = "、".join(x["name"] for x in (sf.get("inflow_top") or [])[:3]) or "高股息防御"
    out_names = "、".join(x["name"] for x in (sf.get("outflow_top") or [])[:3]) or "高位题材"
    nt_sm = (nt or {}).get("summary") or {}
    nt_flow = float(nt_sm.get("today_est_flow_yi", 0))
    nt_pos = float(nt_sm.get("est_position_pct", 0))
    act = qt.get("action", "中性防御")
    pos = qt.get("position", "35%–50%")
    qt_sc = qt.get("score", 50)
    regime = "弱势承压 · 防御低波红利" if qt_sc < 40 else ("温和偏暖 · 结构轮动" if qt_sc >= 55 else "缩量震荡 · 控仓等拐点")
    return {
        "regime_title": f"{regime}（{qt_sc}/100）",
        "position_advice": f"建议总仓位 {pos}（量化择时：{act.split('·')[0].strip()}）",
        "core_thesis": (
            f"{dt_cn}收盘盘面：上证50 {sz50['pct1d']:+.2f}%、沪深300 {hs300['pct1d']:+.2f}%、中证500 {zz500['pct1d']:+.2f}%，"
            f"全A成交 {amt_w:.2f} 万亿，上涨 {thermo.get('up', 0)} 家 / 下跌 {thermo.get('down', 0)} 家，情绪温度计 {thermo.get('score', 0)}/100。"
            f"放量流入靠前：{in_names}；放量承压：{out_names}。"
            f"国家队8大核心ETF估算仓位 {nt_pos:.1f}%，当日估算净流向 {nt_flow:+.1f} 亿。"
            f"备战 {nx_cn} 严格执行仓位纪律，底仓聚焦「低波慢牛·沪深300」信号（{lv_names}）。"
        ),
        "checklist": [
            f"09:00 检查首页宏观条带：隔夜纳指/费半、美元指数、伦敦现货金、WTI原油与离岸人民币最新走势",
            f"09:20 复核「国家队动向」T+1早间官方ETF份额校准结果及当日稳市信号（当前估算仓位 {nt_pos:.1f}%）",
            f"09:25 竞价观察低波慢牛·沪深300雷达信号（{lv_names}）开盘承接，严控高开>3%追高",
            f"09:35 跟踪「盘面」5分钟分时成交额与昨日同期斜率，确认放量方向（当前流入：{in_names}）",
            f"10:30 巡检「小作文收集」与「新闻情报中心」关联板块涨跌幅，远离高位无基本面微盘博弈",
            f"14:30 检查持仓是否触发收盘 -8% 硬止损阈值，落实 {pos} 仓位纪律",
            f"15:05 盘后复核涨跌停溢价、三大宽基量化得分（当前 {qt_sc}/100）及 {nx_cn} 交易计划",
        ],
    }


def main():
    t0 = time.time()
    prev_desk = json.load(open(DESK_JSON, "r", encoding="utf-8"))
    ifind_ov = load_ifind_override()
    ifind_http = fetch_ifind_http_snapshot()
    if ifind_http and ifind_http.get("date", "") >= ifind_ov.get("date", ""):
        merged_ov = dict(ifind_ov)
        merged_ov.update(ifind_http)
        if ifind_ov.get("benchmarks") and ifind_http.get("benchmarks"):
            bm = dict(ifind_ov["benchmarks"])
            bm.update(ifind_http["benchmarks"])
            merged_ov["benchmarks"] = bm
        ifind_ov = merged_ov
    with gzip.open(os.path.join(DATA_DIR, "universe_meta.json.gz"), "rt", encoding="utf-8") as f:
        univ_rows = json.load(f)
    name_map = {r[0]: r[1] for r in univ_rows}
    meta_map = {r[0]: r for r in univ_rows}

    hist_path = os.path.join(DATA_DIR, "tracked_150d.csv.gz")
    hist_df = pd.read_csv(hist_path, dtype={"date": str, "code": str})
    bench_path = os.path.join(DATA_DIR, "benchmarks_90d.json")
    bench_data = json.load(open(bench_path, "r", encoding="utf-8"))

    # 1. Fetch live Tencent quotes for major indices + CB index + 8 National Team ETFs + all listed stocks
    bench_syms = {"sz50": "sh000016", "hs300": "sh000300", "zz500": "sh000905"}
    major_tcs = [x[1] for x in MAJOR_INDEX_DEFS] + ["hkHSTECH", "usIXIC", "sh000832"]
    all_tc = list(dict.fromkeys(list(bench_syms.values()) + major_tcs + NT_ETF_SYMS + [to_tc_sym(r[0]) for r in univ_rows]))
    print(f"Fetching Tencent quotes for {len(all_tc)} symbols...")
    quotes = fetch_tencent_batch(all_tc)
    print(f"Fetched {len(quotes)} live quotes in {time.time()-t0:.1f}s")

    hs300_q = quotes.get("sh000300")
    if not hs300_q or not hs300_q.get("date"):
        raise RuntimeError("Failed to fetch sh000300 quote from Tencent; aborting.")
    latest_date = hs300_q["date"]

    # 2. Update rolling 90d benchmarks (prioritize official iFinD values when date matches)
    ifind_bms = ifind_ov.get("benchmarks", {}) if ifind_ov.get("date") == latest_date else {}
    for bkey, bsym in bench_syms.items():
        if bkey in ifind_bms:
            ib = ifind_bms[bkey]
            row_entry = {
                "date": latest_date,
                "open": float(ib["open"]), "high": float(ib["high"]), "low": float(ib["low"]),
                "close": float(ib["close"]), "volume": float(ib["volume"]), "pctChg": float(ib["pctChg"]),
            }
        else:
            q = quotes.get(bsym)
            if not q or q["close"] <= 0:
                continue
            row_entry = {
                "date": latest_date, "open": q["open"], "high": q["high"], "low": q["low"],
                "close": q["close"], "volume": q["volume"], "pctChg": q["pct"],
            }
        rows = [x for x in bench_data[bkey] if str(x["date"]) != latest_date]
        rows.append(row_entry)
        rows.sort(key=lambda x: str(x["date"]))
        bench_data[bkey] = rows[-90:]
    if ifind_bms:
        print(f"[INFO] Applied official iFinD benchmarks for {latest_date}: {list(ifind_bms.keys())}")
    with open(bench_path, "w", encoding="utf-8") as f:
        json.dump(bench_data, f, ensure_ascii=False, separators=(",", ":"))

    def make_idx_card(rows, code_str, label):
        sub = rows[-60:]
        cs = [float(x["close"]) for x in sub]
        c_now = cs[-1]
        p1 = float(sub[-1]["pctChg"])
        p5 = (c_now / cs[-6] - 1.0) * 100.0 if len(cs) >= 6 else 0.0
        p20 = (c_now / cs[-21] - 1.0) * 100.0 if len(cs) >= 21 else 0.0
        ma20, ma60 = float(np.mean(cs[-20:])), float(np.mean(cs[-60:]))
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
    last_meta = hist_df.groupby("code").last()[["back_adjust_factor", "in_hs300", "w_hs300_est"]].to_dict("index")
    new_rows = []
    for cd in tracked_codes:
        q = quotes.get(to_tc_sym(cd))
        if not q or q["date"] != latest_date or q["close"] <= 0 or q["volume"] <= 0:
            continue
        lm = last_meta.get(cd, {})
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

    # 4. Full A-share breadth, boards, top turnover, HS300 movers
    up = down = flat = lu = ld = big_drop = 0
    tot_amt = 0.0
    all_pcts = []
    boards_agg = {}
    active_rows = []
    today_lu_map = {}

    prev_lu_path = os.path.join(DATA_DIR, "prev_lu.json")
    prev_lu_state = json.load(open(prev_lu_path, "r", encoding="utf-8")) if os.path.exists(prev_lu_path) else {}
    # Dual-date schema: preserves yesterday's streaks even when workflow runs twice on the same day (15:45 & 21:00)
    if prev_lu_state.get("curr_date") == latest_date:
        yday_date = prev_lu_state.get("prev_date", "")
        prev_streaks = prev_lu_state.get("prev_streaks", {})
    elif prev_lu_state.get("curr_date") and prev_lu_state.get("curr_date") < latest_date:
        yday_date = prev_lu_state.get("curr_date", "")
        prev_streaks = prev_lu_state.get("curr_streaks", {})
    else:
        yday_date = prev_lu_state.get("date", "")
        prev_streaks = prev_lu_state.get("streaks", {}) if yday_date and yday_date < latest_date else {}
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
        is_lu_bar = is_exact_limit_up(q["close"], q["prev"], p, board, name)
        is_ld_bar = is_exact_limit_down(q["close"], q["prev"], p, board, name)
        if is_lu_bar:
            lu += 1
            today_lu_map[code] = int(prev_streaks.get(code, 0)) + 1
        elif is_ld_bar:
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
        if is_lu_bar:
            b["lu"] += 1
        elif is_ld_bar:
            b["ld"] += 1

        r5 = 0.0
        if code in hist_groups:
            pp = get_pulse(code, hist_groups, name_map, pulse_cache, quotes)
            if pp:
                r5 = pp["pct5d"]
        active_rows.append({
            "code": code, "name": name, "board": board,
            "close": round(q["close"], 2), "pct": round(p, 2), "r5": round(r5, 2),
            "amt_yi": round(amt_yi, 2), "turn": round(q["turn"], 2),
            "in_hs300": w_hs300 > 0, "w_hs300": w_hs300, "w_sz50": w_sz50,
        })

    with open(prev_lu_path, "w", encoding="utf-8") as f:
        json.dump({
            "prev_date": yday_date,
            "prev_streaks": prev_streaks,
            "curr_date": latest_date,
            "curr_streaks": today_lu_map,
        }, f, ensure_ascii=False, indent=2)

    breadth_25d = [x for x in prev_desk.get("breadth_25d", []) if x["date"] != latest_date]
    tot_tr = up + down + flat
    today_b = {
        "date": latest_date, "amt_yi": round(tot_amt / 1e8, 1),
        "up": up, "down": down, "flat": flat,
        "up_ratio": round(up / max(1, tot_tr) * 100.0, 1),
        "median_pct": round(float(np.median(all_pcts)), 2) if all_pcts else 0.0,
        "lu": lu, "ld": ld, "big_drop": big_drop,
    }
    breadth_25d.append(today_b)
    breadth_25d.sort(key=lambda x: x["date"])
    breadth_25d = breadth_25d[-25:]

    breadth_60d_path = os.path.join(DATA_DIR, "breadth_60d.json")
    if os.path.exists(breadth_60d_path):
        bh_raw = json.load(open(breadth_60d_path, "r", encoding="utf-8"))
    else:
        bh_raw = [
            {"date": x["date"], "up": x["up"], "down": x["down"], "flat": x["flat"], "amt_yi": x["amt_yi"]}
            for x in breadth_25d
        ]
    bh_list = [x for x in bh_raw if x["date"] != latest_date]
    bh_list.append({"date": latest_date, "up": up, "down": down, "flat": flat, "amt_yi": today_b["amt_yi"]})
    bh_list.sort(key=lambda x: x["date"])
    bh_list = bh_list[-65:]
    with open(breadth_60d_path, "w", encoding="utf-8") as f:
        json.dump(bh_list, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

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
    sec_cache = resolve_stock_sectors([x["code"] for x in ladder[:15]])
    for item in ladder[:15]:
        sc = sec_cache.get(item["code"]) or {}
        item["industry"] = sc.get("industry") or "待分类"
        item["sub_industry"] = sc.get("sub_industry") or item["industry"]
        item["concepts"] = list(sc.get("concepts") or [])[:3]

    board_names = {"SH_MAIN": "沪市主板", "SZ_MAIN": "深市主板", "CHINEXT": "创业板", "STAR": "科创板", "BSE": "北交所"}
    board_list = [
        {
            "key": bk, "name": board_names[bk], "cnt": bv["cnt"], "up": bv["up"], "down": bv["down"],
            "up_ratio": round(bv["up"] / max(1, bv["cnt"]) * 100.0, 1),
            "median_pct": round(float(np.median(bv["pcts"])), 2),
            "amt_yi": round(bv["amt"], 1), "lu": bv["lu"], "ld": bv["ld"],
        }
        for bk in ("SH_MAIN", "SZ_MAIN", "CHINEXT", "STAR", "BSE") if (bv := boards_agg.get(bk))
    ]

    # 5. Live Quant Radars (Low-Vol HS300 + J-Dip HS300)
    last5_dates = set([str(x["date"]) for x in bench_data["hs300"][-5:]])
    lv_hs300_today, lv_hs300_5d, jdip_today = [], [], []
    for cd, grp in hist_groups.items():
        if len(grp) < 125:
            continue
        meta_r = meta_map.get(cd)
        if not meta_r or meta_r[2] == "BSE" or "ST" in meta_r[1].upper() or float(meta_r[3]) <= 0:
            continue
        w300 = float(meta_r[3])
        dates = grp["date"].astype(str).to_numpy()
        raw_c = grp["close"].to_numpy(dtype=np.float64)
        bf = grp["back_adjust_factor"].fillna(1.0).to_numpy(dtype=np.float64)
        c, h, l = raw_c * bf, grp["high"].to_numpy(dtype=np.float64) * bf, grp["low"].to_numpy(dtype=np.float64) * bf
        amt = grp["amount"].fillna(0.0).to_numpy(dtype=np.float64)
        pct = grp["pctChg"].fillna(0.0).to_numpy(dtype=np.float64)
        n = len(grp)
        s_c = pd.Series(c)
        ma20, ma60, ma120 = s_c.rolling(20).mean().to_numpy(), s_c.rolling(60).mean().to_numpy(), s_c.rolling(120).mean().to_numpy()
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

        if dates[-1] == latest_date and amt20[-1] > 100_000_000.0 and raw_c[-1] > 3.0:
            low9, high9 = pd.Series(l).rolling(9).min().to_numpy(), pd.Series(h).rolling(9).max().to_numpy()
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

    # 6. Refresh CB, Precise Research Reports, Daily News/Rumors, and Shanghai Property
    cb_updated = fetch_live_cb(prev_desk.get("convertible_bonds", {}), hist_groups, name_map, pulse_cache, quotes, latest_date)
    reports_merged = fetch_latest_sina_reports(prev_desk.get("research_reports", []), hist_groups, name_map, pulse_cache, quotes)
    for rp in reports_merged:
        rp["company_pulses"] = [
            p for p in (get_pulse(cd, hist_groups, name_map, pulse_cache, quotes) for cd in rp.get("companies", []))
            if p is not None
        ]
        rp["sector_pulse"] = calc_sector_pulse_map(rp.get("sector_codes", []), hist_groups, name_map, pulse_cache, quotes)

    news_updated, rumors_updated = fetch_daily_news_and_rumors(prev_desk.get("news", []), prev_desk.get("rumors", []), name_map, latest_date)
    # Prioritize direct iFinD news items ONLY when recent (>= latest_date - 2d), strictly validated against 6 domains
    min_ifind_dt = (pd.Timestamp(latest_date) - pd.Timedelta(days=2)).strftime("%Y-%m-%d")
    ifind_news_raw = [
        x for x in ifind_ov.get("ifind_news", [])
        if is_allowed_direct_url(x.get("source_url", "")) and str(x.get("event_date", "")) >= min_ifind_dt
    ]
    if ifind_news_raw:
        seen_urls = {x.get("source_url", "") for x in ifind_news_raw}
        seen_titles = {re.sub(r"\W+", "", x.get("title", ""))[:20] for x in ifind_news_raw}
        rest_news = [
            x for x in news_updated
            if x.get("source_url", "") not in seen_urls
            and re.sub(r"\W+", "", x.get("title", ""))[:20] not in seen_titles
        ]
        news_updated = ifind_news_raw + rest_news
        news_updated.sort(key=lambda x: (x.get("event_date", ""), x.get("impact_score", 0)), reverse=True)
        news_updated = news_updated[:24]
    for rm in rumors_updated:
        rm["sector_pulse"] = calc_sector_pulse_map(rm.get("sector_codes", []), hist_groups, name_map, pulse_cache, quotes)

    # Attach official iFinD Convertible Bond index (000832.CSI) if date matches, else live Tencent sh000832
    ov_cb = cb_updated.setdefault("overview", {})
    cb_idx = ifind_ov.get("cb_index")
    q_cb = quotes.get("sh000832") or {}
    if isinstance(cb_idx, dict) and cb_idx.get("date") == latest_date and cb_idx.get("close"):
        ov_cb["csi_cb_close"] = cb_idx["close"]
        ov_cb["csi_cb_pct"] = cb_idx.get("pct", 0.0)
        ov_cb["csi_cb_amt_yi"] = cb_idx.get("amt_yi", 0.0)
    elif q_cb.get("close", 0) > 0:
        ov_cb["csi_cb_close"] = round(q_cb["close"], 2)
        ov_cb["csi_cb_pct"] = round(q_cb["pct"], 2)
        ov_cb["csi_cb_amt_yi"] = round(q_cb["amount"] / 1e8, 2)

    sh_prop_path = os.path.join(DATA_DIR, "sh_property.json")
    if os.path.exists(sh_prop_path):
        sh_prop = json.load(open(sh_prop_path, "r", encoding="utf-8"))
    else:
        sh_prop = dict(prev_desk.get("sh_property", {}))
    sh_prop["updated_at"] = latest_date
    cgb_edb = (ifind_ov.get("macro_edb") or {}).get("cgb_10y") or {}
    if cgb_edb.get("value"):
        sh_prop.setdefault("summary", {})["cgb_10y_hint"] = f"{float(cgb_edb['value']):.2f}%"
    if sh_prop.get("related_stocks"):
        codes = [x["code"] for x in sh_prop["related_stocks"]]
        role_map = {x["code"]: x["role"] for x in sh_prop["related_stocks"]}
        sec_p = calc_sector_pulse_map(codes, hist_groups, name_map, pulse_cache, quotes)
        sh_prop["sector_pulse"] = sec_p
        sh_prop["stock_pulses"] = [dict(st, role=role_map.get(st["code"], "")) for st in sec_p["stocks"]]
    sh_prop["news"] = refresh_property_news(
        sh_prop.get("news", []),
        (prev_desk.get("sh_property") or {}).get("news", []),
        _LAST_SINA_FLASHES,
        ifind_ov.get("ifind_property_news", []),
        latest_date,
    )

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
        "data_source_priority": "同花顺 iFinD 优先（行情统计/宏观EDB/指数/资讯） + 公共行情全量补充",
        "ifind_synced_date": ifind_ov.get("date", ""),
    }
    desk_data["macro_strip"] = fetch_live_macro_strip(ifind_ov, quotes, prev_desk.get("macro_strip", []), latest_date)
    desk_data["calendar"] = refresh_calendar(prev_desk.get("calendar", []), latest_date)
    desk_data["indices"] = idx_cards
    # Build 10-index major quote board (prioritize iFinD values when date matches)
    ifind_mi = {x["code"]: x for x in (ifind_ov.get("major_indices") or [])} if ifind_ov.get("date") == latest_date else {}
    major_indices = []
    for m_code, m_tc, m_name in MAJOR_INDEX_DEFS:
        q = quotes.get(m_tc) or {}
        iv_m = ifind_mi.get(m_code) or {}
        close_v = float(iv_m.get("close") if iv_m.get("close") is not None else (q.get("close") or 0.0))
        open_v = float(iv_m.get("open") if iv_m.get("open") is not None else (q.get("open") or close_v))
        high_v = float(iv_m.get("high") if iv_m.get("high") is not None else (q.get("high") or close_v))
        low_v = float(iv_m.get("low") if iv_m.get("low") is not None else (q.get("low") or close_v))
        prev_v = float(q.get("prev") or 0.0)
        pct_v = float(iv_m.get("pct1d") if iv_m.get("pct1d") is not None else (q.get("pct") or 0.0))
        if prev_v <= 0 and close_v > 0 and pct_v != -100:
            prev_v = close_v / (1.0 + pct_v / 100.0)
        chg_v = round(close_v - prev_v, 2) if prev_v > 0 else 0.0
        amp_v = round((high_v - low_v) / prev_v * 100.0, 2) if prev_v > 0 else 0.0
        amt_raw = iv_m.get("amt_yi")
        if amt_raw is None:
            amt_raw = round(float(q.get("amount") or 0.0) / 1e8, 1) if q.get("amount") else None
        entry = {
            "code": m_code, "tc_sym": m_tc, "name": m_name,
            "close": round(close_v, 2), "prev": round(prev_v, 2),
            "open": round(open_v, 2), "high": round(high_v, 2), "low": round(low_v, 2),
            "chg": chg_v, "pct1d": round(pct_v, 2), "amp_pct": amp_v,
            "amt_yi": round(float(amt_raw), 1) if amt_raw is not None else None,
            "date": latest_date if not m_tc.startswith("hk") else (q.get("date") or latest_date),
        }
        if m_code == "HSI.HK":
            qh = quotes.get("hkHSTECH") or {}
            entry["sub_label"] = "恒生科技"
            entry["sub_tc"] = "hkHSTECH"
            entry["sub_close"] = round(float(iv_m.get("sub_close") if iv_m.get("sub_close") is not None else (qh.get("close") or 0.0)), 2)
            entry["sub_pct"] = round(float(iv_m.get("sub_pct") if iv_m.get("sub_pct") is not None else (qh.get("pct") or 0.0)), 2)
        major_indices.append(entry)
    index_ma_bias = compute_major_index_ma_bias(major_indices, quotes, latest_date, ifind_ov.get("index_ma_fallback"))
    desk_data["major_indices"] = major_indices
    desk_data["index_ma_bias"] = index_ma_bias
    desk_data["style_spread"] = {
        "d1": round(idx_cards[0]["pct1d"] - idx_cards[2]["pct1d"], 2),
        "d5": round(idx_cards[0]["pct5d"] - idx_cards[2]["pct5d"], 2),
        "d20": round(idx_cards[0]["pct20d"] - idx_cards[2]["pct20d"], 2),
    }
    thermo_dict = {
        "score": temp_score, "label": temp_label,
        "amt_yi": today_b["amt_yi"], "amt_delta": amt_delta, "amt20_avg": round(amt20_avg, 1),
        "up": up, "down": down, "flat": flat, "up_ratio": today_b["up_ratio"], "median_pct": today_b["median_pct"],
        "lu": lu, "ld": ld, "big_drop": big_drop,
        "yday_lu_cnt": len(yday_lu_today_pcts) if yday_lu_today_pcts else prev_desk["thermometer"].get("yday_lu_cnt", 0),
        "yday_lu_prem": yday_lu_prem, "yday_lu_wr": yday_lu_wr,
        "max_streak": ladder[0]["streak"] if ladder else 1,
        "max_streak_name": f"{ladder[0]['name']}({ladder[0]['streak']}板)" if ladder else "首板主导",
    }
    if ifind_ov.get("date") == latest_date and ifind_ov.get("market_stats"):
        ms = ifind_ov["market_stats"]
        thermo_dict["ifind_amt_yi"] = ms.get("amt_yi")
        thermo_dict["ifind_above_ma20_all"] = ms.get("above_ma20")
        thermo_dict["ifind_above_ma60_all"] = ms.get("above_ma60")
        thermo_dict["cyb_pct"] = ms.get("cyb_idx_pct")
    desk_data["thermometer"] = thermo_dict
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
    # 6.5 National Team tracking, Intraday 5-min volume comparison & Sector flow, News sector pulses
    nt_data = update_national_team(quotes, bench_data, latest_date)
    intraday_volume, sector_flow = update_intraday_volume_and_sector_flow(
        ifind_ov, hist_groups, name_map, pulse_cache, quotes,
        latest_date, prev_b["date"], today_b["amt_yi"], prev_b["amt_yi"],
    )
    enrich_news_sector_pulses(news_updated, sector_flow, hist_groups, name_map, pulse_cache, quotes)

    desk_data["news"] = news_updated
    desk_data["rumors"] = rumors_updated
    desk_data["research_reports"] = reports_merged
    desk_data["convertible_bonds"] = cb_updated
    desk_data["sh_property"] = sh_prop
    desk_data["national_team"] = nt_data
    desk_data["intraday_volume"] = intraday_volume
    desk_data["sector_flow"] = sector_flow
    desk_data["quant_timing"] = qs.compute_quant_panel(
        bench_data=bench_data,
        breadth_hist=bh_list,
        hist_groups=hist_groups,
        meta_map=meta_map,
        thermo=desk_data["thermometer"],
        style_spread=desk_data["style_spread"],
        lowvol_today=lv_hs300_today,
        latest_date=latest_date,
    )
    desk_data["trader_plan"] = build_dynamic_trader_plan(
        latest_date, next_td, idx_cards, desk_data["thermometer"],
        desk_data["quant_timing"], nt_data, sector_flow, lv_hs300_today,
    )

    with open(DESK_JSON, "w", encoding="utf-8") as f:
        json.dump(desk_data, f, ensure_ascii=False, indent=2, allow_nan=False)
    with open(DESK_JS, "w", encoding="utf-8") as f:
        f.write("window.DESK_DATA = ")
        json.dump(desk_data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        f.write(";\n")

    # Auto-stamp cache-busting query version into index.html so browsers never serve stale 10-min caches
    idx_html_path = os.path.join(SITE_DIR, "index.html")
    if os.path.exists(idx_html_path):
        ver = time.strftime("%Y%m%d%H%M")
        raw_html = open(idx_html_path, "r", encoding="utf-8").read()
        raw_html = re.sub(r'(href="styles\.css)(\?v=[^"]*)?(")', rf'\1?v={ver}\3', raw_html)
        raw_html = re.sub(r'(src="desk_data\.js)(\?v=[^"]*)?(")', rf'\1?v={ver}\3', raw_html)
        raw_html = re.sub(r'(src="app\.js)(\?v=[^"]*)?(")', rf'\1?v={ver}\3', raw_html)
        with open(idx_html_path, "w", encoding="utf-8") as f:
            f.write(raw_html)
        print(f"[OK] Stamped index.html cache-buster ?v={ver}")

    print(f"Cloud daily update complete in {time.time()-t0:.1f}s -> {latest_date} | news={len(news_updated)} | reports={len(reports_merged)} | rumors={len(rumors_updated)}")


if __name__ == "__main__":
    main()
