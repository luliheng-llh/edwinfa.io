"""Quant timing indicators & composite Buy/Hold/Sell signal for ALPHA DESK.
Pure numpy/pandas, shared by cloud_daily_update.py and local backfill runner.
"""
import numpy as np
import pandas as pd


def _ema(arr, n):
    return pd.Series(np.asarray(arr, dtype=np.float64)).ewm(span=n, adjust=False).mean().to_numpy()


def _r(x, d=2):
    try:
        v = float(x)
        return round(v, d) if np.isfinite(v) else 0.0
    except Exception:
        return 0.0


def index_technicals(rows: list, label: str, code: str) -> dict:
    df = pd.DataFrame(rows)
    c = df["close"].astype(float).to_numpy()
    h = df["high"].astype(float).to_numpy()
    l = df["low"].astype(float).to_numpy()
    n = len(c)
    s = pd.Series(c)
    ma5, ma10, ma20, ma60 = (s.rolling(k).mean().to_numpy() for k in (5, 10, 20, 60))

    d = np.diff(c, prepend=c[0])
    au = pd.Series(np.clip(d, 0, None)).ewm(alpha=1 / 14, adjust=False).mean().to_numpy()
    ad = pd.Series(np.clip(-d, 0, None)).ewm(alpha=1 / 14, adjust=False).mean().to_numpy()
    rsi = 100.0 - 100.0 / (1.0 + au / np.where(ad > 1e-12, ad, 1e-12))

    dif = _ema(c, 12) - _ema(c, 26)
    dea = _ema(dif, 9)
    macd_h = 2.0 * (dif - dea)

    low9 = pd.Series(l).rolling(9, min_periods=1).min().to_numpy()
    high9 = pd.Series(h).rolling(9, min_periods=1).max().to_numpy()
    rsv = np.where(high9 - low9 > 1e-9, (c - low9) / (high9 - low9) * 100.0, 50.0)
    k = np.zeros(n); dd = np.zeros(n)
    kv = dv = 50.0
    for i in range(n):
        kv = 2 / 3 * kv + 1 / 3 * rsv[i]
        dv = 2 / 3 * dv + 1 / 3 * kv
        k[i], dd[i] = kv, dv
    j = 3 * k - 2 * dd

    std20 = s.rolling(20).std(ddof=0).to_numpy()
    pct_b = (c - (ma20 - 2 * std20)) / np.where(std20 > 0, 4 * std20, 1.0)
    bw = 4 * std20 / np.where(ma20 > 0, ma20, 1.0) * 100.0

    prev_c = np.concatenate([[c[0]], c[:-1]])
    tr = np.maximum(np.maximum(h - l, np.abs(h - prev_c)), np.abs(l - prev_c))
    atr = pd.Series(tr).ewm(alpha=1 / 14, adjust=False).mean().to_numpy()
    lr = np.diff(np.log(c))
    vol20 = float(np.std(lr[-20:], ddof=1) * np.sqrt(243) * 100.0) if len(lr) >= 20 else 0.0

    macd_state = "金叉" if dif[-1] > dea[-1] and dif[-2] <= dea[-2] else ("死叉" if dif[-1] < dea[-1] and dif[-2] >= dea[-2] else ("多头" if dif[-1] > dea[-1] else "空头"))
    return {
        "code": code, "name": label, "close": _r(c[-1]),
        "ma5": _r(ma5[-1]), "ma10": _r(ma10[-1]), "ma20": _r(ma20[-1]), "ma60": _r(ma60[-1]),
        "ma20_slope": _r((ma20[-1] / ma20[-6] - 1) * 100 if n >= 26 else 0.0),
        "bias20": _r((c[-1] / ma20[-1] - 1) * 100),
        "rsi14": _r(rsi[-1], 1),
        "dif": _r(dif[-1], 2), "dea": _r(dea[-1], 2), "macd_h": _r(macd_h[-1], 2),
        "macd_h_prev": _r(macd_h[-2], 2), "macd_state": macd_state,
        "k": _r(k[-1], 1), "d": _r(dd[-1], 1), "j": _r(j[-1], 1),
        "boll_pb": _r(pct_b[-1] * 100, 1), "boll_bw": _r(bw[-1], 2),
        "atr_pct": _r(atr[-1] / c[-1] * 100, 2), "vol20": _r(vol20, 1),
        "above_ma20": bool(c[-1] >= ma20[-1]), "above_ma60": bool(c[-1] >= ma60[-1]),
    }


def breadth_indicators(bh: list) -> dict:
    A = np.array([x["up"] for x in bh], dtype=np.float64)
    D = np.array([x["down"] for x in bh], dtype=np.float64)
    amt = np.array([x["amt_yi"] for x in bh], dtype=np.float64)
    rana = (A - D) / np.maximum(A + D, 1.0) * 1000.0
    mco = _ema(rana, 19) - _ema(rana, 39)
    msi = np.cumsum(mco)
    adl = np.cumsum(A - D)
    adr1 = A[-1] / max(D[-1], 1.0)
    adr10 = A[-10:].sum() / max(D[-10:].sum(), 1.0)
    amt_ratio = amt[-1] / max(amt[-21:-1].mean() if len(amt) > 21 else amt.mean(), 1.0)
    tail = min(40, len(bh))
    return {
        "adr1": _r(adr1), "adr10": _r(adr10),
        "mco": _r(mco[-1], 1), "mco_prev": _r(mco[-2], 1), "msi": _r(msi[-1], 0),
        "adl_5d_chg": int(adl[-1] - adl[-6]) if len(adl) >= 6 else 0,
        "amt_ratio": _r(amt_ratio),
        "series": {
            "dates": [x["date"] for x in bh[-tail:]],
            "mco": [_r(v, 1) for v in mco[-tail:]],
            "adl": [int(v) for v in adl[-tail:]],
            "amt": [_r(v, 0) for v in amt[-tail:]],
        },
    }


def hs300_ma_breadth(hist_groups: dict, meta_map: dict, ndays: int = 30) -> dict:
    """% of tracked CSI300 constituents above MA20/MA60 + 20d new highs/lows, with 30-day history."""
    per_date = {}
    nh = nl = tot = 0
    for cd, grp in hist_groups.items():
        m = meta_map.get(cd)
        if not m or float(m[3]) <= 0 or len(grp) < 65:
            continue
        c = grp["close"].to_numpy(dtype=np.float64) * grp["back_adjust_factor"].fillna(1.0).to_numpy(dtype=np.float64)
        dates = grp["date"].astype(str).to_numpy()
        s = pd.Series(c)
        ma20 = s.rolling(20).mean().to_numpy()
        ma60 = s.rolling(60).mean().to_numpy()
        for i in range(max(60, len(c) - ndays), len(c)):
            e = per_date.setdefault(dates[i], [0, 0, 0])
            e[0] += 1
            e[1] += int(c[i] >= ma20[i])
            e[2] += int(c[i] >= ma60[i])
        tot += 1
        if c[-1] >= c[-21:-1].max():
            nh += 1
        elif c[-1] <= c[-21:-1].min():
            nl += 1
    ds = sorted(per_date)[-ndays:]
    ser20 = [_r(per_date[d][1] / max(per_date[d][0], 1) * 100, 1) for d in ds]
    ser60 = [_r(per_date[d][2] / max(per_date[d][0], 1) * 100, 1) for d in ds]
    return {
        "count": tot, "pct_ma20": ser20[-1] if ser20 else 0.0, "pct_ma60": ser60[-1] if ser60 else 0.0,
        "pct_ma20_prev5": ser20[-6] if len(ser20) >= 6 else (ser20[0] if ser20 else 0.0),
        "new_high20": nh, "new_low20": nl,
        "series": {"dates": ds, "pct_ma20": ser20, "pct_ma60": ser60},
    }


def compute_quant_panel(bench_data: dict, breadth_hist: list, hist_groups: dict, meta_map: dict,
                        thermo: dict, style_spread: dict, lowvol_today: list, latest_date: str) -> dict:
    idx = [
        index_technicals(bench_data["hs300"], "沪深300", "000300.SH"),
        index_technicals(bench_data["sz50"], "上证50", "000016.SH"),
        index_technicals(bench_data["zz500"], "中证500", "000905.SH"),
    ]
    hs = idx[0]
    br = breadth_indicators(breadth_hist)
    mb = hs300_ma_breadth(hist_groups, meta_map)

    factors = []

    def add(group, name, value, reading, score):
        factors.append({"group": group, "name": name, "value": value, "reading": reading, "score": int(score)})

    # 1 Trend
    if hs["above_ma20"] and hs["above_ma60"] and hs["ma20_slope"] > 0:
        add("趋势", "沪深300 均线结构", f"收{hs['close']} / MA20 {hs['ma20']} / MA60 {hs['ma60']}", "站上MA20与MA60且MA20上行", 2)
    elif hs["above_ma20"]:
        add("趋势", "沪深300 均线结构", f"收{hs['close']} / MA20 {hs['ma20']} / MA60 {hs['ma60']}", "站上MA20，趋势待确认", 1)
    elif hs["above_ma60"]:
        add("趋势", "沪深300 均线结构", f"收{hs['close']} / MA20 {hs['ma20']} / MA60 {hs['ma60']}", "跌破MA20但守住MA60", -1)
    else:
        add("趋势", "沪深300 均线结构", f"收{hs['close']} / MA20 {hs['ma20']} / MA60 {hs['ma60']}", "跌破MA20与MA60，空头结构", -2)
    # 2 MACD
    mh, mhp = hs["macd_h"], hs["macd_h_prev"]
    sc = 2 if mh > 0 and mh >= mhp else (1 if mh > 0 else (0 if mh >= mhp else -2))
    add("趋势", "MACD(12,26,9)", f"DIF {hs['dif']} / DEA {hs['dea']} / 柱 {mh}", f"{hs['macd_state']}，柱体{'放大' if abs(mh) >= abs(mhp) else '收敛'}", sc)
    # 3 RSI
    r = hs["rsi14"]
    sc = -2 if r > 75 else (0 if r > 65 else (1 if r >= 45 else (-1 if r >= 30 else 1)))
    rd = "超买区，警惕回落" if r > 75 else ("偏强接近超买" if r > 65 else ("健康强势区" if r >= 45 else ("偏弱区" if r >= 30 else "超卖区，存在反弹需求")))
    add("动量", "RSI(14)", f"{r}", rd, sc)
    # 4 KDJ
    jv = hs["j"]
    sc = -1 if jv > 100 else (1 if jv < 0 else (1 if hs["k"] > hs["d"] else -1))
    add("动量", "KDJ(9,3,3)", f"K {hs['k']} / D {hs['d']} / J {jv}", "J>100 短线超买" if jv > 100 else ("J<0 超卖" if jv < 0 else ("K上穿D 偏多" if hs["k"] > hs["d"] else "K下穿D 偏空")), sc)
    # 5 Bollinger
    pb = hs["boll_pb"]
    sc = -1 if pb > 100 else (1 if pb < 0 else (1 if pb >= 50 else 0))
    add("动量", "布林带 %B(20,2)", f"%B {pb}% / 带宽 {hs['boll_bw']}%", "突破上轨" if pb > 100 else ("跌破下轨" if pb < 0 else ("中轨上方运行" if pb >= 50 else "中轨下方运行")), sc)
    # 6 McClellan
    mco = br["mco"]
    sc = 2 if 50 < mco <= 150 else (0 if mco > 150 else (1 if mco >= 0 else (-1 if mco >= -50 else -2)))
    add("宽度", "麦克连震荡指标 McClellan", f"{mco}（前值 {br['mco_prev']}）", "过热区" if mco > 150 else ("宽度扩张" if mco > 50 else ("温和偏多" if mco >= 0 else ("宽度收缩" if mco >= -50 else "宽度显著恶化"))), sc)
    # 7 ADR
    a10 = br["adr10"]
    sc = 2 if a10 > 1.3 else (1 if a10 > 1.05 else (0 if a10 >= 0.95 else (-1 if a10 >= 0.8 else -2)))
    add("宽度", "10日涨跌比 ADR", f"当日 {br['adr1']} / 10日 {a10}", "多头占优" if a10 > 1.05 else ("多空均衡" if a10 >= 0.95 else "空头占优"), sc)
    # 8 % above MA20
    p20 = mb["pct_ma20"]
    sc = 0 if p20 > 85 else (2 if p20 > 70 else (1 if p20 >= 50 else (1 if p20 < 15 else (-1 if p20 >= 30 else -2))))
    add("宽度", "沪深300成分股站上MA20占比", f"{p20}%（5日前 {mb['pct_ma20_prev5']}%） / MA60 {mb['pct_ma60']}%", "极度普涨，过热" if p20 > 85 else ("多数个股走强" if p20 >= 50 else ("极度超卖" if p20 < 15 else "多数个股走弱")), sc)
    # 9 New highs/lows
    nh, nl = mb["new_high20"], mb["new_low20"]
    sc = 1 if nh > nl * 1.5 and nh >= 10 else (-1 if nl > nh * 1.5 and nl >= 10 else 0)
    add("宽度", "沪深300 20日新高/新低", f"新高 {nh} / 新低 {nl}", "新高主导" if sc > 0 else ("新低主导" if sc < 0 else "新高新低均衡"), sc)
    # 10 Volume
    ar = br["amt_ratio"]
    upr = thermo.get("up_ratio", 50)
    sc = 2 if ar > 1.15 and upr > 55 else (1 if ar >= 1.0 and upr > 50 else (-1 if ar > 1.15 and upr < 40 else (0 if ar >= 0.8 else -1)))
    add("量能", "成交额 / 20日均额", f"{thermo.get('amt_yi', 0):.0f}亿 / 量比 {ar}", "放量上涨" if sc == 2 else ("温和放量" if sc == 1 else ("放量下跌" if ar > 1.15 and upr < 40 else ("缩量" if ar < 0.8 else "量能平稳"))), sc)
    # 11 Limit-up premium
    pr = thermo.get("yday_lu_prem", 0.0)
    sc = 2 if pr > 2 else (1 if pr > 0.5 else (0 if pr >= -1 else -2))
    add("情绪", "昨日涨停今日溢价", f"{pr:+.2f}%（胜率 {thermo.get('yday_lu_wr', 0)}%）", "短线赚钱效应强" if pr > 2 else ("赚钱效应尚可" if pr > 0.5 else ("赚钱效应一般" if pr >= -1 else "亏钱效应明显")), sc)
    # 12 LU/LD ratio
    lu, ld = thermo.get("lu", 0), thermo.get("ld", 0)
    ratio = lu / max(lu + ld, 1)
    sc = 1 if ratio > 0.8 and lu >= 50 else (0 if ratio >= 0.6 else (-1 if ratio >= 0.45 else -2))
    add("情绪", "涨停/跌停结构", f"涨停 {lu} / 跌停 {ld} / 最高 {thermo.get('max_streak', 1)} 板", "涨停主导" if ratio > 0.8 else ("偏多" if ratio >= 0.6 else "跌停压力大"), sc)
    # 13 Volatility
    v = hs["vol20"]
    sc = 1 if v < 14 else (0 if v <= 22 else -1)
    add("风险", "沪深300 20日年化波动率", f"{v}% / ATR {hs['atr_pct']}%", "低波稳定" if v < 14 else ("正常波动" if v <= 22 else "高波动，降低仓位"), sc)

    total = sum(f["score"] for f in factors)
    max_abs = 2 * len(factors)
    score = int(round((total + max_abs) / (2 * max_abs) * 100))
    overheat = r > 78 or thermo.get("score", 0) >= 85 or mco > 150 or p20 > 88
    oversold = r < 28 and p20 < 20

    if overheat:
        action, level, pos = "短线过热 · 持股不追高，分批止盈", "hot", "50%–65%"
    elif oversold and score < 45:
        action, level, pos = "极度超卖 · 左侧分批试探买入", "buy", "30%–45%"
    elif score >= 65:
        action, level, pos = "偏多 · 买入 / 加仓", "buy", "70%–85%"
    elif score >= 52:
        action, level, pos = "中性偏多 · 持有，逢回踩低吸", "hold_bull", "55%–70%"
    elif score >= 40:
        action, level, pos = "中性偏空 · 减仓观望，只做低波防御", "hold_bear", "35%–50%"
    else:
        action, level, pos = "偏空 · 卖出 / 降低仓位", "sell", "15%–30%"

    bulls = sorted([f for f in factors if f["score"] > 0], key=lambda x: -x["score"])[:3]
    bears = sorted([f for f in factors if f["score"] < 0], key=lambda x: x["score"])[:3]
    summary = (
        f"{latest_date} 收盘后 13 项量化因子合计 {total:+d} 分（满分 ±{max_abs}），综合得分 {score}/100。"
        + (f" 偏多因素：{'、'.join(f['name'] + '（' + f['reading'] + '）' for f in bulls)}。" if bulls else "")
        + (f" 偏空因素：{'、'.join(f['name'] + '（' + f['reading'] + '）' for f in bears)}。" if bears else "")
    )
    buy_list = [f"{x['name']}({x['code'][3:]})" for x in (lowvol_today or [])[:5]]
    if level in ("buy", "hold_bull"):
        plan = [
            f"次日开盘：优先关注低波慢牛·沪深300信号股 {('、'.join(buy_list)) if buy_list else '（今日无信号，等待）'}，T+1开盘分批建仓，高开>3%不追。",
            "仓位：按建议区间执行，单只不超过20%，新增仓位分2–3笔完成。",
            "风控：个股收盘跌破成本-8%次日开盘止损；指数跌破MA20则仓位下调一档。",
        ]
    elif level == "hot":
        plan = [
            "次日开盘：不追高开板块，持仓中短线涨幅>15%的个股分批止盈1/3。",
            "仓位：维持中等仓位，等待RSI与麦克连指标回落后再加仓。",
            "风控：若放量长阴吞没前3日涨幅，立即减至40%以下。",
        ]
    elif level == "hold_bear":
        plan = [
            "次日开盘：暂停新开高弹性仓位，仅保留沪深300低波红利底仓。",
            "仓位：反弹至MA20附近减仓，降低至建议区间。",
            "风控：等待麦克连指标重新上穿0轴、站上MA20占比回到50%以上再恢复进攻。",
        ]
    else:
        plan = [
            "次日开盘：反弹减仓，优先卖出跌破MA60且资金持续流出的个股。",
            "仓位：降至建议区间，剩余仓位集中在高股息低波动权重。",
            "风控：不抄底、不补仓，待宽度指标出现底背离（指数新低而新低家数减少）再考虑左侧。",
        ]
    if oversold:
        plan[0] = "次日开盘：市场极度超卖，可用10%–15%仓位分批试探沪深300低波权重，严格止损。"

    return {
        "date": latest_date, "score": score, "total": total, "max_abs": max_abs,
        "action": action, "level": level, "position": pos,
        "summary": summary, "plan": plan, "factors": factors,
        "indices": idx, "breadth": br, "ma_breadth": mb,
        "disclaimer": "本信号由公开行情数据按固定规则自动计算，仅供量化研究与复盘参考，不构成任何投资建议。",
    }
