/* ALPHA DESK · 交易员晨盘决策台 Frontend Logic (Zero external dependencies, file:// safe) */
(function () {
  const D = window.DESK_DATA;
  if (!D) {
    document.body.innerHTML = "<div style='padding:40px;color:#fff'>未找到 desk_data.js，请先运行 <code>python build_desk.py</code></div>";
    return;
  }

  const LS_CUSTOM_NEWS = "alphadesk_custom_news_v2";
  const LS_CUSTOM_RUMORS = "alphadesk_custom_rumors_v1";
  const LS_CHECKLIST = "alphadesk_checklist_" + D.meta.next_trade_date;
  const LS_NOTES = "alphadesk_notes_v1";
  const LS_WATCHLIST = "alphadesk_watchlist_v1";
  const LS_COLOR_MODE = "alphadesk_us_colors";
  const LS_SIDE_COLLAPSED = "alphadesk_side_collapsed";

  let usColors = localStorage.getItem(LS_COLOR_MODE) === "1";
  let curOvHmMode = "pct";
  let curBrHmMode = "pct";
  function applyColorMode() {
    document.body.classList.toggle("us-colors", usColors);
    const btn = document.getElementById("btnColorMode");
    if (btn) btn.textContent = usColors ? "绿涨红跌" : "红涨绿跌";
  }
  applyColorMode();

  function roundTopRect(ctx, x, y, w, h, r) {
    if (h <= 0 || w <= 0) return;
    const rad = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  }

  function drawCrosshair(ctx, x, yTop, yBot) {
    ctx.save();
    ctx.strokeStyle = "rgba(186,230,253,0.42)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, yTop);
    ctx.lineTo(x, yBot);
    ctx.stroke();
    ctx.restore();
  }

  function biasCellHtml(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return `<span class="c-muted">—</span>`;
    const v = Number(val);
    const intensity = Math.min(0.42, Math.max(0.06, Math.abs(v) / 14 * 0.42));
    const isUp = v > 0;
    const upRgb = usColors ? "16,185,129" : "244,63,94";
    const dnRgb = usColors ? "244,63,94" : "16,185,129";
    const rgb = isUp ? upRgb : (v < 0 ? dnRgb : "148,163,184");
    const col = isUp ? "var(--up)" : (v < 0 ? "var(--down)" : "var(--muted)");
    return `<span class="bias-cell" style="background:rgba(${rgb},${intensity.toFixed(2)});color:${col};">${v > 0 ? "+" : ""}${v.toFixed(2)}%</span>`;
  }

  function maRegimeTag(label) {
    if (!label) return "";
    const cls = label.includes("多头") || label.includes("偏强") ? "ma-bull"
      : (label.includes("空头") || label.includes("弱势") || label.includes("超卖") ? "ma-bear"
      : (label.includes("偏热") ? "ma-neu" : "ma-acc"));
    return `<span class="ma-tag ${cls}">${label}</span>`;
  }

  function dbarTd(textHtml, val, maxVal, colorKind) {
    const pct = maxVal > 0 ? Math.min(96, Math.max(4, Math.abs(Number(val || 0)) / maxVal * 96)) : 0;
    return `<td class="dbar-cell"><div class="dbar-bg ${colorKind}" style="width:${pct.toFixed(1)}%"></div><span class="dbar-val">${textHtml}</span></td>`;
  }

  function cssVar(name) {
    return getComputedStyle(document.body).getPropertyValue(name).trim();
  }

  function fmtPct(v, dec = 2) {
    const num = Number(v || 0);
    const s = (num > 0 ? "+" : "") + num.toFixed(dec) + "%";
    const cls = num > 0 ? "c-up" : (num < 0 ? "c-down" : "c-muted");
    return `<span class="${cls}">${s}</span>`;
  }

  function fmtFlow(v) {
    const num = Number(v || 0);
    const s = (num > 0 ? "+" : "") + num.toFixed(2) + "亿";
    const cls = num > 0 ? "c-up" : (num < 0 ? "c-down" : "c-muted");
    return `<span class="${cls}">${s}</span>`;
  }

  function starsHtml(n) {
    const k = Math.max(0, Math.min(5, Number(n || 3)));
    return `<span class="stars" title="影响强度 ${k}/5">${"★".repeat(k)}${"☆".repeat(5 - k)}</span>`;
  }

  function impactClass(imp) {
    if (imp.includes("利好") || imp.includes("偏多")) return { card: "imp-bull", tag: "tag-bull" };
    if (imp.includes("利空") || imp.includes("偏空")) return { card: "imp-bear", tag: "tag-bear" };
    return { card: "imp-neu", tag: "tag-neu" };
  }

  // Crisp inline SVG Sparkline for 15-day sector trend (HiDPI sharp, zero resize bugs)
  function sparkSvg(arr, w = 152, h = 44) {
    if (!arr || arr.length < 2) {
      return `<div style="font-size:11px;color:var(--muted);padding:12px 0;">暂无走势数据</div>`;
    }
    const minV = Math.min(0, ...arr);
    const maxV = Math.max(0, ...arr);
    const rng = (maxV - minV) || 1;
    const pad = 4;
    const xOf = i => pad + (i / (arr.length - 1)) * (w - pad * 2);
    const yOf = v => pad + (1 - (v - minV) / rng) * (h - pad * 2);
    const pts = arr.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
    const lastV = arr[arr.length - 1];
    const col = lastV >= 0 ? cssVar("--up") : cssVar("--down");
    const y0 = yOf(0).toFixed(1);
    const area = `${xOf(0).toFixed(1)},${y0} ${pts} ${xOf(arr.length - 1).toFixed(1)},${y0}`;
    return `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block;margin:0 auto;">
        <line x1="${pad}" y1="${y0}" x2="${w - pad}" y2="${y0}" stroke="rgba(148,163,184,0.32)" stroke-dasharray="3,2" stroke-width="1"/>
        <polygon points="${area}" fill="${col}" fill-opacity="0.14"/>
        <polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${xOf(arr.length - 1).toFixed(1)}" cy="${yOf(lastV).toFixed(1)}" r="2.6" fill="${col}"/>
      </svg>
    `;
  }

  // HiDPI-safe canvas helper
  function prepCanvas(canvas) {
    if (!canvas) return null;
    if (!canvas.dataset.h) canvas.dataset.h = canvas.getAttribute("height") || "240";
    const cssH = parseInt(canvas.dataset.h, 10);
    const parentW = canvas.parentElement ? canvas.parentElement.clientWidth : 0;
    if (parentW < 40) return null;
    const cssW = Math.floor(parentW);
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      canvas.style.width = cssW + "px";
      canvas.style.height = cssH + "px";
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    return { ctx, w: cssW, h: cssH };
  }

  // Header & Macro Strip
  const srcTag = D.meta.data_source_priority ? " · 数据源：同花顺 iFinD 优先" : "";
  document.getElementById("headerMeta").textContent =
    `最新收盘：${D.meta.latest_trade_date}（全A ${D.meta.stock_universe_count} 只真实数据） · 备战交易日：${D.meta.next_trade_date}${srcTag}`;

  function renderMacroStrip() {
    const biasColor = { bullish: "c-up", bearish: "c-down", hawkish: "c-neu", neutral: "c-acc" };
    const el = document.getElementById("macroStrip");
    if (!el) return;
    el.innerHTML = D.macro_strip.map(m => `
      <div class="macro-item" title="${m.name}：${m.value} (${m.delta}) · ${m.note}（出处：${m.source}）">
        <span class="m-name">${m.name}</span>
        <span class="m-val ${biasColor[m.bias] || ''}">${m.value}</span>
        <span class="m-delta">${(m.delta || "").split(" ")[0]}</span>
      </div>
    `).join("");
  }
  renderMacroStrip();

  // Overview 3-Column Command Hero
  function renderCommandHero() {
    const el = document.getElementById("ovCommandHero");
    if (!el) return;
    const th = D.thermometer || {};
    const sp = D.style_spread || {};
    const qt = D.quant_timing || {};
    const nt = (D.national_team && D.national_team.summary) || {};
    const iv = D.intraday_volume || {};
    const tot = Math.max(1, (th.up || 0) + (th.flat || 0) + (th.down || 0));
    const upW = ((th.up || 0) / tot * 100).toFixed(1);
    const flW = ((th.flat || 0) / tot * 100).toFixed(1);
    const dnW = ((th.down || 0) / tot * 100).toFixed(1);
    const tCls = th.score >= 55 ? "c-up" : (th.score < 40 ? "c-down" : "c-neu");
    const qCls = qt.level === "buy" ? "ch-buy" : (qt.level === "sell" ? "ch-sell" : "");
    const qScoreCls = qt.score >= 65 ? "c-up" : (qt.score < 40 ? "c-down" : "c-acc");
    const sDelta = iv.sync_delta_yi !== undefined ? iv.sync_delta_yi : (iv.delta_yi || 0);
    const sToday = iv.sync_today_yi !== undefined ? iv.sync_today_yi : (th.amt_yi || 0);
    const ntDay = Number(nt.today_est_flow_yi || 0);

    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-top"><span>市场情绪温度计 · ${D.meta.latest_trade_date}</span><span class="gauge-lbl" style="margin:0;">${th.label || ""}</span></div>
        <div class="ch-main">
          <div class="ch-score ${tCls}">${th.score || 0}<span style="font-size:13px;color:var(--muted);font-weight:500;"> /100</span></div>
          <div style="font-size:11.5px;color:var(--text2);text-align:right;">涨 <b class="c-up">${th.up || 0}</b> / 跌 <b class="c-down">${th.down || 0}</b> · 中位 ${fmtPct(th.median_pct || 0)}</div>
        </div>
        <div class="breadth-bar"><div class="b-up" style="width:${upW}%"></div><div class="b-flat" style="width:${flW}%"></div><div class="b-down" style="width:${dnW}%"></div></div>
        <div class="ch-kpis">
          <div class="ch-k"><div class="ck">全A成交额</div><div class="cv">${Number(th.amt_yi || 0).toFixed(0)}亿</div></div>
          <div class="ch-k"><div class="ck">涨停 / 跌停</div><div class="cv"><span class="c-up">${th.lu || 0}</span>/<span class="c-down">${th.ld || 0}</span></div></div>
          <div class="ch-k"><div class="ck">昨涨停溢价</div><div class="cv">${fmtPct(th.yday_lu_prem || 0, 1)}</div></div>
        </div>
      </div>

      <div class="ch-card ${qCls}">
        <div class="ch-top"><span>量化多空择时指令</span><span>基准 ${qt.date || D.meta.latest_trade_date}</span></div>
        <div class="ch-main">
          <div class="ch-score ${qScoreCls}">${qt.score ?? "—"}<span style="font-size:13px;color:var(--muted);font-weight:500;"> /100</span></div>
          <span class="qt-badge" style="font-size:12px;padding:3px 9px;">${qt.action || "中性观察"}</span>
        </div>
        <div class="ch-kpis">
          <div class="ch-k"><div class="ck">建议仓位</div><div class="cv c-acc">${qt.position || "—"}</div></div>
          <div class="ch-k"><div class="ck">因子净分</div><div class="cv">${qt.total >= 0 ? "+" : ""}${qt.total ?? 0}/${qt.max_abs ?? 26}</div></div>
          <div class="ch-k"><div class="ck">低波300信号</div><div class="cv c-acc">${(D.radars && D.radars.lowvol_hs300_today ? D.radars.lowvol_hs300_today.length : 0)}只</div></div>
        </div>
        <div class="ch-foot">
          <span>大小盘剪刀差(50-500) 5日 ${fmtPct(sp.d5 || 0, 1)}</span>
          <button class="ch-link" onclick="document.querySelector('[data-view=radar]').click()">量化详情 →</button>
        </div>
      </div>

      <div class="ch-card ch-nt">
        <div class="ch-top"><span>国家队与量能脉冲</span><span>连板高度 <b class="c-up">${th.max_streak || 1}板</b></span></div>
        <div class="ch-main">
          <div class="ch-score c-neu">${nt.est_position_pct !== undefined ? nt.est_position_pct + "%" : "—"}<span style="font-size:11.5px;color:var(--muted);font-weight:500;margin-left:5px;">估算仓位</span></div>
          <div style="font-size:12px;font-weight:700;">今日 ${ntDay >= 0 ? `<span class="c-up">+${ntDay.toFixed(1)}亿</span>` : `<span class="c-down">${ntDay.toFixed(1)}亿</span>`}</div>
        </div>
        <div class="ch-kpis">
          <div class="ch-k"><div class="ck">两市同期成交</div><div class="cv">${Number(sToday).toFixed(0)}亿</div></div>
          <div class="ch-k"><div class="ck">较前日增减</div><div class="cv ${sDelta >= 0 ? 'c-up' : 'c-down'}">${sDelta >= 0 ? '+' : ''}${Number(sDelta).toFixed(0)}亿</div></div>
          <div class="ch-k"><div class="ck">12月累计净流</div><div class="cv">${Number(nt.mtd_est_flow_yi || 0) >= 0 ? '+' : ''}${Number(nt.mtd_est_flow_yi || 0).toFixed(0)}亿</div></div>
        </div>
        <div class="ch-foot">
          <span>最高标：${th.max_streak_name || "首板主导"}</span>
          <button class="ch-link" onclick="document.querySelector('[data-view=national]').click()">国家队追踪 →</button>
        </div>
      </div>
    `;
  }

  // Overview 10-Index Live Major Quote Board + 11-Index MA BIAS Matrix
  function renderMajorIndices() {
    const el = document.getElementById("ovMajorIndices");
    if (!el || !D.major_indices || !D.major_indices.length) return;
    const subEl = document.getElementById("ovMajorIdxSub");
    if (subEl) {
      const dt = (D.major_indices[0] && D.major_indices[0].date) || D.meta.latest_trade_date;
      subEl.textContent = `日期：${dt} · 覆盖A股核心宽基与港股风向标，支持盘中30秒实时直连刷新与11大指数 MA5–120 偏离率矩阵。`;
    }
    el.innerHTML = D.major_indices.map(ix => {
      const p = Number(ix.pct1d || 0);
      const cls = p > 0 ? "is-up" : (p < 0 ? "is-down" : "");
      const pxCls = p > 0 ? "c-up" : (p < 0 ? "c-down" : "");
      const chg = Number(ix.chg || 0);
      const chgTxt = `${chg > 0 ? "+" : ""}${chg.toFixed(2)}`;
      const footRight = ix.amt_yi !== null && ix.amt_yi !== undefined
        ? `额 ${Number(ix.amt_yi).toFixed(0)}亿`
        : `振幅 ${Number(ix.amp_pct || 0).toFixed(2)}%`;
      const biasLine = (ix.bias20 !== null && ix.bias20 !== undefined)
        ? `<div class="midx-hk"><span>BIAS20 ${fmtPct(ix.bias20, 2)}</span>${maRegimeTag(ix.ma_regime)}</div>`
        : "";
      const hkSub = ix.sub_label
        ? `<div class="midx-hk"><span>${ix.sub_label} ${Number(ix.sub_close || 0).toFixed(2)}</span><span>${fmtPct(ix.sub_pct || 0)}</span></div>`
        : "";
      return `
        <div class="midx-card ${cls}" style="cursor:pointer;" title="点击切换查看11大指数均线偏离率矩阵">
          <div class="midx-top"><span>${ix.name}</span><span class="mc">${ix.code}</span></div>
          <div class="midx-main">
            <span class="midx-px ${pxCls}">${Number(ix.close || 0).toFixed(2)}</span>
            <span class="midx-pct">${fmtPct(p)}</span>
          </div>
          <div class="midx-sub">
            <span class="${pxCls}">${chgTxt}</span>
            <span>${footRight}</span>
          </div>
          <div class="midx-sub">
            <span>高 ${Number(ix.high || 0).toFixed(1)}</span>
            <span>低 ${Number(ix.low || 0).toFixed(1)}</span>
          </div>
          ${biasLine}
          ${hkSub}
        </div>
      `;
    }).join("");
    el.querySelectorAll(".midx-card").forEach(c => {
      c.onclick = () => {
        const b = document.querySelector('#ovIdxModeTabs [data-mode="bias"]');
        if (b) b.click();
      };
    });

    const mBody = document.querySelector("#tblIndexMaBias tbody");
    const mRows = D.index_ma_bias || D.major_indices || [];
    if (mBody && mRows.length) {
      mBody.innerHTML = mRows.map(r => `
        <tr>
          <td><b>${r.name}</b> <span class="c-muted" style="font-size:11px;">${r.code}</span></td>
          <td><b>${Number(r.close || 0).toFixed(2)}</b></td>
          <td>${fmtPct(r.pct1d || 0)}</td>
          <td>${fmtPct(r.pct5d || 0)}</td>
          <td>${fmtPct(r.pct20d || 0)}</td>
          <td>${biasCellHtml(r.bias5)}</td>
          <td>${biasCellHtml(r.bias10)}</td>
          <td>${biasCellHtml(r.bias20)}</td>
          <td>${biasCellHtml(r.bias60)}</td>
          <td>${biasCellHtml(r.bias120)}</td>
          <td>${maRegimeTag(r.ma_regime || "—")}</td>
        </tr>
      `).join("");
    }
  }

  // Indices & Thermometer
  function renderIndicesAndThermo() {
    const idxHtml = D.indices.map(ix => `
      <div class="idx-card">
        <div class="ic-top"><span>${ix.name}</span><span>${ix.code}</span></div>
        <div class="ic-main">
          <span class="ic-price">${ix.close.toFixed(2)}</span>
          <span class="ic-pct">${fmtPct(ix.pct1d)}</span>
        </div>
        <div class="ic-foot">
          <span>5日 ${fmtPct(ix.pct5d, 1)}</span>
          <span>20日 ${fmtPct(ix.pct20d, 1)}</span>
          <span>${ix.above_ma20 ? '<span class="c-up">站上MA20</span>' : '<span class="c-down">跌破MA20</span>'}</span>
        </div>
      </div>
    `).join("");
    const ovIdxEl = document.getElementById("ovIndices");
    const brIdxEl = document.getElementById("brIndices");
    if (ovIdxEl) ovIdxEl.innerHTML = idxHtml;
    if (brIdxEl) brIdxEl.innerHTML = idxHtml;

    const th = D.thermometer;
    const sp = D.style_spread;
    const tot = th.up + th.flat + th.down;
    const upW = (th.up / tot * 100).toFixed(1);
    const flW = (th.flat / tot * 100).toFixed(1);
    const dnW = (th.down / tot * 100).toFixed(1);

    const thermoHtml = `
      <div class="thermo-box">
        <div class="gauge-wrap">
          <div class="gauge-num ${th.score >= 55 ? 'c-up' : (th.score < 40 ? 'c-down' : 'c-neu')}">${th.score}<span style="font-size:14px;color:var(--muted)">/100</span></div>
          <div class="gauge-lbl">${th.label}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:6px;">大小盘剪刀差(50-500)<br/>今日 ${fmtPct(sp.d1)} · 5日 ${fmtPct(sp.d5)}</div>
        </div>
        <div>
          <div class="stat-mini-grid">
            <div class="stat-mini"><div class="k">全A成交额</div><div class="v">${th.amt_yi.toFixed(0)}亿</div><div class="s">较前日 ${th.amt_delta >= 0 ? '+' : ''}${th.amt_delta}亿 / 20日均${th.amt20_avg.toFixed(0)}</div></div>
            <div class="stat-mini"><div class="k">涨跌家数 / 中位数</div><div class="v"><span class="c-up">${th.up}</span> / <span class="c-down">${th.down}</span></div><div class="s">中位数 ${fmtPct(th.median_pct)} · 涨比 ${th.up_ratio}%</div></div>
            <div class="stat-mini"><div class="k">涨停 / 跌停 / 大面</div><div class="v"><span class="c-up">${th.lu}</span> / <span class="c-down">${th.ld}</span> / ${th.big_drop}</div><div class="s">大面=跌幅≥7%</div></div>
            <div class="stat-mini"><div class="k">昨日涨停今日溢价</div><div class="v">${fmtPct(th.yday_lu_prem)}</div><div class="s">共${th.yday_lu_cnt}只 · 胜率 ${th.yday_lu_wr}%</div></div>
            <div class="stat-mini"><div class="k">短线连板高度</div><div class="v c-up">${th.max_streak} 连板</div><div class="s">${th.max_streak_name}</div></div>
            <div class="stat-mini"><div class="k">低波慢牛雷达信号</div><div class="v c-acc">${D.radars.lowvol_hs300_today.length} 只(300)</div><div class="s">全A ${D.radars.lowvol_all_today_cnt} 只 · 300超跌 ${D.radars.jdip_hs300_today.length} 只</div></div>
          </div>
          <div class="breadth-bar">
            <div class="b-up" style="width:${upW}%"></div>
            <div class="b-flat" style="width:${flW}%"></div>
            <div class="b-down" style="width:${dnW}%"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);">
            <span>上涨 ${th.up} 家 (${upW}%)</span><span>平盘 ${th.flat}</span><span>下跌 ${th.down} 家 (${dnW}%)</span>
          </div>
        </div>
      </div>
    `;
    const ovThEl = document.getElementById("ovThermo");
    const brThEl = document.getElementById("brThermo");
    if (ovThEl) ovThEl.innerHTML = thermoHtml;
    if (brThEl) brThEl.innerHTML = thermoHtml;
  }

  // Regime Banner
  function renderRegime() {
    const p = D.trader_plan;
    const html = `
      <div class="regime-box">
        <div class="r-title"><span>🎯 交易员核心研判：${p.regime_title}</span><span class="r-pos">${p.position_advice}</span></div>
        <p>${p.core_thesis}</p>
      </div>
    `;
    document.getElementById("ovRegime").innerHTML = html;
    document.getElementById("planRegime").innerHTML = html;
  }
  renderRegime();

  // ==================== NEWS (Strict 6 sources, Direct Article URLs, Event Date Primary) ====================
  function getAllNews() {
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_NEWS) || "[]"); } catch (e) {}
    return [...custom, ...D.news].sort((a, b) => (b.event_date || "").localeCompare(a.event_date || ""));
  }

  const newsState = { q: "", source: "", cat: "", impact: "", minStar: 0, sector: "" };

  function renderNewsCard(item, showDelete) {
    const ic = impactClass(item.impact);
    const secHtml = (item.sectors || []).map(s =>
      `<span class="sec-pill ${newsState.sector === s ? 'active' : ''}" data-sector="${s}">#${s}</span>`
    ).join("");
    const rptNote = (item.report_date && item.report_date !== item.event_date)
      ? `<span class="rpt-date">（媒体报道 ${item.report_date}）</span>` : "";
    const srcLink = item.source_url
      ? `<a class="src-link" href="${item.source_url}" target="_blank" rel="noopener">直达【${item.source_name}】新闻原文 ↗</a>`
      : `<span class="c-muted">出处：${item.source_name}</span>`;
    const delBtn = showDelete
      ? `<button class="chip-btn" style="padding:2px 7px;font-size:11px;" data-del-news="${item.id}">删除</button>`
      : "";
    const secPerfHtml = (item.sector_pulses && item.sector_pulses.length)
      ? `<div class="nc-sec-perf">${item.sector_pulses.map(sp => `
          <span class="nc-sp-chip">
            <b class="sn">${sp.name}</b>
            <span>当日 ${fmtPct(sp.pct1d)}</span>
            <span>5日 ${fmtPct(sp.pct5d)}</span>
            <span>20日 ${fmtPct(sp.pct20d)}</span>
          </span>`).join("")}</div>`
      : "";
    return `
      <div class="news-card ${ic.card}">
        <div class="nc-top">
          <div class="nc-badges">
            <span class="evt-date">📅 事件发生：${item.event_date || item.time}</span>
            ${rptNote}
            <span class="tag tag-cat">${item.category}</span>
            <span class="tag ${ic.tag}">${item.impact}</span>
            <span class="tag tag-hor">${item.horizon || "交易催化"}</span>
            ${starsHtml(item.impact_score || 3)}
          </div>
          <div style="display:flex;align-items:center;gap:8px;">${delBtn}</div>
        </div>
        <h3 class="nc-title">${item.title}</h3>
        <p class="nc-summary">${item.summary}</p>
        ${secPerfHtml}
        <div class="nc-interp">
          <div class="lbl">💡 交易员深度解读</div>
          <p>${item.interpretation}</p>
        </div>
        <div class="nc-meta-grid">
          <div class="nc-subbox"><b>🔗 影响传导路径</b>${item.transmission || "—"}</div>
          <div class="nc-subbox"><b>👀 盘面盯盘观察点</b>${item.watchpoints || "—"}</div>
        </div>
        <div class="nc-foot">
          <div class="sec-pills">${secHtml}</div>
          <div>${srcLink}</div>
        </div>
      </div>
    `;
  }

  function populateNewsCategories() {
    const cats = [...new Set(getAllNews().map(n => n.category))];
    const sel = document.getElementById("nfCat");
    const cur = sel.value;
    sel.innerHTML = `<option value="">全部分类</option>` + cats.map(c => `<option value="${c}">${c}</option>`).join("");
    sel.value = cur;
  }

  function renderNewsViews() {
    const all = getAllNews();
    // Overview: latest 5 by event_date + high impact
    const top5 = [...all].sort((a, b) => (b.event_date || "").localeCompare(a.event_date || "") || (b.impact_score - a.impact_score)).slice(0, 5);
    document.getElementById("ovNews").innerHTML = top5.map(n => renderNewsCard(n, false)).join("");

    const filtered = all.filter(n => {
      if (newsState.source && n.source_name !== newsState.source) return false;
      if (newsState.cat && n.category !== newsState.cat) return false;
      if (newsState.impact) {
        if (newsState.impact === "利好" && !(n.impact.includes("利好") || n.impact.includes("偏多"))) return false;
        if (newsState.impact === "利空" && !(n.impact.includes("利空") || n.impact.includes("偏空"))) return false;
        if (newsState.impact === "中性" && !n.impact.includes("中性")) return false;
      }
      if (newsState.minStar && (n.impact_score || 0) < newsState.minStar) return false;
      if (newsState.sector && !(n.sectors || []).includes(newsState.sector)) return false;
      if (newsState.q) {
        const hay = `${n.title} ${n.summary} ${n.interpretation} ${(n.sectors || []).join(" ")} ${n.source_name}`.toLowerCase();
        if (!hay.includes(newsState.q.toLowerCase())) return false;
      }
      return true;
    });

    document.getElementById("nfCount").textContent = `显示 ${filtered.length} / ${all.length} 条（按事件发生日倒序）` +
      (newsState.sector ? ` · 板块 #${newsState.sector}` : "");
    document.getElementById("btnClearSec").style.display = newsState.sector ? "inline-block" : "none";
    document.getElementById("fullNewsList").innerHTML = filtered.length
      ? filtered.map(n => renderNewsCard(n, String(n.id).startsWith("USR"))).join("")
      : `<div style="padding:30px;text-align:center;color:var(--muted)">没有匹配的新闻情报。</div>`;

    document.querySelectorAll(".sec-pill[data-sector]").forEach(el => {
      el.onclick = () => {
        const s = el.dataset.sector;
        newsState.sector = (newsState.sector === s) ? "" : s;
        switchView("news");
        renderNewsViews();
      };
    });
    document.querySelectorAll("[data-del-news]").forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.delNews;
        let custom = [];
        try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_NEWS) || "[]"); } catch (e) {}
        custom = custom.filter(x => x.id !== id);
        localStorage.setItem(LS_CUSTOM_NEWS, JSON.stringify(custom));
        populateNewsCategories();
        renderNewsViews();
      };
    });
  }

  // ==================== RUMORS (小作文收集) ====================
  function getAllRumors() {
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_RUMORS) || "[]"); } catch (e) {}
    return [...custom, ...(D.rumors || [])].sort((a, b) => (b.first_seen_ts || "").localeCompare(a.first_seen_ts || ""));
  }

  const rumorState = { q: "", tier: "" };

  function credColor(score) {
    if (score >= 70) return "#22c55e";
    if (score >= 30) return "#f59e0b";
    return "#ef4444";
  }

  function renderRumors() {
    const all = getAllRumors();
    const nTrue = all.filter(r => r.credibility_tier === "true").length;
    const nPart = all.filter(r => r.credibility_tier === "partial").length;
    const nFalse = all.filter(r => r.credibility_tier === "false").length;

    document.getElementById("rumorSummary").innerHTML = `
      <span class="sum-pill">收录小作文<b>${all.length} 条</b></span>
      <span class="sum-pill">已证实 / 高可信<b style="color:#22c55e">${nTrue} 条</b></span>
      <span class="sum-pill">部分失实 / 待验<b style="color:#f59e0b">${nPart} 条</b></span>
      <span class="sum-pill">已证伪 / 夸大造谣<b style="color:#ef4444">${nFalse} 条</b></span>
    `;

    // Overview compact rumors
    document.getElementById("ovRumorsCompact").innerHTML = all.slice(0, 4).map(r => {
      const sp = r.sector_pulse || {};
      const col = credColor(r.credibility_score);
      return `
        <div style="padding:9px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
            <span class="ts-pill">⏱ ${r.first_seen_ts}</span>
            <span style="font-size:11.5px;font-weight:700;color:${col};">${r.credibility_label} (${r.credibility_score}%)</span>
          </div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">${r.rumor_title}</div>
          <div style="font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
            <span>板块：<b>${r.sector_name}</b>（5日 ${fmtPct(sp.pct5d, 1)} · 资金 ${fmtFlow(sp.flow5d_yi)}）</span>
            ${r.source_url ? `<a href="${r.source_url}" target="_blank" rel="noopener">${r.source_name}原文 ↗</a>` : ""}
          </div>
        </div>
      `;
    }).join("");

    const filtered = all.filter(r => {
      if (rumorState.tier && r.credibility_tier !== rumorState.tier) return false;
      if (rumorState.q) {
        const hay = `${r.rumor_title} ${r.sector_name} ${r.verification_note} ${r.trader_takeaway} ${(r.sector_pulse && r.sector_pulse.stocks || []).map(s => s.name + s.code).join(" ")}`.toLowerCase();
        if (!hay.includes(rumorState.q.toLowerCase())) return false;
      }
      return true;
    });
    document.getElementById("rfCount").textContent = `显示 ${filtered.length} / ${all.length} 条（按最早出现时间戳倒序）`;

    document.getElementById("rumorList").innerHTML = filtered.length ? filtered.map(r => {
      const sp = r.sector_pulse || { pct1d: 0, pct5d: 0, pct20d: 0, flow1d_yi: 0, flow5d_yi: 0, vol_ratio: 1, spark15: [], stocks: [] };
      const col = credColor(r.credibility_score);
      const isCustom = String(r.id).startsWith("URM");
      const stocksTbl = (sp.stocks && sp.stocks.length) ? `
        <div class="mini-tbl">
          <table>
            <thead><tr><th>受影响代表股</th><th>最新价</th><th>当日涨跌</th><th>近5日涨幅</th><th>近20日涨幅</th><th>当日资金流</th><th>近5日资金净流</th><th>量比(5/20)</th></tr></thead>
            <tbody>
              ${sp.stocks.map(st => `
                <tr>
                  <td><b>${st.name}</b> <span class="c-muted">${st.code}</span></td>
                  <td>${st.close.toFixed(2)}</td>
                  <td>${fmtPct(st.pct1d)}</td>
                  <td>${fmtPct(st.pct5d)}</td>
                  <td>${fmtPct(st.pct20d)}</td>
                  <td>${fmtFlow(st.flow1d_yi)}</td>
                  <td><b>${fmtFlow(st.flow5d_yi)}</b></td>
                  <td>${st.vol_ratio.toFixed(2)}x</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      ` : "";
      return `
        <div class="rumor-card tier-${r.credibility_tier}">
          <div class="nc-top">
            <div class="nc-badges">
              <span class="ts-pill">⏱ 最早出现：${r.first_seen_ts}</span>
              <span class="tag tag-cat">影响板块：${r.sector_name}</span>
              <div class="cred-wrap">
                <span style="font-size:12px;font-weight:700;color:${col};">真实度 ${r.credibility_score}% · ${r.credibility_label}</span>
                <div class="cred-bar"><div class="cred-fill" style="width:${r.credibility_score}%;background:${col};"></div></div>
              </div>
            </div>
            <div>
              ${isCustom ? `<button class="chip-btn" style="padding:2px 7px;font-size:11px;" data-del-rm="${r.id}">删除</button>` : ""}
            </div>
          </div>
          <h3 class="nc-title">${r.rumor_title}</h3>
          <div class="pulse-strip">
            <div class="spark-box">
              ${sparkSvg(sp.spark15)}
              <div class="sp-cap">板块近15日走势</div>
            </div>
            <div class="pulse-kpis">
              <div class="pk-item"><div class="k">板块当日涨跌</div><div class="v">${fmtPct(sp.pct1d)}</div></div>
              <div class="pk-item"><div class="k">板块近5日涨幅</div><div class="v">${fmtPct(sp.pct5d)}</div></div>
              <div class="pk-item"><div class="k">板块近20日涨幅</div><div class="v">${fmtPct(sp.pct20d)}</div></div>
              <div class="pk-item"><div class="k">近5日资金净流</div><div class="v">${fmtFlow(sp.flow5d_yi)}</div></div>
              <div class="pk-item"><div class="k">近5日量比</div><div class="v c-acc">${(sp.vol_ratio || 1).toFixed(2)}x</div></div>
            </div>
          </div>
          <div class="nc-meta-grid">
            <div class="nc-subbox"><b>🔍 核验依据与官方澄清进展</b>${r.verification_note || "—"}</div>
            <div class="nc-subbox"><b>💡 交易员应对点评</b>${r.trader_takeaway || "—"}</div>
          </div>
          ${stocksTbl}
          <div class="nc-foot" style="margin-top:8px;">
            <span class="c-muted">资金流说明：基于全A真实OHLCV日线价量主动资金估算（亿元）</span>
            ${r.source_url ? `<a class="src-link" href="${r.source_url}" target="_blank" rel="noopener">直达【${r.source_name}】核验原文 ↗</a>` : `<span class="c-muted">来源：${r.source_name}</span>`}
          </div>
        </div>
      `;
    }).join("") : `<div style="padding:30px;text-align:center;color:var(--muted)">没有匹配的小作文记录。</div>`;

    document.querySelectorAll("[data-del-rm]").forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.delRm;
        let custom = [];
        try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_RUMORS) || "[]"); } catch (e) {}
        custom = custom.filter(x => x.id !== id);
        localStorage.setItem(LS_CUSTOM_RUMORS, JSON.stringify(custom));
        renderRumors();
      };
    });
  }

  // ==================== LATEST RESEARCH REPORTS (最新研报) ====================
  const repState = { q: "", rtype: "", flow: "", sort: "date" };

  function renderReports() {
    const all = D.research_reports || [];
    const nIn = all.filter(r => (r.sector_pulse && r.sector_pulse.flow5d_yi > 0)).length;
    const bestGain = [...all].sort((a, b) => (b.sector_pulse.pct5d || -99) - (a.sector_pulse.pct5d || -99))[0];
    const bestFlow = [...all].sort((a, b) => (b.sector_pulse.flow5d_yi || -999) - (a.sector_pulse.flow5d_yi || -999))[0];

    document.getElementById("reportSummary").innerHTML = `
      <span class="sum-pill">收录最新研报<b>${all.length} 篇</b></span>
      <span class="sum-pill">板块5日资金净流入<b class="c-up">${nIn} / ${all.length} 个</b></span>
      ${bestGain ? `<span class="sum-pill">近5日最强研报板块<b>${bestGain.sector_name} (${fmtPct(bestGain.sector_pulse.pct5d, 1)})</b></span>` : ""}
      ${bestFlow ? `<span class="sum-pill">近5日最多资金流入<b>${bestFlow.sector_name} (${fmtFlow(bestFlow.sector_pulse.flow5d_yi)})</b></span>` : ""}
    `;

    // Overview compact reports
    document.getElementById("ovReportsCompact").innerHTML = all.slice(0, 4).map(r => {
      const sp = r.sector_pulse || {};
      return `
        <div style="padding:9px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
            <span><span class="tag tag-cat">${r.broker}</span> <span class="tag tag-hor">${r.rating}</span></span>
            <span class="c-muted" style="font-size:11px;">${r.pub_date}</span>
          </div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">
            <a href="${r.source_url}" target="_blank" rel="noopener" style="color:#f8fafc;">${r.title} ↗</a>
          </div>
          <div style="font-size:11.5px;color:var(--muted);">
            板块：<b>${r.sector_name}</b>（5日 ${fmtPct(sp.pct5d, 1)} · 资金 ${fmtFlow(sp.flow5d_yi)}）
          </div>
        </div>
      `;
    }).join("");

    let filtered = all.filter(r => {
      if (repState.rtype && r.report_type !== repState.rtype) return false;
      if (repState.flow === "in" && !(r.sector_pulse && r.sector_pulse.flow5d_yi > 0)) return false;
      if (repState.flow === "out" && !(r.sector_pulse && r.sector_pulse.flow5d_yi <= 0)) return false;
      if (repState.q) {
        const hay = `${r.title} ${r.broker} ${r.sector_name} ${r.core_thesis} ${(r.company_pulses || []).map(c => c.name + c.code).join(" ")}`.toLowerCase();
        if (!hay.includes(repState.q.toLowerCase())) return false;
      }
      return true;
    });
    if (repState.sort === "sec5d") filtered = [...filtered].sort((a, b) => b.sector_pulse.pct5d - a.sector_pulse.pct5d);
    else if (repState.sort === "flow5d") filtered = [...filtered].sort((a, b) => b.sector_pulse.flow5d_yi - a.sector_pulse.flow5d_yi);

    document.getElementById("rpCount").textContent = `显示 ${filtered.length} / ${all.length} 篇最新研报`;
    document.getElementById("reportList").innerHTML = filtered.length ? filtered.map(r => {
      const sp = r.sector_pulse || { pct1d: 0, pct5d: 0, pct20d: 0, flow5d_yi: 0, vol_ratio: 1, spark15: [] };
      const cos = r.company_pulses || [];
      return `
        <div class="report-card">
          <div class="nc-top">
            <div class="nc-badges">
              <span class="evt-date">📅 ${r.pub_date}</span>
              <span class="tag tag-cat">${r.broker}</span>
              <span class="tag tag-hor">${r.report_type}</span>
              <span class="tag tag-bull">评级：${r.rating}</span>
              <span class="tag" style="background:rgba(45,212,191,0.13);color:#99f6e4;border:1px solid rgba(45,212,191,0.3);">板块：${r.sector_name}</span>
            </div>
            <a class="src-link" href="${r.source_url}" target="_blank" rel="noopener">直达【${r.source_name}】研报原文 ↗</a>
          </div>
          <h3 class="nc-title">${r.title}</h3>
          <div class="pulse-strip">
            <div class="spark-box">
              ${sparkSvg(sp.spark15)}
              <div class="sp-cap">对应板块近15日走势</div>
            </div>
            <div class="pulse-kpis">
              <div class="pk-item"><div class="k">板块当日涨跌</div><div class="v">${fmtPct(sp.pct1d)}</div></div>
              <div class="pk-item"><div class="k">板块近5日涨幅</div><div class="v">${fmtPct(sp.pct5d)}</div></div>
              <div class="pk-item"><div class="k">板块近20日涨幅</div><div class="v">${fmtPct(sp.pct20d)}</div></div>
              <div class="pk-item"><div class="k">板块5日资金流</div><div class="v">${fmtFlow(sp.flow5d_yi)}</div></div>
              <div class="pk-item"><div class="k">板块近5日量比</div><div class="v c-acc">${(sp.vol_ratio || 1).toFixed(2)}x</div></div>
            </div>
          </div>
          <div class="nc-meta-grid">
            <div class="nc-subbox"><b>📌 研报核心逻辑</b>${r.core_thesis}</div>
            <div class="nc-subbox"><b>💡 交易员跟盘点评</b>${r.trader_note}</div>
          </div>
          ${cos.length ? `
            <div class="mini-tbl">
              <table>
                <thead><tr><th>研报涉及核心公司</th><th>最新价</th><th>当日涨跌</th><th>近5日涨幅</th><th>近20日涨幅</th><th>当日成交额</th><th>当日资金流</th><th>近5日资金流向</th></tr></thead>
                <tbody>
                  ${cos.map(c => `
                    <tr>
                      <td><b>${c.name}</b> <span class="c-muted">${c.code}</span></td>
                      <td>${c.close.toFixed(2)}</td>
                      <td>${fmtPct(c.pct1d)}</td>
                      <td><b>${fmtPct(c.pct5d)}</b></td>
                      <td>${fmtPct(c.pct20d)}</td>
                      <td>${c.amt1d_yi.toFixed(1)}亿</td>
                      <td>${fmtFlow(c.flow1d_yi)}</td>
                      <td><b>${fmtFlow(c.flow5d_yi)}</b></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          ` : ""}
        </div>
      `;
    }).join("") : `<div style="padding:30px;text-align:center;color:var(--muted)">没有匹配的研报记录。</div>`;
  }

  // ==================== MARKET TABLES, RADARS, CALENDAR ====================
  function renderMarketTables() {
    document.getElementById("boardTiles").innerHTML = D.boards.map(b => `
      <div class="board-tile">
        <div class="bt-name"><span>${b.name}</span><span style="font-size:11px;color:var(--muted)">${b.cnt}只</span></div>
        <div class="bt-med">${fmtPct(b.median_pct)}</div>
        <div class="bt-meta">涨占比 ${b.up_ratio}% · 成交 ${b.amt_yi.toFixed(0)}亿<br/>涨停 <b class="c-up">${b.lu}</b> / 跌停 <b class="c-down">${b.ld}</b></div>
      </div>
    `).join("");

    const maxAmtTop = Math.max(1, ...(D.top_turnover || []).map(x => Number(x.amt_yi || 0)));
    document.querySelector("#tblTopTurnover tbody").innerHTML = D.top_turnover.map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> <span class="c-muted">${s.code}</span> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 5px;font-size:10px;">300</span>' : ''}</td>
        <td>${s.close.toFixed(2)}</td>
        <td>${fmtPct(s.pct)}</td>
        <td>${fmtPct(s.r5, 1)}</td>
        ${dbarTd(`<b>${s.amt_yi.toFixed(1)}亿</b>`, s.amt_yi, maxAmtTop, "acc")}
        <td>${s.turn.toFixed(1)}%</td>
      </tr>
    `).join("");

    document.querySelector("#ovTopTurnover tbody").innerHTML = D.top_turnover.slice(0, 8).map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 4px;font-size:10px;">300</span>' : ''}</td>
        <td>${fmtPct(s.pct)}</td>
        ${dbarTd(`<b>${s.amt_yi.toFixed(1)}亿</b>`, s.amt_yi, maxAmtTop, "acc")}
        <td>${fmtPct(s.r5, 1)}</td>
      </tr>
    `).join("");

    const maxG = Math.max(1, ...(D.hs300_gainers || []).map(x => Math.abs(Number(x.pct || 0))));
    const maxL = Math.max(1, ...(D.hs300_losers || []).map(x => Math.abs(Number(x.pct || 0))));
    document.querySelector("#tblHS300Heavy tbody").innerHTML = D.hs300_heavy.map(s => `
      <tr>
        <td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
        <td>${s.w_hs300.toFixed(2)}%</td>
        <td>${s.close.toFixed(2)}</td>
        <td>${fmtPct(s.pct)}</td>
        <td>${fmtPct(s.r5, 1)}</td>
        <td>${s.amt_yi.toFixed(1)}亿</td>
      </tr>
    `).join("");

    document.querySelector("#tblHS300Gain tbody").innerHTML = D.hs300_gainers.map(s => `
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td>${dbarTd(fmtPct(s.pct), s.pct, maxG, "up")}<td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");
    document.querySelector("#tblHS300Loss tbody").innerHTML = D.hs300_losers.map(s => `
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td>${dbarTd(fmtPct(s.pct), s.pct, maxL, "down")}<td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");

    // Full-width Ladder with Industry & Concepts
    const themeStrip = document.getElementById("ladderThemeStrip");
    if (themeStrip) {
      const cnts = {};
      (D.ladder || []).forEach(s => {
        const k = s.industry || "待分类";
        cnts[k] = (cnts[k] || 0) + 1;
      });
      const sorted = Object.entries(cnts).sort((a, b) => b[1] - a[1]);
      themeStrip.innerHTML = sorted.length
        ? `<div class="sum-pill">连板总数<b class="c-up">${D.ladder.length}只</b></div>` +
          sorted.map(([k, v]) => `<div class="sum-pill">${k}<b class="c-acc">${v}只</b></div>`).join("")
        : `<div class="sum-pill">当日无2连板及以上标的</div>`;
    }
    const maxLadAmt = Math.max(1, ...(D.ladder || []).map(x => Number(x.amt_yi || 0)));
    document.querySelector("#tblLadder tbody").innerHTML = D.ladder.length
      ? D.ladder.map(s => `
        <tr>
          <td><span class="tag tag-bull">${s.streak}连板</span> <b style="margin-left:4px;">${s.name}</b> <span class="c-muted" style="font-size:11px;">${s.code}</span></td>
          <td><span class="tag tag-cat">${s.industry || "待分类"}</span></td>
          <td style="text-align:left;white-space:normal;">${(s.concepts || []).map(c => `<span class="sec-pill" style="cursor:default;margin:1px 3px 1px 0;">${c}</span>`).join("") || `<span class="c-muted">—</span>`}</td>
          <td>${s.close.toFixed(2)}</td>
          <td>${fmtPct(s.pct)}</td>
          ${dbarTd(`<b>${s.amt_yi.toFixed(2)}亿</b>`, s.amt_yi, maxLadAmt, "acc")}
          <td>${s.turn.toFixed(1)}%</td>
        </tr>
      `).join("")
      : `<tr><td colspan="7" style="text-align:center;color:var(--muted)">当日无2连板及以上标的</td></tr>`;
  }

  function renderRadars() {
    const r = D.radars;
    document.querySelector("#ovRadar tbody").innerHTML = r.lowvol_hs300_today.length
      ? r.lowvol_hs300_today.map(s => `
        <tr>
          <td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td>
          <td>${s.amp.toFixed(2)}%</td><td>+${s.r20.toFixed(1)}%</td>
          <td><b>${s.amt20_yi.toFixed(1)}亿</b></td><td>${s.w_hs300.toFixed(2)}%</td>
        </tr>
      `).join("")
      : `<tr><td colspan="7" style="text-align:center;color:var(--muted)">最新收盘日无触发信号</td></tr>`;
    renderRadarTab("hs300_today");
  }

  function renderRadarTab(key) {
    const r = D.radars;
    const thead = document.querySelector("#tblRadarFull thead");
    const tbody = document.querySelector("#tblRadarFull tbody");
    const desc = document.getElementById("radarDesc");
    if (key === "hs300_today" || key === "hs300_5d" || key === "all_today") {
      const list = key === "hs300_today" ? r.lowvol_hs300_today : (key === "hs300_5d" ? r.lowvol_hs300_5d : r.lowvol_all_today_top);
      desc.textContent = key === "hs300_today"
        ? `最新收盘日 (${D.meta.latest_trade_date}) 严格触发「低波慢牛 · 沪深300权重版」的候选标的（共 ${list.length} 只），按 AMT20 降序排列。`
        : (key === "hs300_5d"
          ? `近 5 个交易日「低波慢牛 · 沪深300权重版」全部触发轨迹。`
          : `最新收盘日全 A 股触发「低波慢牛」公式的标的（共 ${r.lowvol_all_today_cnt} 只，展示 AMT20 前 15 只）。`);
      thead.innerHTML = "<tr><th>触发日</th><th>股票</th><th>收盘价</th><th>当日涨跌</th><th>AMP(20日波动)</th><th>R20(20日涨幅)</th><th>AMT20(20日均额)</th><th>沪深300权重</th></tr>";
      tbody.innerHTML = list.length ? list.map(s => `
        <tr>
          <td>${s.date}</td>
          <td><b>${s.name}</b> <span class="c-muted">${s.code}</span> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 4px;font-size:10px;">300</span>' : ''}</td>
          <td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td>
          <td>${s.amp.toFixed(2)}%</td><td>${fmtPct(s.r20, 2)}</td>
          <td><b>${s.amt20_yi.toFixed(2)}亿</b></td><td>${s.w_hs300 > 0 ? s.w_hs300.toFixed(3) + "%" : "—"}</td>
        </tr>
      `).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--muted)">暂无信号</td></tr>`;
    } else {
      const list = r.jdip_hs300_today;
      desc.textContent = `最新收盘日沪深300成分股中 KDJ(9,3,3) J < 0 的深跌超卖观察池（按 J 值由低到高前 15 只）。`;
      thead.innerHTML = "<tr><th>触发日</th><th>股票</th><th>收盘价</th><th>当日涨跌</th><th>当日 J 值</th><th>前日 J 值</th><th>20日涨跌</th><th>AMT20</th><th>沪深300权重</th></tr>";
      tbody.innerHTML = list.length ? list.map(s => `
        <tr>
          <td>${s.date}</td><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td>
          <td class="c-acc"><b>${s.j_val.toFixed(2)}</b></td><td class="c-muted">${s.j_prev.toFixed(2)}</td>
          <td>${fmtPct(s.r20, 1)}</td><td>${s.amt20_yi.toFixed(1)}亿</td><td>${s.w_hs300.toFixed(3)}%</td>
        </tr>
      `).join("") : `<tr><td colspan="9" style="text-align:center;color:var(--muted)">暂无超跌信号</td></tr>`;
    }
  }

  function renderCalendarAndPlan() {
    document.getElementById("calList").innerHTML = D.calendar.map(c => `
      <div class="cal-item">
        <div class="cal-date">
          <div class="d1">${c.date.slice(5)}</div>
          <div class="d2">${c.day} · ${c.region}</div>
          <div style="margin-top:3px;">${starsHtml(c.importance)}</div>
        </div>
        <div>
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${c.title}</div>
          <div style="font-size:12.3px;color:var(--text2);margin-bottom:6px;"><b>👀 应对预案：</b>${c.trader_watch}</div>
          <div class="sec-pills">${c.sectors.map(s => `<span class="sec-pill" style="cursor:default;">#${s}</span>`).join("")}</div>
        </div>
      </div>
    `).join("");

    document.getElementById("ovCalCompact").innerHTML = D.calendar.slice(0, 4).map(c => `
      <div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;justify-content:space-between;gap:10px;">
        <div><span class="tag tag-cat" style="margin-right:6px;">${c.date.slice(5)} ${c.day}</span><b>${c.title}</b></div>
        <div>${starsHtml(c.importance)}</div>
      </div>
    `).join("");

    let savedChk = {};
    try { savedChk = JSON.parse(localStorage.getItem(LS_CHECKLIST) || "{}"); } catch (e) {}
    function drawChecklist() {
      document.getElementById("chkList").innerHTML = D.trader_plan.checklist.map((text, idx) => {
        const checked = !!savedChk[idx];
        return `<label class="chk-item ${checked ? 'done' : ''}"><input type="checkbox" data-chk="${idx}" ${checked ? "checked" : ""} /><span>${text}</span></label>`;
      }).join("");
      document.querySelectorAll("[data-chk]").forEach(el => {
        el.onchange = () => {
          savedChk[el.dataset.chk] = el.checked;
          localStorage.setItem(LS_CHECKLIST, JSON.stringify(savedChk));
          drawChecklist();
        };
      });
    }
    drawChecklist();

    const noteEl = document.getElementById("traderNotes");
    noteEl.value = localStorage.getItem(LS_NOTES) || "【下周一 12-21 交易计划备忘】\n1. 09:15 看 LPR 报价；\n2. 竞价观察国电南瑞(sh.600406)、上港集团(sh.600018) 开盘承接，不追高；\n3. 关注周末宁德时代全固态电池中试线 & 商业航天/半导体最新研报催化资金流向。";
    noteEl.oninput = () => localStorage.setItem(LS_NOTES, noteEl.value);

    const defaultWL = [
      { code: "sh.600406", name: "国电南瑞", thesis: "低波慢牛300今日信号 + 公用电网红利研报共振" },
      { code: "sh.600018", name: "上港集团", thesis: "低波慢牛300今日信号 + 高股息防御" },
      { code: "sz.300750", name: "宁德时代", thesis: "12-20国泰海通研报：全固态电池中试线获批" },
      { code: "sh.688825", name: "长鑫科技", thesis: "近5日净流入+132.8亿 · 国产HBM存储主战场" },
    ];
    let wl = defaultWL;
    try { const s = localStorage.getItem(LS_WATCHLIST); if (s) wl = JSON.parse(s); } catch (e) {}
    function drawWL() {
      document.querySelector("#tblWatchlist tbody").innerHTML = wl.map((w, idx) => `
        <tr>
          <td><b>${w.name}</b> <span class="c-muted">${w.code}</span></td>
          <td style="text-align:left;white-space:normal;">${w.thesis}</td>
          <td><button class="chip-btn" style="padding:2px 7px;font-size:11px;" data-del-wl="${idx}">移除</button></td>
        </tr>
      `).join("");
      document.querySelectorAll("[data-del-wl]").forEach(btn => {
        btn.onclick = () => { wl.splice(parseInt(btn.dataset.delWl, 10), 1); localStorage.setItem(LS_WATCHLIST, JSON.stringify(wl)); drawWL(); };
      });
    }
    drawWL();
    document.getElementById("btnAddWL").onclick = () => {
      const c = document.getElementById("wlCode").value.trim();
      const n = document.getElementById("wlName").value.trim();
      const t = document.getElementById("wlThesis").value.trim();
      if (!n) return;
      wl.unshift({ code: c || "自选", name: n, thesis: t || "重点观察" });
      localStorage.setItem(LS_WATCHLIST, JSON.stringify(wl));
      document.getElementById("wlCode").value = "";
      document.getElementById("wlName").value = "";
      document.getElementById("wlThesis").value = "";
      drawWL();
    };
  }

  // ==================== CHARTS ====================
  function drawIndexCompare(canvasId, ttId) {
    const canvas = document.getElementById(canvasId);
    const tt = document.getElementById(ttId);
    const ds = D.indices[0].series_dates;
    const n = ds.length;
    const series = [
      { name: "上证50", arr: D.indices[0].series_norm, color: "#f59e0b" },
      { name: "沪深300", arr: D.indices[1].series_norm, color: "#38bdf8" },
      { name: "中证500", arr: D.indices[2].series_norm, color: "#a78bfa" },
    ];
    let yMin = Infinity, yMax = -Infinity;
    series.forEach(s => s.arr.forEach(v => { if (v < yMin) yMin = v; if (v > yMax) yMax = v; }));
    const pad = (yMax - yMin) * 0.12 || 1;
    yMin -= pad; yMax += pad;
    const padL = 48, padR = 14, padT = 14, padB = 24;

    function render(hi) {
      const p = prepCanvas(canvas);
      if (!p) return;
      const { ctx, w, h } = p;
      const pw = w - padL - padR, ph = h - padT - padB;
      const xOf = i => padL + (i / Math.max(1, n - 1)) * pw;
      const yOf = v => padT + (1 - (v - yMin) / (yMax - yMin)) * ph;

      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
      ctx.fillStyle = "#8ea0c0"; ctx.font = "11px sans-serif";
      for (let k = 0; k <= 4; k++) {
        const v = yMin + (yMax - yMin) * (k / 4);
        const y = yOf(v);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.textAlign = "right"; ctx.fillText((v >= 0 ? "+" : "") + v.toFixed(1) + "%", padL - 5, y + 4);
      }
      if (0 >= yMin && 0 <= yMax) {
        ctx.strokeStyle = "rgba(148,163,184,0.35)"; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(padL, yOf(0)); ctx.lineTo(w - padR, yOf(0)); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.textAlign = "center";
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 6))) ctx.fillText(ds[i].slice(5), xOf(i), h - 7);
      series.forEach((s, si) => {
        ctx.beginPath();
        s.arr.forEach((v, i) => { if (i === 0) ctx.moveTo(xOf(i), yOf(v)); else ctx.lineTo(xOf(i), yOf(v)); });
        ctx.strokeStyle = s.color; ctx.lineWidth = si === 1 ? 2.2 : 1.75; ctx.stroke();
        if (si === 1) {
          ctx.lineTo(xOf(n - 1), h - padB); ctx.lineTo(xOf(0), h - padB); ctx.closePath();
          const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
          grad.addColorStop(0, "rgba(56,189,248,0.18)");
          grad.addColorStop(1, "rgba(56,189,248,0.0)");
          ctx.fillStyle = grad; ctx.fill();
        }
      });
      if (hi !== null && hi >= 0 && hi < n) {
        const hx = xOf(hi);
        drawCrosshair(ctx, hx, padT, h - padB);
        series.forEach(s => {
          ctx.fillStyle = s.color; ctx.globalAlpha = 0.25;
          ctx.beginPath(); ctx.arc(hx, yOf(s.arr[hi]), 7, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(hx, yOf(s.arr[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
        });
      }
    }
    render(null);
    if (tt) {
      canvas.onmousemove = e => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const idx = Math.max(0, Math.min(n - 1, Math.round(((mx - padL) / (rect.width - padL - padR)) * (n - 1))));
        render(idx);
        tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${ds[idx]}（近60日累计）</div>` +
          series.map(s => `<div><i class="dot" style="background:${s.color};margin-right:6px;"></i>${s.name}: <b>${(s.arr[idx] >= 0 ? "+" : "") + s.arr[idx].toFixed(2)}%</b></div>`).join("");
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > rect.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = "10px";
      };
      canvas.onmouseleave = () => { tt.style.display = "none"; render(null); };
    }
  }

  function drawBreadthChart(canvasId, ttId) {
    const canvas = document.getElementById(canvasId);
    const tt = document.getElementById(ttId);
    const arr = D.breadth_25d;
    const n = arr.length;
    const maxAmt = Math.max(...arr.map(x => x.amt_yi)) * 1.15;
    const padL = 52, padR = 44, padT = 16, padB = 26;

    function render(hi) {
      const p = prepCanvas(canvas);
      if (!p) return;
      const { ctx, w, h } = p;
      const pw = w - padL - padR, ph = h - padT - padB;
      const slot = pw / n;
      const bw = Math.max(6, slot * 0.56);
      const yAmt = v => padT + (1 - v / maxAmt) * ph;
      const yUp = v => padT + (1 - v / 100) * ph;
      const upCol = cssVar("--up");

      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
      ctx.fillStyle = "#8ea0c0"; ctx.font = "10.5px sans-serif";
      for (let k = 0; k <= 4; k++) {
        const v = maxAmt * (k / 4);
        const y = yAmt(v);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.textAlign = "right"; ctx.fillText((v / 10000).toFixed(2) + "万亿", padL - 5, y + 4);
        ctx.textAlign = "left"; ctx.fillText(Math.round(k * 25) + "%", w - padR + 5, y + 4);
      }
      ctx.strokeStyle = "rgba(245,158,11,0.35)"; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(padL, yUp(50)); ctx.lineTo(w - padR, yUp(50)); ctx.stroke();
      ctx.setLineDash([]);

      arr.forEach((d, i) => {
        const x = padL + i * slot + (slot - bw) / 2;
        const y = yAmt(d.amt_yi);
        ctx.fillStyle = hi === i ? "rgba(56,189,248,0.85)" : "rgba(56,189,248,0.38)";
        roundTopRect(ctx, x, y, bw, h - padB - y, 3);
        if (i % 4 === 0 || i === n - 1) {
          ctx.fillStyle = "#8ea0c0"; ctx.textAlign = "center";
          ctx.fillText(d.date.slice(5), x + bw / 2, h - 8);
        }
      });
      if (hi !== null && hi >= 0 && hi < n) {
        drawCrosshair(ctx, padL + hi * slot + slot / 2, padT, h - padB);
      }

      ctx.beginPath();
      arr.forEach((d, i) => {
        const cx = padL + i * slot + slot / 2;
        const cy = yUp(d.up_ratio);
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.strokeStyle = upCol; ctx.lineWidth = 2; ctx.stroke();
      arr.forEach((d, i) => {
        const cx = padL + i * slot + slot / 2;
        ctx.fillStyle = upCol; ctx.beginPath(); ctx.arc(cx, yUp(d.up_ratio), hi === i ? 4.5 : 2.5, 0, Math.PI * 2); ctx.fill();
      });
    }
    render(null);
    if (tt) {
      canvas.onmousemove = e => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
        render(idx);
        const d = arr[idx];
        tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${d.date}</div>
          <div>全A成交额：<b>${d.amt_yi.toFixed(1)} 亿</b></div>
          <div>涨跌家数：<b class="c-up">${d.up}</b> / <b class="c-down">${d.down}</b>（涨比 ${d.up_ratio}%）</div>
          <div>中位数：<b>${d.median_pct >= 0 ? "+" : ""}${d.median_pct}%</b> · 涨停 ${d.lu} / 跌停 ${d.ld}</div>`;
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > rect.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = "10px";
      };
      canvas.onmouseleave = () => { tt.style.display = "none"; render(null); };
    }
  }

  // ==================== CONVERTIBLE BONDS (可转债行情与策略) ====================
  let curCbPool = "dblow";
  let cbQuery = "";

  function renderCB() {
    const cb = D.convertible_bonds;
    if (!cb || !cb.overview) return;
    const ov = cb.overview;
    document.getElementById("cbSubMeta").textContent =
      `最新收盘日：${cb.latest_date} · 存续 ${ov.count} 只转债（总规模 ${ov.total_size_yi} 亿）· 实时联动全 A 正股 5 日涨跌与资金流向`;
    document.getElementById("cbRefLinks").innerHTML = (cb.refs || []).map(r =>
      `<a class="src-link" href="${r.source_url}" target="_blank" rel="noopener">${r.source_name}：${r.title.slice(0, 16)}… ↗</a>`
    ).join("");

    document.getElementById("cbKpis").innerHTML = `
      <div class="stat-mini"><div class="k">集思录转债等权指数</div><div class="v">${ov.jsl_price.toFixed(2)}</div><div class="s">当日 ${fmtPct(ov.jsl_pct1d)}</div></div>
      <div class="stat-mini"><div class="k">全市场温度</div><div class="v c-acc">${ov.temperature.toFixed(1)}°C</div><div class="s">${ov.temperature < 35 ? '冷静偏低 · 适合左侧双低' : (ov.temperature > 70 ? '偏热 · 防杀溢价' : '中性震荡区间')}</div></div>
      <div class="stat-mini"><div class="k">价格中位数 / 均价</div><div class="v">${ov.mid_price.toFixed(2)}元</div><div class="s">均价 ${ov.avg_price.toFixed(2)}元 · 价值中位 ${ov.mid_conv_val}</div></div>
      <div class="stat-mini"><div class="k">转股溢价率中位数</div><div class="v c-neu">${ov.mid_prem.toFixed(2)}%</div><div class="s">全市场平均双低 ${ov.avg_dblow.toFixed(1)}</div></div>
      <div class="stat-mini"><div class="k">当日成交额 / 换手</div><div class="v">${ov.volume_yi.toFixed(1)}亿</div><div class="s">换手率 ${ov.turnover_rt}% · 规模 ${ov.total_size_yi}亿</div></div>
      <div class="stat-mini"><div class="k">强赎预警 / 不强赎</div><div class="v"><span class="c-down">${ov.redeem_alert_cnt}</span> / <span class="c-up">${ov.no_redeem_cnt}</span></div><div class="s">只（${ov.redeem_alert_cnt}只临近最后交易日）</div></div>
    `;

    // Redeem alerts table
    const ra = cb.redeem_alerts || [];
    document.querySelector("#tblCbRedeem tbody").innerHTML = ra.length ? ra.map(b => `
      <tr>
        <td><b>${b.name}</b> <span class="c-muted">${b.code}</span></td>
        <td><span class="tag tag-bear">${b.status}</span></td>
        <td><b style="color:#fca5a5;">${b.last_trade_date || "待公告"}</b></td>
        <td><b>${b.price.toFixed(2)}</b></td>
        <td>${b.redeem_price ? b.redeem_price.toFixed(2) : "—"}</td>
        <td>${b.redeem_loss_pct !== null ? `<b style="color:#ef4444;">${b.redeem_loss_pct.toFixed(2)}%</b>` : `<span class="c-muted">按公告赎回价</span>`}</td>
        <td>${b.conv_val.toFixed(2)}</td>
        <td>${fmtPct(b.prem_pct)}</td>
        <td>${b.stk_name} (${fmtPct(b.stk_pct5d, 1)})</td>
        <td>${b.rem_size.toFixed(2)}亿</td>
      </tr>
    `).join("") : `<tr><td colspan="10" style="text-align:center;color:var(--muted)">当前无已公告强赎预警标的</td></tr>`;

    // Strategies cards
    document.getElementById("cbStrategies").innerHTML = (cb.strategies || []).map(st => `
      <div class="col-6">
        <div class="news-card" style="height:100%;">
          <div class="nc-top"><span style="font-weight:700;font-size:14px;color:#f8fafc;">${st.name}</span><span class="tag tag-cat">${st.tag}</span></div>
          <div class="nc-subbox" style="margin-bottom:7px;"><b>📐 筛选与轮动规则</b>${st.rule}</div>
          <div class="nc-subbox" style="margin-bottom:7px;"><b>🌡️ 当前市况适配</b>${st.regime_fit}</div>
          <div class="nc-subbox"><b>⚠️ 核心风控底线</b>${st.risk}</div>
        </div>
      </div>
    `).join("");

    renderCbPool();
  }

  function renderCbPool() {
    const cb = D.convertible_bonds;
    if (!cb) return;
    const map = {
      dblow: { list: cb.pool_dblow || [], desc: "剔除已公告强赎、待上市100元及剩期<0.4年标的，按 双低值（现价 + 溢价率%）由低到高筛选前 20 只。" },
      lowprice: { list: cb.pool_lowprice || [], desc: "筛选现价 85–118 元、剩余规模 ≥1.5 亿、未公告强赎的债底防御型转债（按现价升序前 15 只）。" },
      noredeem: { list: cb.pool_no_redeem || [], desc: "精选已发布「公告不强赎」承诺的标的（免短期强赎杀溢价黑天鹅），按双低值升序排列前 15 只。" },
      discount: { list: cb.pool_discount || [], desc: "全市场转股溢价率 ≤5% 的高股性/负溢价套利观察池（含折价转股套利机会，按溢价率升序）。" },
    };
    const cfg = map[curCbPool] || map.dblow;
    document.getElementById("cbPoolDesc").textContent = cfg.desc;
    const filtered = cfg.list.filter(b => {
      if (!cbQuery) return true;
      return `${b.name} ${b.code} ${b.stk_name} ${b.stk_code}`.toLowerCase().includes(cbQuery.toLowerCase());
    });
    document.getElementById("cbPoolCount").textContent = `显示 ${filtered.length} / ${cfg.list.length} 只转债`;
    document.querySelector("#tblCbPool tbody").innerHTML = filtered.length ? filtered.map(b => `
      <tr>
        <td><b>${b.name}</b> <span class="c-muted">${b.code}</span></td>
        <td><b>${b.price.toFixed(2)}</b></td>
        <td>${b.conv_val.toFixed(2)}</td>
        <td>${fmtPct(b.prem_pct)}</td>
        <td class="c-acc"><b>${b.dblow.toFixed(2)}</b></td>
        <td>${b.rem_size.toFixed(2)}亿</td>
        <td>${b.rem_yrs.toFixed(2)}年</td>
        <td><span class="tag ${b.status === '公告不强赎' ? 'tag-bull' : 'tag-cat'}">${b.status}</span></td>
        <td><b>${b.stk_name}</b> <span class="c-muted">${b.stk_code.slice(3)}</span></td>
        <td>${fmtPct(b.stk_pct1d)}</td>
        <td>${fmtPct(b.stk_pct5d)}</td>
        <td>${fmtFlow(b.stk_flow5d)}</td>
      </tr>
    `).join("") : `<tr><td colspan="12" style="text-align:center;color:var(--muted)">无匹配转债</td></tr>`;
  }

  function drawCbCharts() {
    const cb = D.convertible_bonds;
    if (!cb || !cb.series_60d) return;
    // 1. 60-day Dual Axis: JSL Equal-Weight Index (left) vs Market Temperature (right)
    const canvas = document.getElementById("cCbTrend");
    const tt = document.getElementById("ttCbTrend");
    const s = cb.series_60d;
    const n = s.dates.length;
    if (n < 2) return;
    const pMin = Math.min(...s.jsl_price) * 0.99, pMax = Math.max(...s.jsl_price) * 1.01;
    const tMin = 0, tMax = Math.max(50, Math.ceil(Math.max(...s.temp) / 10) * 10 + 10);
    const padL = 52, padR = 44, padT = 16, padB = 26;

    function renderTrend(hi) {
      const p = prepCanvas(canvas);
      if (!p) return;
      const { ctx, w, h } = p;
      const pw = w - padL - padR, ph = h - padT - padB;
      const xOf = i => padL + (i / Math.max(1, n - 1)) * pw;
      const yP = v => padT + (1 - (v - pMin) / (pMax - pMin)) * ph;
      const yT = v => padT + (1 - (v - tMin) / (tMax - tMin)) * ph;

      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
      ctx.fillStyle = "#8ea0c0"; ctx.font = "10.5px sans-serif";
      for (let k = 0; k <= 4; k++) {
        const vp = pMin + (pMax - pMin) * (k / 4);
        const vt = tMin + (tMax - tMin) * (k / 4);
        const y = yP(vp);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.textAlign = "right"; ctx.fillText(vp.toFixed(0), padL - 5, y + 4);
        ctx.textAlign = "left"; ctx.fillText(vt.toFixed(0) + "°C", w - padR + 5, y + 4);
      }
      ctx.textAlign = "center";
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 6))) ctx.fillText(s.dates[i].slice(5), xOf(i), h - 8);

      // Index line
      ctx.beginPath();
      s.jsl_price.forEach((v, i) => { if (i === 0) ctx.moveTo(xOf(i), yP(v)); else ctx.lineTo(xOf(i), yP(v)); });
      ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2.2; ctx.stroke();
      // Temperature line
      ctx.beginPath();
      s.temp.forEach((v, i) => { if (i === 0) ctx.moveTo(xOf(i), yT(v)); else ctx.lineTo(xOf(i), yT(v)); });
      ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 1.8; ctx.stroke();

      if (hi !== null && hi >= 0 && hi < n) {
        const hx = xOf(hi);
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
        ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(hx, yP(s.jsl_price[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(hx, yT(s.temp[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    renderTrend(null);
    if (tt) {
      canvas.onmousemove = e => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const idx = Math.max(0, Math.min(n - 1, Math.round(((mx - padL) / (rect.width - padL - padR)) * (n - 1))));
        renderTrend(idx);
        tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${s.dates[idx]}</div>
          <div>等权指数：<b>${s.jsl_price[idx]}</b> · 价格中位：<b>${s.mid_price[idx]}元</b></div>
          <div>溢价率中位：<b>${s.mid_prem[idx]}%</b> · 市场温度：<b>${s.temp[idx]}°C</b></div>
          <div>当日成交额：<b>${s.vol_yi[idx]}亿</b></div>`;
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > rect.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = "10px";
      };
      canvas.onmouseleave = () => { tt.style.display = "none"; renderTrend(null); };
    }

    // 2. Price Bucket Distribution Bar Chart
    const cB = document.getElementById("cCbBuckets");
    const pB = prepCanvas(cB);
    if (pB) {
      const { ctx, w, h } = pB;
      const bks = cb.buckets || [];
      const padL2 = 38, padR2 = 12, padT2 = 24, padB2 = 36;
      const pw = w - padL2 - padR2, ph = h - padT2 - padB2;
      const maxC = Math.max(10, ...bks.map(x => x.cnt)) * 1.18;
      const slot = pw / bks.length;
      const bw = Math.max(18, slot * 0.56);
      const upCol = cssVar("--up"), dnCol = cssVar("--down");
      bks.forEach((b, i) => {
        const x = padL2 + i * slot + (slot - bw) / 2;
        const bh = (b.cnt / maxC) * ph;
        const y = padT2 + ph - bh;
        ctx.fillStyle = b.pct >= 0 ? upCol : dnCol;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(x, y, bw, bh);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#e2e8f0"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center";
        ctx.fillText(`${b.cnt}只`, x + bw / 2, y - 5);
        ctx.fillStyle = b.pct >= 0 ? upCol : dnCol; ctx.font = "10.5px sans-serif";
        ctx.fillText(`${b.pct >= 0 ? '+' : ''}${b.pct}%`, x + bw / 2, h - 20);
        ctx.fillStyle = "#93a4c4";
        ctx.fillText(b.label, x + bw / 2, h - 6);
      });
    }
  }

  // ==================== SHANGHAI REAL ESTATE (上海房地产行情) ====================
  let curShNewsTag = "";
  let shNewsQuery = "";

  function renderShPropNews() {
    const sp = D.sh_property;
    const listEl = document.getElementById("shPropNewsList");
    const cntEl = document.getElementById("shNewsCount");
    if (!sp || !listEl) return;
    const all = sp.news || [];
    const filtered = all.filter(n => {
      if (curShNewsTag && n.tag !== curShNewsTag) return false;
      if (shNewsQuery) {
        const hay = `${n.title || ""} ${n.summary || ""} ${n.trader_note || ""} ${n.tag || ""} ${n.source_name || ""}`.toLowerCase();
        if (!hay.includes(shNewsQuery.toLowerCase())) return false;
      }
      return true;
    });
    if (cntEl) cntEl.textContent = `显示 ${filtered.length} / ${all.length} 条重磅地产新闻`;
    listEl.innerHTML = filtered.length ? filtered.map(n => {
      const imp = n.impact || "中性";
      const impCls = imp.includes("利好") ? "imp-bull" : (imp.includes("利空") ? "imp-bear" : "imp-neu");
      const tagCls = imp.includes("利好") ? "tag-bull" : (imp.includes("利空") ? "tag-bear" : "tag-hor");
      return `
        <div class="news-card ${impCls}" style="display:flex;flex-direction:column;gap:7px;">
          <div class="nc-top" style="margin-bottom:0;">
            <div class="nc-badges">
              <span class="evt-date">📅 ${n.event_date || ""}</span>
              <span class="tag tag-cat">${n.tag || "楼市动态"}</span>
              <span class="tag ${tagCls}">${imp}</span>
            </div>
            <a class="src-link" href="${n.source_url}" target="_blank" rel="noopener">直达【${n.source_name}】原文 ↗</a>
          </div>
          <h3 class="nc-title" style="font-size:14px;margin:0;line-height:1.45;">${n.title}</h3>
          <p class="nc-summary" style="font-size:12.3px;margin:0;line-height:1.55;">${n.summary || ""}</p>
          ${n.trader_note ? `<div class="nc-subbox" style="margin-top:auto;"><b>💡 交易员点评</b>${n.trader_note}</div>` : ""}
        </div>
      `;
    }).join("") : `<div style="grid-column:1/-1;padding:24px;text-align:center;color:var(--muted);">没有匹配的房地产新闻。</div>`;
  }

  function renderShProperty() {
    const sp = D.sh_property;
    if (!sp || !sp.summary) return;
    const sm = sp.summary;

    document.getElementById("shPropRegime").innerHTML = `
      <div class="regime-box">
        <div class="r-title"><span>🏙️ 上海楼市核心研判：${sm.regime_title}</span><span class="r-pos">10Y国债 ${sm.cgb_10y_hint} vs 租金回报 ${sm.rent_yield_range}</span></div>
        <p>${sm.trader_comment}</p>
      </div>
    `;

    document.getElementById("shPropKpis").innerHTML = `
      <div class="stat-mini"><div class="k">11月二手房网签</div><div class="v c-up">${sm.nov_deals.toLocaleString()}套</div><div class="s">环比 +${sm.nov_mom}% / 同比 +${sm.nov_yoy}%</div></div>
      <div class="stat-mini"><div class="k">2026前11月累计</div><div class="v">${sm.ytd_deals_wan}万+套</div><div class="s">已提前超越2025全年总量</div></div>
      <div class="stat-mini"><div class="k">11月70城二手房价</div><div class="v c-up">+${sm.nov_price_mom}% 环比</div><div class="s">同比 +${sm.nov_price_yoy}%（领跑70城）</div></div>
      <div class="stat-mini"><div class="k">二手房挂牌库存</div><div class="v c-acc">${sm.listing_drop_wan}万套</div><div class="s">较年初高点降幅 ${sm.listing_drop_pct}%+</div></div>
      <div class="stat-mini"><div class="k">全市平均租金回报</div><div class="v c-up">${sm.rent_yield_range}</div><div class="s">刚需/产业小户型 ${sm.rent_yield_high}</div></div>
      <div class="stat-mini"><div class="k">成交结构主力</div><div class="v">300万内/置换</div><div class="s">卖一买一置换占比超六成</div></div>
    `;

    document.querySelector("#tblShDistricts tbody").innerHTML = (sp.districts || []).map(d => `
      <tr>
        <td><b>${d.name}</b></td>
        <td><span class="tag tag-cat">${d.tier.split("·")[0].trim()}</span></td>
        <td><b>${d.price_wan.toFixed(1)}万/㎡</b></td>
        <td class="c-up"><b>${d.rent_yield.toFixed(2)}%</b></td>
        <td style="text-align:left;white-space:normal;color:var(--text2);">${d.tag}</td>
      </tr>
    `).join("");

    document.querySelector("#tblCrossAsset tbody").innerHTML = (sp.cross_asset || []).map(a => `
      <tr>
        <td><b>${a.asset}</b></td>
        <td class="c-acc"><b>${a.yield}</b></td>
        <td>${a.liquidity}</td>
        <td>${a.risk}</td>
        <td style="text-align:left;white-space:normal;color:var(--text2);">${a.note}</td>
      </tr>
    `).join("");

    document.getElementById("shPolicyList").innerHTML = (sp.policies || []).map(p => `
      <div style="padding:9px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px;">
          <span class="evt-date">📅 ${p.date}</span>
          <a class="src-link" href="${p.source_url}" target="_blank" rel="noopener">直达【${p.source_name}】原文 ↗</a>
        </div>
        <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${p.title}</div>
        <div style="font-size:12px;color:var(--text2);">${p.impact}</div>
      </div>
    `).join("");

    // Sector pulse strip & related A-share stocks
    const sec = sp.sector_pulse || { pct1d: 0, pct5d: 0, pct20d: 0, flow5d_yi: 0, vol_ratio: 1, spark15: [] };
    document.getElementById("shSecPulse").innerHTML = `
      <div class="pulse-strip">
        <div class="spark-box">${sparkSvg(sec.spark15)}<div class="sp-cap">上海地产链近15日走势</div></div>
        <div class="pulse-kpis">
          <div class="pk-item"><div class="k">板块当日涨跌</div><div class="v">${fmtPct(sec.pct1d)}</div></div>
          <div class="pk-item"><div class="k">板块近5日涨幅</div><div class="v">${fmtPct(sec.pct5d)}</div></div>
          <div class="pk-item"><div class="k">板块近20日涨幅</div><div class="v">${fmtPct(sec.pct20d)}</div></div>
          <div class="pk-item"><div class="k">板块5日资金流</div><div class="v">${fmtFlow(sec.flow5d_yi)}</div></div>
          <div class="pk-item"><div class="k">板块近5日量比</div><div class="v c-acc">${(sec.vol_ratio || 1).toFixed(2)}x</div></div>
        </div>
      </div>
    `;

    document.querySelector("#tblShStocks tbody").innerHTML = (sp.stock_pulses || []).map(st => `
      <tr>
        <td><b>${st.name}</b> <span class="c-muted">${st.code}</span></td>
        <td style="text-align:left;color:var(--text2);">${st.role}</td>
        <td>${st.close.toFixed(2)}</td>
        <td>${fmtPct(st.pct1d)}</td>
        <td><b>${fmtPct(st.pct5d)}</b></td>
        <td>${fmtPct(st.pct20d)}</td>
        <td>${st.amt1d_yi.toFixed(1)}亿</td>
        <td>${fmtFlow(st.flow1d_yi)}</td>
        <td><b>${fmtFlow(st.flow5d_yi)}</b></td>
      </tr>
    `).join("");

    renderShPropNews();
  }

  function drawShPropCharts() {
    const sp = D.sh_property;
    if (!sp) return;

    // 1. 2026 Monthly Second-hand Deals Bar Chart
    const c1 = document.getElementById("cShDeals");
    const tt1 = document.getElementById("ttShDeals");
    const arr = sp.monthly_deals_2026 || [];
    if (arr.length) {
      const n = arr.length;
      const maxD = Math.max(...arr.map(x => x.deals)) * 1.15;
      const padL = 48, padR = 16, padT = 20, padB = 28;
      function renderDeals(hi) {
        const p = prepCanvas(c1);
        if (!p) return;
        const { ctx, w, h } = p;
        const pw = w - padL - padR, ph = h - padT - padB;
        const slot = pw / n, bw = Math.max(12, slot * 0.58);
        const yOf = v => padT + (1 - v / maxD) * ph;

        ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
        ctx.fillStyle = "#8ea0c0"; ctx.font = "10.5px sans-serif";
        for (let k = 0; k <= 4; k++) {
          const v = maxD * (k / 4);
          const y = yOf(v);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.textAlign = "right"; ctx.fillText((v / 10000).toFixed(1) + "万", padL - 5, y + 4);
        }
        // Reference lines: 1.5w & 2.5w
        [{ v: 15000, c: "#f59e0b", l: "1.5万荣枯线" }, { v: 25000, c: cssVar("--up"), l: "2.5万繁荣线" }].forEach(rl => {
          const y = yOf(rl.v);
          ctx.strokeStyle = rl.c; ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = rl.c; ctx.textAlign = "right"; ctx.fillText(rl.l, w - padR - 4, y - 4);
        });
        arr.forEach((d, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          const y = yOf(d.deals);
          ctx.fillStyle = hi === i ? "#38bdf8" : (d.deals >= 25000 ? "rgba(56,189,248,0.78)" : "rgba(148,163,184,0.45)");
          ctx.fillRect(x, y, bw, h - padB - y);
          ctx.fillStyle = "#cbd5e1"; ctx.font = "10px sans-serif"; ctx.textAlign = "center";
          ctx.fillText((d.deals / 10000).toFixed(1), x + bw / 2, y - 4);
          ctx.fillStyle = "#8ea0c0";
          ctx.fillText(d.month.replace("2026-", ""), x + bw / 2, h - 8);
        });
      }
      renderDeals(null);
      if (tt1) {
        c1.onmousemove = e => {
          const rect = c1.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
          renderDeals(idx);
          const d = arr[idx];
          tt1.innerHTML = `<div style="font-weight:700;margin-bottom:2px;">${d.month}</div><div>二手房网签：<b>${d.deals.toLocaleString()} 套</b></div><div style="color:#93a4c4;">${d.note}</div>`;
          tt1.style.display = "block";
          tt1.style.left = Math.max(6, mx + 14 + tt1.offsetWidth > rect.width ? mx - tt1.offsetWidth - 12 : mx + 12) + "px";
          tt1.style.top = "10px";
        };
        c1.onmouseleave = () => { tt1.style.display = "none"; renderDeals(null); };
      }
    }

    // 2. 15 Districts Price Bars + Rent Yield Line
    const c2 = document.getElementById("cShDistricts");
    const tt2 = document.getElementById("ttShDistricts");
    const ds = sp.districts || [];
    if (ds.length) {
      const n = ds.length;
      const maxP = 12.0, maxR = 3.2;
      const padL = 42, padR = 40, padT = 18, padB = 34;
      function renderDist(hi) {
        const p = prepCanvas(c2);
        if (!p) return;
        const { ctx, w, h } = p;
        const pw = w - padL - padR, ph = h - padT - padB;
        const slot = pw / n, bw = Math.max(8, slot * 0.56);
        const yP = v => padT + (1 - v / maxP) * ph;
        const yR = v => padT + (1 - v / maxR) * ph;

        ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
        ctx.fillStyle = "#8ea0c0"; ctx.font = "10px sans-serif";
        for (let k = 0; k <= 4; k++) {
          const vp = maxP * (k / 4), vr = maxR * (k / 4), y = yP(vp);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.textAlign = "right"; ctx.fillText(vp.toFixed(0) + "万", padL - 4, y + 3);
          ctx.textAlign = "left"; ctx.fillText(vr.toFixed(1) + "%", w - padR + 4, y + 3);
        }
        ds.forEach((d, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          const y = yP(d.price_wan);
          const col = d.price_wan >= 8 ? "#a78bfa" : (d.price_wan >= 6 ? "#38bdf8" : (d.price_wan >= 4 ? "#2dd4bf" : "#94a3b8"));
          ctx.fillStyle = hi === i ? "#f59e0b" : col;
          ctx.globalAlpha = hi === i ? 0.95 : 0.72;
          ctx.fillRect(x, y, bw, h - padB - y);
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#93a4c4"; ctx.textAlign = "center"; ctx.font = "10px sans-serif";
          ctx.fillText(d.name.replace("区", "").slice(0, 2), x + bw / 2, h - 10);
        });
        // Rent yield line
        ctx.beginPath();
        ds.forEach((d, i) => {
          const cx = padL + i * slot + slot / 2;
          const cy = yR(d.rent_yield);
          if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
        });
        ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 2; ctx.stroke();
        ds.forEach((d, i) => {
          const cx = padL + i * slot + slot / 2;
          ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(cx, yR(d.rent_yield), hi === i ? 4 : 2.5, 0, Math.PI * 2); ctx.fill();
        });
      }
      renderDist(null);
      if (tt2) {
        c2.onmousemove = e => {
          const rect = c2.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
          renderDist(idx);
          const d = ds[idx];
          tt2.innerHTML = `<div style="font-weight:700;margin-bottom:2px;">${d.name}（${d.tier}）</div>
            <div>参考均价：<b>${d.price_wan.toFixed(1)} 万/㎡</b> · 租金回报：<b>${d.rent_yield.toFixed(2)}%</b></div>
            <div style="color:#93a4c4;">${d.tag}</div>`;
          tt2.style.display = "block";
          tt2.style.left = Math.max(6, mx + 14 + tt2.offsetWidth > rect.width ? mx - tt2.offsetWidth - 12 : mx + 12) + "px";
          tt2.style.top = "10px";
        };
        c2.onmouseleave = () => { tt2.style.display = "none"; renderDist(null); };
      }
    }
  }

  // ==================== QUANT TIMING INDICATORS & BUY/SELL SIGNAL ====================
  function renderQuantTiming() {
    const qt = D.quant_timing;
    if (!qt) return;
    const lvlCls = "qt-" + (qt.level || "hold_bull");
    const br = qt.breadth || {};
    const mb = qt.ma_breadth || {};
    const hs = (qt.indices || [])[0] || {};
    const scoreCls = qt.score >= 65 ? "c-up" : (qt.score < 40 ? "c-down" : (qt.level === "hot" ? "c-neu" : "c-acc"));

    const ovEl = document.getElementById("ovQuantBanner");
    if (ovEl) {
      ovEl.innerHTML = `
        <div class="qt-ov-strip ${lvlCls}">
          <div class="qt-ov-left">
            <span style="font-size:12px;color:var(--muted);">量化择时信号（${qt.date}）</span>
            <span class="qt-badge" style="font-size:13.5px;padding:3px 10px;">${qt.action}</span>
            <span class="qt-ov-meta">得分 <b class="${scoreCls}">${qt.score}/100</b>（${qt.total >= 0 ? "+" : ""}${qt.total}/${qt.max_abs}） · 建议仓位 <b>${qt.position}</b></span>
          </div>
          <button class="btn-ghost" id="btnGoBreadth">量化择时与选股 →</button>
        </div>
      `;
      const goBtn = document.getElementById("btnGoBreadth");
      if (goBtn) goBtn.onclick = () => switchView("radar");
    }

    const bnEl = document.getElementById("qtBanner");
    if (bnEl) {
      bnEl.innerHTML = `
        <div class="qt-banner ${lvlCls}">
          <div class="qt-top">
            <div class="qt-title-grp">
              <div style="font-size:12px;color:var(--muted);">🤖 量化择时信号与今日买卖建议 · 信号基准日：${qt.date}</div>
              <div class="qt-badge">${qt.action}</div>
            </div>
            <div class="qt-metrics-right">
              <div class="qt-score-box">
                <div class="qs-k">综合得分</div>
                <div class="qs-v ${scoreCls}">${qt.score}<span style="font-size:12px;color:var(--muted);">/100</span></div>
              </div>
              <div class="qt-score-box">
                <div class="qs-k">因子净分</div>
                <div class="qs-v">${qt.total >= 0 ? "+" : ""}${qt.total}<span style="font-size:12px;color:var(--muted);"> / ±${qt.max_abs}</span></div>
              </div>
              <div class="qt-score-box">
                <div class="qs-k">建议目标仓位</div>
                <div class="qs-v c-acc" style="font-size:17px;">${qt.position}</div>
              </div>
            </div>
          </div>

          <div class="qt-kpis">
            <div class="qt-kpi"><div class="k">10日涨跌比 ADR10</div><div class="v ${br.adr10 >= 1.05 ? 'c-up' : (br.adr10 < 0.95 ? 'c-down' : '')}">${Number(br.adr10 || 0).toFixed(2)}</div><div class="s">当日 ADR1：${Number(br.adr1 || 0).toFixed(2)}</div></div>
            <div class="qt-kpi"><div class="k">麦克连 MCO</div><div class="v ${br.mco > 0 ? 'c-up' : (br.mco < 0 ? 'c-down' : '')}">${br.mco >= 0 ? '+' : ''}${Number(br.mco || 0).toFixed(1)}</div><div class="s">前值 ${br.mco_prev >= 0 ? '+' : ''}${Number(br.mco_prev || 0).toFixed(1)} · 5日ADL ${br.adl_5d_chg >= 0 ? '+' : ''}${br.adl_5d_chg || 0}</div></div>
            <div class="qt-kpi"><div class="k">沪深300 &gt; MA20 / MA60</div><div class="v ${mb.pct_ma20 >= 50 ? 'c-up' : 'c-down'}">${Number(mb.pct_ma20 || 0).toFixed(1)}% / ${Number(mb.pct_ma60 || 0).toFixed(1)}%</div><div class="s">20日新高 ${mb.new_high20 || 0} / 新低 ${mb.new_low20 || 0}</div></div>
            <div class="qt-kpi"><div class="k">全A成交量比</div><div class="v c-acc">${Number(br.amt_ratio || 0).toFixed(2)}x</div><div class="s">相对20日均额</div></div>
            <div class="qt-kpi"><div class="k">沪深300 RSI(14)</div><div class="v ${hs.rsi14 > 75 ? 'c-neu' : (hs.rsi14 < 30 ? 'c-up' : '')}">${Number(hs.rsi14 || 0).toFixed(1)}</div><div class="s">MACD：${hs.macd_state || '-'} · BIAS20：${hs.bias20 >= 0 ? '+' : ''}${Number(hs.bias20 || 0).toFixed(2)}%</div></div>
          </div>

          <div class="qt-summary">${qt.summary}</div>
          <ul class="qt-plan-list">
            ${(qt.plan || []).map(p => `<li>${p}</li>`).join("")}
          </ul>
          <div class="qt-disclaimer">⚠️ ${qt.disclaimer || "本信号由公开行情数据按固定规则自动计算，仅供量化研究与复盘参考，不构成任何投资建议。"}</div>
        </div>
      `;
    }

    const fBody = document.querySelector("#tblQtFactors tbody");
    if (fBody) {
      fBody.innerHTML = (qt.factors || []).map(f => {
        const s = Number(f.score || 0);
        const scCls = s >= 2 ? "sc-p2" : (s === 1 ? "sc-p1" : (s === 0 ? "sc-0" : (s === -1 ? "sc-m1" : "sc-m2")));
        const sTxt = (s > 0 ? "+" : "") + s;
        return `
          <tr>
            <td><span class="tag tag-cat">${f.group}</span></td>
            <td style="text-align:left;font-weight:600;">${f.name}</td>
            <td style="text-align:left;color:var(--text2);font-family:ui-monospace,Consolas,monospace;font-size:12px;">${f.value}</td>
            <td style="text-align:left;color:var(--text2);">${f.reading}</td>
            <td><span class="sc-pill ${scCls}">${sTxt}</span></td>
          </tr>
        `;
      }).join("");
    }

    const iBody = document.querySelector("#tblQtIndices tbody");
    if (iBody) {
      iBody.innerHTML = (qt.indices || []).map(ix => {
        const mCls = ix.macd_h >= 0 ? "c-up" : "c-down";
        const jNote = ix.j > 100 ? " c-neu" : (ix.j < 0 ? " c-up" : "");
        return `
          <tr>
            <td style="text-align:left;"><b>${ix.name}</b> <span class="c-muted" style="font-size:11px;">${ix.code}</span></td>
            <td><b>${Number(ix.close).toFixed(2)}</b></td>
            <td>${Number(ix.ma20).toFixed(2)} <span style="margin-left:4px;">${fmtPct(ix.bias20, 2)}</span></td>
            <td class="${ix.rsi14 > 75 ? 'c-neu' : (ix.rsi14 < 30 ? 'c-up' : '')}"><b>${Number(ix.rsi14).toFixed(1)}</b></td>
            <td><span class="${mCls}"><b>${ix.macd_state}</b></span> <span class="c-muted">(${ix.macd_h >= 0 ? '+' : ''}${Number(ix.macd_h).toFixed(2)})</span></td>
            <td>${Number(ix.k).toFixed(1)} / ${Number(ix.d).toFixed(1)} / <span class="${jNote}"><b>${Number(ix.j).toFixed(1)}</b></span></td>
            <td>${Number(ix.boll_pb).toFixed(1)}% <span class="c-muted">/ ${Number(ix.boll_bw).toFixed(2)}%</span></td>
            <td>${Number(ix.atr_pct).toFixed(2)}% <span class="c-muted">/ ${Number(ix.vol20).toFixed(1)}%</span></td>
          </tr>
        `;
      }).join("");
    }
  }

  function drawQuantCharts() {
    const qt = D.quant_timing;
    if (!qt) return;

    // 1. 40d McClellan Oscillator (bars) + ADL (line)
    const cM = document.getElementById("cQtMco");
    const ttM = document.getElementById("ttQtMco");
    const ms = qt.breadth && qt.breadth.series;
    if (cM && ms && ms.dates && ms.dates.length >= 2) {
      const pM = prepCanvas(cM);
      if (pM) {
        const { ctx, w, h } = pM;
        const n = ms.dates.length;
        const padL = 44, padR = 48, padT = 18, padB = 26;
        const pw = w - padL - padR, ph = h - padT - padB;
        const maxAbsM = Math.max(40, ...ms.mco.map(v => Math.abs(v))) * 1.15;
        const adlMin = Math.min(...ms.adl), adlMax = Math.max(...ms.adl);
        const adlPad = Math.max(200, (adlMax - adlMin) * 0.12);
        const loA = adlMin - adlPad, hiA = adlMax + adlPad;
        const slot = pw / n;
        const bw = Math.max(3, slot * 0.58);
        const xOf = i => padL + (i + 0.5) * slot;
        const yM = v => padT + ((maxAbsM - v) / (2 * maxAbsM)) * ph;
        const yA = v => padT + ((hiA - v) / (hiA - loA)) * ph;
        const upCol = cssVar("--up"), dnCol = cssVar("--down");

        function renderMco(hi) {
          ctx.clearRect(0, 0, w, h);
          const y0 = yM(0);
          ctx.strokeStyle = "rgba(148,163,184,0.22)"; ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(w - padR, y0); ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "right";
          ctx.fillText(`+${Math.round(maxAbsM)}`, padL - 5, padT + 8);
          ctx.fillText("0", padL - 5, y0 + 4);
          ctx.fillText(`-${Math.round(maxAbsM)}`, padL - 5, h - padB);
          ctx.textAlign = "left";
          ctx.fillStyle = "#7dd3fc";
          ctx.fillText(`${Math.round(hiA)}`, w - padR + 5, padT + 8);
          ctx.fillText(`${Math.round(loA)}`, w - padR + 5, h - padB);

          // MCO bars
          for (let i = 0; i < n; i++) {
            const v = ms.mco[i];
            const x = xOf(i) - bw / 2;
            const yv = yM(v);
            ctx.fillStyle = v >= 0 ? upCol : dnCol;
            ctx.globalAlpha = hi === i ? 0.98 : 0.62;
            ctx.fillRect(x, Math.min(yv, y0), bw, Math.max(1.5, Math.abs(yv - y0)));
          }
          ctx.globalAlpha = 1;

          // ADL line
          ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            if (i === 0) ctx.moveTo(xOf(i), yA(ms.adl[i]));
            else ctx.lineTo(xOf(i), yA(ms.adl[i]));
          }
          ctx.stroke();

          // X labels
          ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "center";
          const step = Math.max(1, Math.floor(n / 5));
          for (let i = 0; i < n; i += step) ctx.fillText(ms.dates[i].slice(5), xOf(i), h - 8);
          ctx.fillText(ms.dates[n - 1].slice(5), xOf(n - 1), h - 8);

          if (hi !== null) {
            const hx = xOf(hi);
            ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
            ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(hx, yA(ms.adl[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
          }
        }
        renderMco(null);
        if (ttM) {
          cM.onmousemove = e => {
            const rect = cM.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
            renderMco(idx);
            const mv = ms.mco[idx];
            ttM.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${ms.dates[idx]}</div>
              <div>McClellan：<b>${mv >= 0 ? "+" : ""}${mv.toFixed(1)}</b></div>
              <div>ADL 累计：<b>${ms.adl[idx]}</b></div>
              <div>全A成交额：<b>${ms.amt[idx]}亿</b></div>`;
            ttM.style.display = "block";
            ttM.style.left = Math.max(6, mx + 14 + ttM.offsetWidth > rect.width ? mx - ttM.offsetWidth - 12 : mx + 12) + "px";
            ttM.style.top = "10px";
          };
          cM.onmouseleave = () => { ttM.style.display = "none"; renderMco(null); };
        }
      }
    }

    // 2. 30d CSI300 % above MA20 / MA60
    const cB = document.getElementById("cQtMaBr");
    const ttB = document.getElementById("ttQtMaBr");
    const bs = qt.ma_breadth && qt.ma_breadth.series;
    if (cB && bs && bs.dates && bs.dates.length >= 2) {
      const pB = prepCanvas(cB);
      if (pB) {
        const { ctx, w, h } = pB;
        const n = bs.dates.length;
        const padL = 38, padR = 14, padT = 16, padB = 26;
        const pw = w - padL - padR, ph = h - padT - padB;
        const xOf = i => padL + (i / (n - 1)) * pw;
        const yOf = v => padT + ((100 - v) / 100) * ph;

        function renderMaBr(hi) {
          ctx.clearRect(0, 0, w, h);
          [20, 50, 80].forEach(lv => {
            const yl = yOf(lv);
            ctx.strokeStyle = lv === 50 ? "rgba(148,163,184,0.22)" : "rgba(245,158,11,0.32)";
            ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(padL, yl); ctx.lineTo(w - padR, yl); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "right";
            ctx.fillText(lv + "%", padL - 5, yl + 4);
          });
          ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "right";
          ctx.fillText("100%", padL - 5, padT + 6);
          ctx.fillText("0%", padL - 5, h - padB);

          // % > MA60
          ctx.strokeStyle = "#a78bfa"; ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            if (i === 0) ctx.moveTo(xOf(i), yOf(bs.pct_ma60[i]));
            else ctx.lineTo(xOf(i), yOf(bs.pct_ma60[i]));
          }
          ctx.stroke();

          // % > MA20
          ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2.2;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            if (i === 0) ctx.moveTo(xOf(i), yOf(bs.pct_ma20[i]));
            else ctx.lineTo(xOf(i), yOf(bs.pct_ma20[i]));
          }
          ctx.stroke();

          // X labels
          ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "center";
          const step = Math.max(1, Math.floor(n / 5));
          for (let i = 0; i < n; i += step) ctx.fillText(bs.dates[i].slice(5), xOf(i), h - 8);
          ctx.fillText(bs.dates[n - 1].slice(5), xOf(n - 1), h - 8);

          if (hi !== null) {
            const hx = xOf(hi);
            ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
            ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(hx, yOf(bs.pct_ma20[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#a78bfa"; ctx.beginPath(); ctx.arc(hx, yOf(bs.pct_ma60[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
          }
        }
        renderMaBr(null);
        if (ttB) {
          cB.onmousemove = e => {
            const rect = cB.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const idx = Math.max(0, Math.min(n - 1, Math.round(((mx - padL) / (rect.width - padL - padR)) * (n - 1))));
            renderMaBr(idx);
            ttB.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${bs.dates[idx]}</div>
              <div>站上 MA20 占比：<b>${bs.pct_ma20[idx].toFixed(1)}%</b></div>
              <div>站上 MA60 占比：<b>${bs.pct_ma60[idx].toFixed(1)}%</b></div>`;
            ttB.style.display = "block";
            ttB.style.left = Math.max(6, mx + 14 + ttB.offsetWidth > rect.width ? mx - ttB.offsetWidth - 12 : mx + 12) + "px";
            ttB.style.top = "10px";
          };
          cB.onmouseleave = () => { ttB.style.display = "none"; renderMaBr(null); };
        }
      }
    }
  }

  // ==================== INTRADAY 5-MIN VOLUME & SECTOR FLOW (盘面) ====================
  function renderIntradayAndSectorFlow() {
    const iv = D.intraday_volume;
    const sf = D.sector_flow;
    if (iv) {
      const subEl = document.getElementById("ivSub");
      const isIntra = !!iv.is_intraday;
      const asOf = iv.as_of_time || "15:00";
      if (subEl) {
        subEl.textContent = isIntra
          ? `🟢 盘中实时截至 ${asOf}：今日 ${iv.today_date}（${iv.today_source}） vs 前日 ${iv.prev_date} 同期对比。`
          : `今日 ${iv.today_date}（${iv.today_source}） vs 前一交易日 ${iv.prev_date}（${iv.prev_source}） · 两市5分钟成交额对比。`;
      }
      const kEl = document.getElementById("ivKpis");
      if (kEl) {
        const sToday = iv.sync_today_yi !== undefined ? iv.sync_today_yi : iv.today_total_yi;
        const sPrev = iv.sync_prev_yi !== undefined ? iv.sync_prev_yi : iv.prev_total_yi;
        const sDelta = iv.sync_delta_yi !== undefined ? iv.sync_delta_yi : iv.delta_yi;
        const sDp = iv.sync_delta_pct !== undefined ? iv.sync_delta_pct : iv.delta_pct;
        const dCls = sDelta >= 0 ? "c-up" : "c-down";
        const proj = iv.projected_total_yi || sToday;
        kEl.innerHTML = `
          <div class="qt-kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:8px;">
            <div class="qt-kpi"><div class="k">${isIntra ? `截至 ${asOf} 成交` : "今日两市总成交"}</div><div class="v">${Number(sToday).toFixed(0)}亿</div><div class="s">${isIntra ? `预计全天 ${Number(proj).toFixed(0)}亿` : iv.today_date}</div></div>
            <div class="qt-kpi"><div class="k">${isIntra ? `前日 ${asOf} 同期` : "前日两市总成交"}</div><div class="v">${Number(sPrev).toFixed(0)}亿</div><div class="s">${isIntra ? `前日全天 ${Number(iv.prev_total_yi).toFixed(0)}亿` : iv.prev_date}</div></div>
            <div class="qt-kpi"><div class="k">${isIntra ? "同期量能增减" : "较前日增减额"}</div><div class="v ${dCls}">${sDelta >= 0 ? '+' : ''}${Number(sDelta).toFixed(1)}亿</div><div class="s">量能变化率 ${sDp >= 0 ? '+' : ''}${Number(sDp).toFixed(2)}%</div></div>
            <div class="qt-kpi"><div class="k">放量最显著时段</div><div class="v c-neu">${(iv.slots || []).find(s => s.is_peak_surge)?.label || "全天均衡"}</div><div class="s">关注该时段资金承接</div></div>
          </div>
          <div class="iv-slots">
            ${(iv.slots || []).map(s => `
              <div class="iv-slot ${s.is_peak_surge ? 'peak' : ''}">
                <div class="sl-t"><span>${s.label}</span>${s.is_peak_surge ? '<span style="color:#fde68a;font-weight:700;">🔥 峰值放量</span>' : ''}</div>
                <div class="sl-v">${Number(s.today_yi).toFixed(0)}亿 <span class="c-muted" style="font-size:11px;font-weight:400;">/ 昨${Number(s.prev_yi).toFixed(0)}亿</span></div>
                <div class="sl-d ${s.delta_yi >= 0 ? 'c-up' : 'c-down'}">${s.delta_yi >= 0 ? '+' : ''}${Number(s.delta_yi).toFixed(1)}亿 (${s.delta_pct >= 0 ? '+' : ''}${Number(s.delta_pct).toFixed(1)}%)</div>
              </div>
            `).join("")}
          </div>
        `;
      }
    }
    if (sf) {
      const sn = document.getElementById("sfSourceNote");
      if (sn) sn.textContent = `数据源：${sf.source}（${sf.date}），按较前日成交额增量排序。`;
      const sm = document.getElementById("sfSummary");
      if (sm) sm.textContent = "🧭 " + (sf.surge_summary || "");
      const renderRows = arr => {
        const maxD = Math.max(1, ...(arr || []).map(x => Math.abs(Number(x.amt_delta_yi || 0))));
        return (arr || []).map(x => `
        <tr>
          <td style="text-align:left;font-weight:600;">${x.name}</td>
          <td>${fmtPct(x.pct1d)}</td>
          <td>${Number(x.amt_yi).toFixed(1)}亿</td>
          ${dbarTd(`<b class="${x.amt_delta_yi >= 0 ? 'c-up' : 'c-down'}">${x.amt_delta_yi >= 0 ? '+' : ''}${Number(x.amt_delta_yi).toFixed(1)}亿</b>`, x.amt_delta_yi, maxD, x.amt_delta_yi >= 0 ? "up" : "down")}
          <td>${x.amt_delta_pct >= 0 ? '+' : ''}${Number(x.amt_delta_pct).toFixed(1)}%</td>
        </tr>
      `).join("") || `<tr><td colspan="5" class="c-muted">暂无符合条件板块</td></tr>`;
      };
      const bIn = document.querySelector("#tblSfInflow tbody");
      const bOut = document.querySelector("#tblSfOutflow tbody");
      if (bIn) bIn.innerHTML = renderRows(sf.inflow_top);
      if (bOut) bOut.innerHTML = renderRows(sf.outflow_top);
    }
  }

  function drawIntradayVolChart() {
    const iv = D.intraday_volume;
    const c = document.getElementById("cIntradayVol");
    const tt = document.getElementById("ttIntradayVol");
    if (!iv || !c || !iv.times || iv.times.length < 2) return;
    const p = prepCanvas(c);
    if (!p) return;
    const { ctx, w, h } = p;
    const n = iv.times.length;
    const padL = 44, padR = 52, padT = 18, padB = 26;
    const pw = w - padL - padR, ph = h - padT - padB;
    const maxBar = Math.max(100, ...iv.today_bar_yi.filter(v => v !== null && v !== undefined), ...iv.prev_bar_yi.filter(v => v !== null && v !== undefined)) * 1.15;
    const maxCum = Math.max(1000, ...iv.today_cum_yi.filter(v => v !== null && v !== undefined), ...iv.prev_cum_yi.filter(v => v !== null && v !== undefined)) * 1.08;
    const slot = pw / n;
    const bw = Math.max(2, slot * 0.38);
    const xOf = i => padL + (i + 0.5) * slot;
    const yB = v => padT + ph - (v / maxBar) * ph;
    const yC = v => padT + ph - (v / maxCum) * ph;

    function render(hi) {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(148,163,184,0.14)"; ctx.lineWidth = 1;
      for (let g = 0; g <= 3; g++) {
        const yg = padT + (g / 3) * ph;
        ctx.beginPath(); ctx.moveTo(padL, yg); ctx.lineTo(w - padR, yg); ctx.stroke();
      }
      ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "right";
      ctx.fillText(`${Math.round(maxBar)}亿`, padL - 4, padT + 8);
      ctx.fillText("0", padL - 4, h - padB);
      ctx.textAlign = "left"; ctx.fillStyle = "#fbbf24";
      ctx.fillText(`${Math.round(maxCum)}亿`, w - padR + 5, padT + 8);
      ctx.fillText("0", w - padR + 5, h - padB);

      // Bars: prev (left half) and today (right half; skip null future intraday slots)
      for (let i = 0; i < n; i++) {
        const cx = xOf(i);
        const vp = iv.prev_bar_yi[i];
        if (vp !== null && vp !== undefined) {
          ctx.fillStyle = hi === i ? "rgba(203,213,225,0.75)" : "rgba(148,163,184,0.36)";
          ctx.fillRect(cx - bw - 0.5, yB(vp), bw, padT + ph - yB(vp));
        }
        const vt = iv.today_bar_yi[i];
        if (vt !== null && vt !== undefined) {
          ctx.fillStyle = hi === i ? "#7dd3fc" : "#38bdf8";
          ctx.globalAlpha = hi === i ? 0.98 : 0.72;
          ctx.fillRect(cx + 0.5, yB(vt), bw, padT + ph - yB(vt));
          ctx.globalAlpha = 1;
        }
      }

      // Prev cum dashed line
      ctx.strokeStyle = "#94a3b8"; ctx.lineWidth = 1.6; ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(xOf(i), yC(iv.prev_cum_yi[i] || 0));
        else ctx.lineTo(xOf(i), yC(iv.prev_cum_yi[i] || 0));
      }
      ctx.stroke(); ctx.setLineDash([]);

      // Today cum solid line (stop cleanly at latest live bar)
      ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 2.2;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) {
        const vc = iv.today_cum_yi[i];
        if (vc === null || vc === undefined) continue;
        if (!started) { ctx.moveTo(xOf(i), yC(vc)); started = true; }
        else ctx.lineTo(xOf(i), yC(vc));
      }
      ctx.stroke();

      // X labels
      ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "center";
      [0, 5, 11, 17, 23, 29, 35, 41, 47].forEach(i => {
        if (i < n) ctx.fillText(iv.times[i], xOf(i), h - 8);
      });

      if (hi !== null) {
        const hx = xOf(hi);
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
        const hc = iv.today_cum_yi[hi];
        if (hc !== null && hc !== undefined) {
          ctx.fillStyle = "#f59e0b"; ctx.beginPath(); ctx.arc(hx, yC(hc), 3.5, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    render(null);
    if (tt) {
      c.onmousemove = e => {
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
        render(idx);
        const tbv = iv.today_bar_yi[idx];
        const tcv = iv.today_cum_yi[idx];
        const pbv = iv.prev_bar_yi[idx] || 0;
        const pcv = iv.prev_cum_yi[idx] || 0;
        if (tbv === null || tbv === undefined) {
          tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${iv.times[idx]}（尚未到达）</div>
            <div>昨日单Bar：<b>${pbv.toFixed(1)}亿</b> · 昨日累计：<b>${pcv.toFixed(0)}亿</b></div>`;
        } else {
          const diff = tbv - pbv;
          const cdiff = (tcv || 0) - pcv;
          tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${iv.times[idx]}（5分钟 Bar）</div>
            <div>今日单Bar：<b>${tbv.toFixed(1)}亿</b> · 昨日：<b>${pbv.toFixed(1)}亿</b>（${diff >= 0 ? '+' : ''}${diff.toFixed(1)}亿）</div>
            <div>今日累计：<b>${(tcv || 0).toFixed(0)}亿</b> · 昨日：<b>${pcv.toFixed(0)}亿</b>（${cdiff >= 0 ? '+' : ''}${cdiff.toFixed(0)}亿）</div>`;
        }
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > rect.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = "10px";
      };
      c.onmouseleave = () => { tt.style.display = "none"; render(null); };
    }
  }

  // ==================== NATIONAL TEAM TRACKING (国家队动向) ====================
  function renderNationalTeam() {
    const nt = D.national_team;
    if (!nt || !nt.summary) return;
    const sm = nt.summary;
    const tfCls = sm.today_est_flow_yi >= 0 ? "c-up" : "c-down";
    const mtdCls = sm.mtd_est_flow_yi >= 0 ? "c-up" : "c-down";

    const bn = document.getElementById("ntBanner");
    if (bn) {
      bn.innerHTML = `
        <div class="nt-banner">
          <div class="qt-top">
            <div class="qt-title-grp">
              <div style="font-size:12px;color:var(--muted);">🛡️ 国家队持仓与护盘动向 · 数据源：${nt.data_source} · 更新：${nt.updated_at}</div>
              <div class="qt-badge" style="background:rgba(245,158,11,0.18);border-color:rgba(245,158,11,0.45);color:#fde68a;">${sm.signal_label}</div>
            </div>
            <div class="qt-metrics-right">
              <div class="qt-score-box">
                <div class="qs-k">估算ETF仓位</div>
                <div class="qs-v c-neu">${Number(sm.est_position_pct).toFixed(1)}%</div>
              </div>
              <div class="qt-score-box">
                <div class="qs-k">今日估算买卖</div>
                <div class="qs-v ${tfCls}">${sm.today_est_flow_yi >= 0 ? '+' : ''}${Number(sm.today_est_flow_yi).toFixed(1)}亿</div>
              </div>
              <div class="qt-score-box">
                <div class="qs-k">12月累计净流向</div>
                <div class="qs-v ${mtdCls}">${sm.mtd_est_flow_yi >= 0 ? '+' : ''}${Number(sm.mtd_est_flow_yi).toFixed(1)}亿</div>
              </div>
            </div>
          </div>

          <div class="nt-pos-wrap">
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text2);margin-bottom:4px;">
              <span>类平准 8 大核心 ETF 估算仓位水位（基准 1 万亿参考弹药池）：<b>${sm.position_label}</b></span>
              <span><b>${Number(sm.nt_etf_est_mv_yi).toFixed(0)}亿</b> / ${Number(sm.position_pool_yi).toFixed(0)}亿</span>
            </div>
            <div class="nt-pos-bar"><div class="nt-pos-fill" style="width:${Math.min(100, sm.est_position_pct)}%"></div></div>
          </div>

          <div class="qt-kpis" style="grid-template-columns:repeat(4,1fr);">
            <div class="qt-kpi"><div class="k">直接重仓 A 股 (2026Q3)</div><div class="v">${Number(sm.direct_q3_mv_yi).toFixed(0)}亿</div><div class="s">共 ${sm.direct_stock_cnt} 只披露重仓股</div></div>
            <div class="qt-kpi"><div class="k">8 大核心 ETF 总规模</div><div class="v">${Number(sm.etf_total_mv_yi).toFixed(0)}亿</div><div class="s">国家队估算持有 ${Number(sm.nt_etf_est_mv_yi).toFixed(0)}亿</div></div>
            <div class="qt-kpi"><div class="k">Q4 以来估算新增 ETF</div><div class="v ${sm.q4_est_flow_yi >= 0 ? 'c-up' : 'c-down'}">${sm.q4_est_flow_yi >= 0 ? '+' : ''}${Number(sm.q4_est_flow_yi).toFixed(1)}亿</div><div class="s">相对 2026-09-30 份额增量</div></div>
            <div class="qt-kpi"><div class="k">当日流向测算口径</div><div class="v c-acc" style="font-size:12.5px;">${sm.today_method}</div><div class="s">历史日按 T+1 份额变动实测</div></div>
          </div>

          <div class="qt-summary">${sm.signal_note}</div>
          <div class="qt-disclaimer">📐 测算口径：${sm.methodology}<br/>⚠️ ${sm.disclaimer}</div>
        </div>
      `;
    }

    const eb = document.querySelector("#tblNtEtfs tbody");
    if (eb) {
      eb.innerHTML = (nt.etfs || []).map(e => {
        const tagCls = e.status_tag.includes("护盘") ? "nt-tag-surge" : (e.status_tag.includes("温和") ? "nt-tag-warm" : "nt-tag-norm");
        return `
          <tr>
            <td style="text-align:left;"><b>${e.name}</b> <span class="c-muted" style="font-size:11px;">${e.code}</span></td>
            <td>${Number(e.close).toFixed(3)}</td>
            <td>${fmtPct(e.pct)}</td>
            <td><b>${Number(e.amt_yi).toFixed(2)}亿</b></td>
            <td class="${e.vol_ratio >= 2 ? 'c-neu' : ''}"><b>${Number(e.vol_ratio).toFixed(2)}x</b></td>
            <td>${Number(e.shares_yi).toFixed(2)}</td>
            <td class="${e.mtd_share_chg_yi >= 0 ? 'c-up' : 'c-down'}">${e.mtd_share_chg_yi >= 0 ? '+' : ''}${Number(e.mtd_share_chg_yi).toFixed(2)}</td>
            <td>${Number(e.mv_yi).toFixed(0)}亿</td>
            <td><b>${Number(e.nt_est_mv_yi).toFixed(0)}亿</b></td>
            <td><span class="${tagCls}">${e.status_tag}</span></td>
          </tr>
        `;
      }).join("");
    }

    const db = document.querySelector("#tblNtDirect tbody");
    if (db) {
      db.innerHTML = (nt.direct_holdings || []).map(h => `
        <tr>
          <td style="text-align:left;"><b>${h.name}</b> <span class="c-muted" style="font-size:11px;">${h.raw_code}</span></td>
          <td><span class="tag tag-cat">${h.industry}</span></td>
          <td>${Number(h.shares_yi).toFixed(2)}</td>
          <td>${Number(h.float_pct).toFixed(2)}%</td>
          <td>${Number(h.q3_mv_yi).toFixed(1)}亿</td>
          <td>${h.close ? Number(h.close).toFixed(2) : "—"}</td>
          <td>${fmtPct(h.pct1d || 0)}</td>
          <td><b>${Number(h.live_mv_yi || h.q3_mv_yi).toFixed(1)}亿</b></td>
          <td class="${(h.day_pnl_yi || 0) >= 0 ? 'c-up' : 'c-down'}"><b>${(h.day_pnl_yi || 0) >= 0 ? '+' : ''}${Number(h.day_pnl_yi || 0).toFixed(2)}亿</b></td>
        </tr>
      `).join("");
    }
  }

  function drawNationalTeamChart() {
    const nt = D.national_team;
    const c = document.getElementById("cNtFlow");
    const tt = document.getElementById("ttNtFlow");
    const rows = (nt && nt.daily_flow) || [];
    if (!c || rows.length < 2) return;
    const p = prepCanvas(c);
    if (!p) return;
    const { ctx, w, h } = p;
    const n = rows.length;
    const padL = 48, padR = 52, padT = 18, padB = 26;
    const pw = w - padL - padR, ph = h - padT - padB;
    const maxAbsF = Math.max(40, ...rows.map(r => Math.abs(r.net_yi))) * 1.18;
    const cumMin = Math.min(0, ...rows.map(r => r.cum_yi));
    const cumMax = Math.max(50, ...rows.map(r => r.cum_yi));
    const cumPad = (cumMax - cumMin) * 0.14;
    const loC = cumMin - cumPad, hiC = cumMax + cumPad;
    const slot = pw / n;
    const bw = Math.max(6, slot * 0.56);
    const xOf = i => padL + (i + 0.5) * slot;
    const yF = v => padT + ((maxAbsF - v) / (2 * maxAbsF)) * ph;
    const yC = v => padT + ((hiC - v) / (hiC - loC)) * ph;
    const upCol = cssVar("--up"), dnCol = cssVar("--down");

    function render(hi) {
      ctx.clearRect(0, 0, w, h);
      const y0 = yF(0);
      ctx.strokeStyle = "rgba(148,163,184,0.25)"; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(w - padR, y0); ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "right";
      ctx.fillText(`+${Math.round(maxAbsF)}亿`, padL - 5, padT + 8);
      ctx.fillText("0", padL - 5, y0 + 4);
      ctx.fillText(`-${Math.round(maxAbsF)}亿`, padL - 5, h - padB);
      ctx.textAlign = "left"; ctx.fillStyle = "#7dd3fc";
      ctx.fillText(`${Math.round(hiC)}亿`, w - padR + 5, padT + 8);
      ctx.fillText(`${Math.round(loC)}亿`, w - padR + 5, h - padB);

      for (let i = 0; i < n; i++) {
        const v = rows[i].net_yi;
        const yv = yF(v);
        ctx.fillStyle = v >= 0 ? upCol : dnCol;
        ctx.globalAlpha = hi === i ? 0.98 : 0.68;
        ctx.fillRect(xOf(i) - bw / 2, Math.min(yv, y0), bw, Math.max(1.5, Math.abs(yv - y0)));
      }
      ctx.globalAlpha = 1;

      ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(xOf(i), yC(rows[i].cum_yi));
        else ctx.lineTo(xOf(i), yC(rows[i].cum_yi));
      }
      ctx.stroke();

      ctx.fillStyle = "#93a4c4"; ctx.font = "10.5px sans-serif"; ctx.textAlign = "center";
      const step = Math.max(1, Math.floor(n / 6));
      for (let i = 0; i < n; i += step) ctx.fillText(rows[i].date.slice(5), xOf(i), h - 8);
      ctx.fillText(rows[n - 1].date.slice(5), xOf(n - 1), h - 8);

      if (hi !== null) {
        const hx = xOf(hi);
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
        ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(hx, yC(rows[hi].cum_yi), 3.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    render(null);
    if (tt) {
      c.onmousemove = e => {
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const idx = Math.max(0, Math.min(n - 1, Math.floor(((mx - padL) / (rect.width - padL - padR)) * n)));
        render(idx);
        const r = rows[idx];
        tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${r.date} <span style="color:#fde68a;font-weight:400;">(${r.method})</span></div>
          <div>当日估算净买卖：<b>${r.net_yi >= 0 ? '+' : ''}${r.net_yi.toFixed(2)}亿</b></div>
          <div>累计净流向：<b>${r.cum_yi >= 0 ? '+' : ''}${r.cum_yi.toFixed(2)}亿</b></div>
          <div>8大ETF总成交：<b>${r.etf_amt_yi.toFixed(1)}亿</b> · 沪深300：<b>${r.hs300_pct >= 0 ? '+' : ''}${r.hs300_pct.toFixed(2)}%</b></div>`;
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > rect.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = "10px";
      };
      c.onmouseleave = () => { tt.style.display = "none"; render(null); };
    }
  }

  // ==================== SQUARIFIED TREEMAP SECTOR HEATMAP ====================
  function squarifyLayout(items, x, y, w, h) {
    if (!items.length || w <= 1 || h <= 1) return [];
    const total = items.reduce((s, it) => s + it.val, 0) || 1;
    const scaled = items.map(it => ({ ...it, area: (it.val / total) * w * h }));
    const rects = [];
    function worst(row, side) {
      if (!row.length || side <= 0) return Infinity;
      const sum = row.reduce((a, b) => a + b.area, 0);
      const maxA = Math.max(...row.map(b => b.area));
      const minA = Math.min(...row.map(b => b.area));
      const s2 = side * side;
      return Math.max((s2 * maxA) / (sum * sum), (sum * sum) / (s2 * minA));
    }
    let rx = x, ry = y, rw = w, rh = h;
    let idx = 0;
    while (idx < scaled.length) {
      const horiz = rw >= rh;
      const side = Math.min(rw, rh);
      const row = [scaled[idx++]];
      while (idx < scaled.length) {
        const next = scaled[idx];
        if (worst([...row, next], side) <= worst(row, side)) {
          row.push(next); idx++;
        } else break;
      }
      const rowSum = row.reduce((a, b) => a + b.area, 0);
      if (horiz) {
        const colW = rowSum / rh;
        let cy = ry;
        row.forEach(it => {
          const ch = it.area / colW;
          rects.push({ x: rx, y: cy, w: colW, h: ch, item: it });
          cy += ch;
        });
        rx += colW; rw -= colW;
      } else {
        const rowH = rowSum / rw;
        let cx = rx;
        row.forEach(it => {
          const cw = it.area / rowH;
          rects.push({ x: cx, y: ry, w: cw, h: rowH, item: it });
          cx += cw;
        });
        ry += rowH; rh -= rowH;
      }
    }
    return rects;
  }

  function heatBgColor(v, cap) {
    const t = Math.min(1, Math.abs(v) / cap);
    const upRgb = usColors ? [16, 165, 115] : [225, 52, 82];
    const dnRgb = usColors ? [225, 52, 82] : [16, 165, 115];
    const base = [24, 34, 56];
    const target = v > 0.01 ? upRgb : (v < -0.01 ? dnRgb : base);
    const mix = 0.24 + t * 0.62;
    const r = Math.round(base[0] + (target[0] - base[0]) * mix);
    const g = Math.round(base[1] + (target[1] - base[1]) * mix);
    const b = Math.round(base[2] + (target[2] - base[2]) * mix);
    return `rgb(${r},${g},${b})`;
  }

  function renderSectorHeatmap(containerId, mode) {
    const el = document.getElementById(containerId);
    const secs = (D.sector_flow && D.sector_flow.all_sectors) || [];
    if (!el || !secs.length) return;
    const W = el.clientWidth;
    const H = el.clientHeight || 280;
    if (W < 60) return;

    const prepared = secs
      .map(s => ({ ...s, val: Math.max(10, Number(s.amt_yi || 0)) }))
      .sort((a, b) => b.val - a.val);
    const rects = squarifyLayout(prepared, 0, 0, W, H);
    const cap = mode === "delta" ? 28 : 3.2;

    el.innerHTML = rects.map((rc, i) => {
      const s = rc.item;
      const metric = mode === "delta" ? Number(s.amt_delta_pct || 0) : Number(s.pct1d || 0);
      const bg = heatBgColor(metric, cap);
      const showVal = rc.w >= 48 && rc.h >= 34;
      const showAmt = rc.w >= 76 && rc.h >= 54;
      const fs = rc.w >= 115 && rc.h >= 72 ? 13 : (rc.w >= 72 ? 11.5 : 10);
      const mTxt = `${metric >= 0 ? "+" : ""}${metric.toFixed(mode === "delta" ? 1 : 2)}%`;
      return `<div class="tm-cell" data-idx="${i}" style="left:${rc.x.toFixed(1)}px;top:${rc.y.toFixed(1)}px;width:${rc.w.toFixed(1)}px;height:${rc.h.toFixed(1)}px;background:${bg};">
        <div class="tm-name" style="font-size:${fs}px;">${rc.w >= 34 ? s.name : ""}</div>
        ${showVal ? `<div class="tm-val" style="font-size:${Math.max(10, fs - 1.5)}px;">${mTxt}</div>` : ""}
        ${showAmt ? `<div class="tm-amt">${Number(s.amt_yi).toFixed(0)}亿</div>` : ""}
      </div>`;
    }).join("") + `<div class="tm-tt"></div>`;

    const tt = el.querySelector(".tm-tt");
    el.querySelectorAll(".tm-cell").forEach(cell => {
      const s = rects[Number(cell.dataset.idx)].item;
      cell.onmousemove = e => {
        const er = el.getBoundingClientRect();
        const mx = e.clientX - er.left;
        const my = e.clientY - er.top;
        tt.innerHTML = `<div style="font-weight:700;margin-bottom:3px;">${s.name} <span class="c-muted">(${s.code})</span></div>
          <div>当日涨跌：<b>${fmtPct(s.pct1d)}</b></div>
          <div>今日成交额：<b>${Number(s.amt_yi).toFixed(1)} 亿</b></div>
          <div>较前日放量：<b class="${s.amt_delta_yi >= 0 ? 'c-up' : 'c-down'}">${s.amt_delta_yi >= 0 ? '+' : ''}${Number(s.amt_delta_yi).toFixed(1)}亿 (${s.amt_delta_pct >= 0 ? '+' : ''}${Number(s.amt_delta_pct).toFixed(1)}%)</b></div>
          <div style="color:#7dd3fc;margin-top:3px;font-size:11px;">点击跳转检索「${s.name}」相关新闻 ↗</div>`;
        tt.style.display = "block";
        tt.style.left = Math.max(6, mx + 14 + tt.offsetWidth > er.width ? mx - tt.offsetWidth - 12 : mx + 12) + "px";
        tt.style.top = Math.max(6, my + 14 + tt.offsetHeight > er.height ? my - tt.offsetHeight - 10 : my + 10) + "px";
      };
      cell.onmouseleave = () => { tt.style.display = "none"; };
      cell.onclick = () => {
        newsState.q = s.name;
        const nf = document.getElementById("nfSearch");
        if (nf) nf.value = s.name;
        switchView("news");
        renderNewsViews();
      };
    });
  }

  function renderAllHeatmaps() {
    renderSectorHeatmap("ovHeatmap", curOvHmMode);
    renderSectorHeatmap("brHeatmap", curBrHmMode);
  }

  // ==================== UNIVERSAL SORTABLE TABLES ====================
  function parseSortVal(txt) {
    const clean = String(txt || "").replace(/[,\s亿万%x°C元年板]/g, "").replace(/^\+/, "");
    const m = clean.match(/-?\d+(\.\d+)?/);
    if (m && clean.replace(m[0], "").length <= 3) return { num: true, v: parseFloat(m[0]) };
    return { num: false, v: String(txt || "").trim() };
  }

  function initSortableTables() {
    document.querySelectorAll("table.sortable-tbl").forEach(tbl => {
      if (tbl.dataset.sortBound) return;
      tbl.dataset.sortBound = "1";
      const ths = tbl.querySelectorAll("thead th");
      ths.forEach((th, colIdx) => {
        th.classList.add("sortable");
        th.insertAdjacentHTML("beforeend", `<span class="sort-ico">↕</span>`);
        th.onclick = () => {
          const tb = tbl.querySelector("tbody");
          if (!tb) return;
          const rows = [...tb.querySelectorAll("tr")];
          if (rows.length < 2) return;
          const asc = !th.classList.contains("sort-asc");
          ths.forEach(t => {
            t.classList.remove("sort-asc", "sort-desc");
            const ico = t.querySelector(".sort-ico");
            if (ico) ico.textContent = "↕";
          });
          th.classList.add(asc ? "sort-asc" : "sort-desc");
          const ico = th.querySelector(".sort-ico");
          if (ico) ico.textContent = asc ? "▲" : "▼";
          rows.sort((a, b) => {
            const ta = a.children[colIdx] ? a.children[colIdx].textContent : "";
            const tb2 = b.children[colIdx] ? b.children[colIdx].textContent : "";
            const pa = parseSortVal(ta), pb = parseSortVal(tb2);
            if (pa.num && pb.num) return asc ? pa.v - pb.v : pb.v - pa.v;
            return asc ? String(pa.v).localeCompare(String(pb.v), "zh") : String(pb.v).localeCompare(String(pa.v), "zh");
          });
          rows.forEach(r => tb.appendChild(r));
        };
      });
    });
  }

  // ==================== COMMAND PALETTE (Ctrl+K) ====================
  const VIEW_TITLES = {
    overview: "全景晨报",
    plan: "日历与交易计划",
    breadth: "盘面 · 分时量能与热力图",
    national: "国家队动向",
    radar: "量化选股雷达",
    news: "新闻情报中心",
    rumors: "小作文收集",
    reports: "最新研报",
    cb: "可转债行情与策略",
    shprop: "上海房地产行情",
  };
  let cmdActiveIdx = 0;
  let cmdCurrentItems = [];

  function buildCmdIndex() {
    const out = [];
    Object.entries(VIEW_TITLES).forEach(([id, label]) => {
      out.push({ grp: "页面直达", title: label, meta: "切换视图", q: `${label} ${id}`, run: () => switchView(id) });
    });
    ((D.sector_flow && D.sector_flow.all_sectors) || []).forEach(s => {
      out.push({
        grp: "申万行业板块", title: `${s.name}（${s.pct1d >= 0 ? "+" : ""}${Number(s.pct1d).toFixed(2)}%）`,
        meta: `${Number(s.amt_yi).toFixed(0)}亿`, q: `${s.name} ${s.code} 行业 板块`,
        run: () => { newsState.q = s.name; const el = document.getElementById("nfSearch"); if (el) el.value = s.name; switchView("news"); renderNewsViews(); }
      });
    });
    const stockSeen = new Set();
    [D.ladder, D.top_turnover, D.hs300_heavy, (D.national_team && D.national_team.direct_holdings), (D.sh_property && D.sh_property.stock_pulses)].forEach((arr, gi) => {
      (arr || []).forEach(st => {
        if (!st || !st.code || stockSeen.has(st.code)) return;
        stockSeen.add(st.code);
        const dest = gi === 3 ? "national" : (gi === 4 ? "shprop" : "breadth");
        out.push({
          grp: "重点个股", title: `${st.name} ${st.code}${st.industry ? " · " + st.industry : ""}`,
          meta: st.pct !== undefined ? `${st.pct >= 0 ? "+" : ""}${Number(st.pct).toFixed(2)}%` : (st.pct1d !== undefined ? `${st.pct1d >= 0 ? "+" : ""}${Number(st.pct1d).toFixed(2)}%` : "标的"),
          q: `${st.name} ${st.code} ${st.industry || ""} ${(st.concepts || []).join(" ")}`,
          run: () => switchView(dest)
        });
      });
    });
    (D.news || []).forEach(n => {
      out.push({
        grp: "新闻情报", title: n.title, meta: `${n.event_date || ""} · ${n.source_name}`,
        q: `${n.title} ${n.category || ""} ${(n.sectors || []).join(" ")}`,
        run: () => { newsState.q = n.title.slice(0, 10); const el = document.getElementById("nfSearch"); if (el) el.value = newsState.q; switchView("news"); renderNewsViews(); }
      });
    });
    ((D.sh_property && D.sh_property.news) || []).forEach(n => {
      out.push({
        grp: "房地产新闻", title: n.title, meta: `${n.event_date || ""} · ${n.source_name}`,
        q: `${n.title} ${n.tag || ""} 房地产 上海 楼市`,
        run: () => { shNewsQuery = n.title.slice(0, 8); const el = document.getElementById("shNewsSearch"); if (el) el.value = shNewsQuery; switchView("shprop"); renderShPropNews(); }
      });
    });
    (D.rumors || []).forEach(r => {
      out.push({
        grp: "小作文收集", title: r.rumor_title, meta: r.sector_name || "",
        q: `${r.rumor_title} ${r.sector_name || ""}`,
        run: () => { rumorState.q = r.sector_name || r.rumor_title.slice(0, 8); const el = document.getElementById("rfSearch"); if (el) el.value = rumorState.q; switchView("rumors"); renderRumors(); }
      });
    });
    (D.research_reports || []).forEach(rp => {
      out.push({
        grp: "最新研报", title: rp.title, meta: `${rp.broker} · ${rp.pub_date}`,
        q: `${rp.title} ${rp.broker} ${rp.sector_name}`,
        run: () => { repState.q = rp.sector_name.split("/")[0].trim(); const el = document.getElementById("rpSearch"); if (el) el.value = repState.q; switchView("reports"); renderReports(); }
      });
    });
    if (D.convertible_bonds) {
      const cbSeen = new Set();
      [D.convertible_bonds.pool_dblow, D.convertible_bonds.pool_lowprice, D.convertible_bonds.pool_no_redeem, D.convertible_bonds.pool_discount].forEach(arr => {
        (arr || []).forEach(b => {
          if (cbSeen.has(b.code)) return;
          cbSeen.add(b.code);
          out.push({
            grp: "可转债池", title: `${b.name} (${b.code}) · 正股 ${b.stk_name}`,
            meta: `${Number(b.price).toFixed(1)}元 / 双低${Number(b.dblow).toFixed(1)}`,
            q: `${b.name} ${b.code} ${b.stk_name} ${b.stk_code} 可转债`,
            run: () => { cbQuery = b.name; const el = document.getElementById("cbSearch"); if (el) el.value = b.name; switchView("cb"); renderCbPool(); }
          });
        });
      });
    }
    return out;
  }

  let cmdIndexCache = null;
  function renderCmdResults(q) {
    if (!cmdIndexCache) cmdIndexCache = buildCmdIndex();
    const resEl = document.getElementById("cmdResults");
    if (!resEl) return;
    const kw = String(q || "").trim().toLowerCase();
    const hits = kw
      ? cmdIndexCache.filter(it => it.q.toLowerCase().includes(kw) || it.title.toLowerCase().includes(kw)).slice(0, 28)
      : cmdIndexCache.slice(0, 14);
    cmdCurrentItems = hits;
    cmdActiveIdx = 0;
    if (!hits.length) {
      resEl.innerHTML = `<div style="padding:28px;text-align:center;color:var(--muted);">未找到与「${kw}」匹配的内容</div>`;
      return;
    }
    let lastGrp = "";
    resEl.innerHTML = hits.map((it, i) => {
      const hdr = it.grp !== lastGrp ? `<div class="cmd-grp">${it.grp}</div>` : "";
      lastGrp = it.grp;
      return `${hdr}<div class="cmd-item ${i === 0 ? 'active' : ''}" data-ci="${i}">
        <div class="ci-left"><span class="ci-title">${it.title}</span></div>
        <span class="ci-meta">${it.meta}</span>
      </div>`;
    }).join("");
    resEl.querySelectorAll(".cmd-item").forEach(el => {
      el.onclick = () => {
        const idx = Number(el.dataset.ci);
        closeCmd();
        if (cmdCurrentItems[idx]) cmdCurrentItems[idx].run();
      };
    });
  }

  function openCmd() {
    const m = document.getElementById("cmdModal");
    const inp = document.getElementById("cmdInput");
    if (!m || !inp) return;
    cmdIndexCache = null;
    m.classList.add("open");
    inp.value = "";
    renderCmdResults("");
    setTimeout(() => inp.focus(), 20);
  }
  function closeCmd() {
    const m = document.getElementById("cmdModal");
    if (m) m.classList.remove("open");
  }

  function renderAllVisibleCharts() {
    renderAllHeatmaps();
    drawIndexCompare("cOvIdx", "ttOvIdx");
    drawIndexCompare("cBrIdx", "ttBrIdx");
    drawBreadthChart("cOvBreadth", "ttOvBreadth");
    drawBreadthChart("cBrBreadth", "ttBrBreadth");
    drawIntradayVolChart();
    drawNationalTeamChart();
    drawQuantCharts();
    drawCbCharts();
    drawShPropCharts();
  }

  // ==================== NAVIGATION & MODALS ====================
  const sidebarEl = document.getElementById("sidebar");
  const backdropEl = document.getElementById("sideBackdrop");
  if (sidebarEl && localStorage.getItem(LS_SIDE_COLLAPSED) === "1") {
    sidebarEl.classList.add("collapsed");
  }
  const btnSideToggle = document.getElementById("btnSideToggle");
  if (btnSideToggle && sidebarEl) {
    btnSideToggle.onclick = () => {
      sidebarEl.classList.toggle("collapsed");
      localStorage.setItem(LS_SIDE_COLLAPSED, sidebarEl.classList.contains("collapsed") ? "1" : "0");
      setTimeout(renderAllVisibleCharts, 230);
    };
  }
  const btnMob = document.getElementById("btnMobileMenu");
  if (btnMob && sidebarEl && backdropEl) {
    btnMob.onclick = () => { sidebarEl.classList.add("mobile-open"); backdropEl.classList.add("open"); };
    backdropEl.onclick = () => { sidebarEl.classList.remove("mobile-open"); backdropEl.classList.remove("open"); };
  }

  function switchView(vName) {
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + vName));
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === vName));
    const ttl = document.getElementById("activeViewTitle");
    if (ttl) ttl.textContent = VIEW_TITLES[vName] || "ALPHA DESK";
    if (sidebarEl && backdropEl) {
      sidebarEl.classList.remove("mobile-open");
      backdropEl.classList.remove("open");
    }
    setTimeout(renderAllVisibleCharts, 25);
  }
  document.querySelectorAll(".nav-btn").forEach(btn => { btn.onclick = () => switchView(btn.dataset.view); });
  const goMap = {
    btnGoNews: "news", btnGoRumors: "rumors", btnGoReports: "reports",
    btnGoRadar: "radar", btnGoCal: "plan", btnGoBreadthHm: "breadth",
  };
  Object.entries(goMap).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el) el.onclick = () => switchView(v);
  });

  // Overview Major Indices / MA BIAS Matrix toggle
  document.querySelectorAll("#ovIdxModeTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#ovIdxModeTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const isBias = btn.dataset.mode === "bias";
      const cWrap = document.getElementById("ovMajorIndices");
      const bWrap = document.getElementById("ovMaBiasWrap");
      if (cWrap) cWrap.style.display = isBias ? "none" : "grid";
      if (bWrap) bWrap.style.display = isBias ? "block" : "none";
    };
  });

  // Heatmap mode toggles
  document.querySelectorAll("#ovHmTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#ovHmTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      curOvHmMode = btn.dataset.hm || "pct";
      renderSectorHeatmap("ovHeatmap", curOvHmMode);
    };
  });
  document.querySelectorAll("#brHmTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#brHmTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      curBrHmMode = btn.dataset.hm || "pct";
      renderSectorHeatmap("brHeatmap", curBrHmMode);
    };
  });

  // Ctrl+K Command Palette events
  const cmdModal = document.getElementById("cmdModal");
  const cmdInput = document.getElementById("cmdInput");
  const btnCmdOpen = document.getElementById("btnCmdOpen");
  if (btnCmdOpen) btnCmdOpen.onclick = openCmd;
  if (cmdModal) cmdModal.onclick = e => { if (e.target === cmdModal) closeCmd(); };
  const cmdEscEl = document.querySelector(".cmd-esc");
  if (cmdEscEl) cmdEscEl.onclick = closeCmd;
  if (cmdInput) {
    cmdInput.oninput = e => renderCmdResults(e.target.value);
    cmdInput.onkeydown = e => {
      const items = document.querySelectorAll("#cmdResults .cmd-item");
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!items.length) return;
        items[cmdActiveIdx]?.classList.remove("active");
        cmdActiveIdx = (cmdActiveIdx + 1) % items.length;
        items[cmdActiveIdx]?.classList.add("active");
        items[cmdActiveIdx]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        items[cmdActiveIdx]?.classList.remove("active");
        cmdActiveIdx = (cmdActiveIdx - 1 + items.length) % items.length;
        items[cmdActiveIdx]?.classList.add("active");
        items[cmdActiveIdx]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (cmdCurrentItems[cmdActiveIdx]) {
          const fn = cmdCurrentItems[cmdActiveIdx].run;
          closeCmd();
          fn();
        }
      }
    };
  }
  window.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdModal && cmdModal.classList.contains("open")) closeCmd();
      else openCmd();
    } else if (e.key === "Escape") {
      closeCmd();
    }
  });

  document.getElementById("btnColorMode").onclick = () => {
    usColors = !usColors;
    localStorage.setItem(LS_COLOR_MODE, usColors ? "1" : "0");
    applyColorMode();
    renderCommandHero();
    renderMajorIndices();
    renderQuantTiming();
    renderIntradayAndSectorFlow();
    renderNationalTeam();
    renderNewsViews();
    renderRumors();
    renderReports();
    renderCB();
    renderShProperty();
    renderMarketTables();
    renderAllVisibleCharts();
  };

  // CB pool tabs & search
  document.querySelectorAll("#cbPoolTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#cbPoolTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      curCbPool = btn.dataset.pk;
      renderCbPool();
    };
  });
  document.getElementById("cbSearch").oninput = e => { cbQuery = e.target.value.trim(); renderCbPool(); };

  // Shanghai Property news filters
  document.querySelectorAll("#shNewsTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#shNewsTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      curShNewsTag = btn.dataset.tag || "";
      renderShPropNews();
    };
  });
  const shNewsSearchEl = document.getElementById("shNewsSearch");
  if (shNewsSearchEl) shNewsSearchEl.oninput = e => { shNewsQuery = e.target.value.trim(); renderShPropNews(); };

  // News filters
  document.getElementById("nfSearch").oninput = e => { newsState.q = e.target.value.trim(); renderNewsViews(); };
  document.getElementById("nfSource").onchange = e => { newsState.source = e.target.value; renderNewsViews(); };
  document.getElementById("nfCat").onchange = e => { newsState.cat = e.target.value; renderNewsViews(); };
  document.getElementById("nfImpact").onchange = e => { newsState.impact = e.target.value; renderNewsViews(); };
  document.getElementById("nfStar").onchange = e => { newsState.minStar = parseInt(e.target.value || "0", 10); renderNewsViews(); };
  document.getElementById("btnClearSec").onclick = () => { newsState.sector = ""; renderNewsViews(); };

  // Rumor filters
  document.getElementById("rfSearch").oninput = e => { rumorState.q = e.target.value.trim(); renderRumors(); };
  document.getElementById("rfTier").onchange = e => { rumorState.tier = e.target.value; renderRumors(); };

  // Report filters
  document.getElementById("rpSearch").oninput = e => { repState.q = e.target.value.trim(); renderReports(); };
  document.getElementById("rpType").onchange = e => { repState.rtype = e.target.value; renderReports(); };
  document.getElementById("rpFlow").onchange = e => { repState.flow = e.target.value; renderReports(); };
  document.getElementById("rpSort").onchange = e => { repState.sort = e.target.value; renderReports(); };

  // Radar tabs
  document.querySelectorAll("#radarTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#radarTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderRadarTab(btn.dataset.rk);
    };
  });

  // Custom News Modal
  const newsModal = document.getElementById("newsModal");
  document.getElementById("btnAddNews").onclick = () => {
    document.getElementById("inEventDate").value = new Date().toISOString().slice(0, 10);
    newsModal.classList.add("open");
  };
  document.getElementById("btnCloseModal").onclick = () => newsModal.classList.remove("open");
  newsModal.onclick = e => { if (e.target === newsModal) newsModal.classList.remove("open"); };
  document.getElementById("frmAddNews").onsubmit = e => {
    e.preventDefault();
    const evDate = document.getElementById("inEventDate").value;
    const item = {
      id: "USR" + Date.now(),
      event_date: evDate,
      report_date: new Date().toISOString().slice(0, 10),
      category: document.getElementById("inCat").value.trim() || "盘面速递",
      title: document.getElementById("inTitle").value.trim(),
      impact: document.getElementById("inImpact").value,
      impact_score: parseInt(document.getElementById("inScore").value, 10),
      horizon: document.getElementById("inHorizon").value,
      sectors: document.getElementById("inSectors").value.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
      source_name: document.getElementById("inSource").value,
      source_url: document.getElementById("inUrl").value.trim(),
      summary: document.getElementById("inSummary").value.trim(),
      interpretation: document.getElementById("inInterp").value.trim(),
      transmission: document.getElementById("inTrans").value.trim() || "见交易员解读",
      watchpoints: document.getElementById("inWatch").value.trim() || "跟踪盘口量能与板块承接",
    };
    if (!item.title) return;
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_NEWS) || "[]"); } catch (err) {}
    custom.unshift(item);
    localStorage.setItem(LS_CUSTOM_NEWS, JSON.stringify(custom));
    e.target.reset();
    newsModal.classList.remove("open");
    populateNewsCategories();
    renderNewsViews();
  };

  // Custom Rumor Modal
  const rumorModal = document.getElementById("rumorModal");
  document.getElementById("btnAddRumor").onclick = () => {
    document.getElementById("rmTs").value = new Date().toISOString().slice(0, 16).replace("T", " ");
    rumorModal.classList.add("open");
  };
  document.getElementById("btnCloseRumorModal").onclick = () => rumorModal.classList.remove("open");
  rumorModal.onclick = e => { if (e.target === rumorModal) rumorModal.classList.remove("open"); };
  document.getElementById("frmAddRumor").onsubmit = e => {
    e.preventDefault();
    const tier = document.getElementById("rmTier").value;
    const score = Math.max(0, Math.min(100, parseInt(document.getElementById("rmScore").value || "30", 10)));
    const lblMap = { true: "已证实 / 高可信", partial: "待验证 / 部分属实", false: "已证伪 / 辟谣" };
    const item = {
      id: "URM" + Date.now(),
      first_seen_ts: document.getElementById("rmTs").value.trim(),
      rumor_title: document.getElementById("rmTitle").value.trim(),
      credibility_tier: tier,
      credibility_score: score,
      credibility_label: lblMap[tier] || "待验证",
      sector_name: document.getElementById("rmSector").value.trim(),
      source_name: document.getElementById("rmSource").value,
      source_url: document.getElementById("rmUrl").value.trim(),
      verification_note: document.getElementById("rmVerify").value.trim() || "盘中自录，持续追踪官方公告",
      trader_takeaway: document.getElementById("rmTakeaway").value.trim() || "严控追高风险，静待实质公告落地",
      sector_pulse: { pct1d: 0, pct5d: 0, pct20d: 0, flow1d_yi: 0, flow5d_yi: 0, vol_ratio: 1, spark15: [], stocks: [] },
    };
    if (!item.rumor_title) return;
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_RUMORS) || "[]"); } catch (err) {}
    custom.unshift(item);
    localStorage.setItem(LS_CUSTOM_RUMORS, JSON.stringify(custom));
    e.target.reset();
    rumorModal.classList.remove("open");
    renderRumors();
  };

  // Init all views
  renderCommandHero();
  renderMajorIndices();
  renderIndicesAndThermo();
  renderQuantTiming();
  renderIntradayAndSectorFlow();
  renderNationalTeam();
  populateNewsCategories();
  renderNewsViews();
  renderRumors();
  renderReports();
  renderCB();
  renderShProperty();
  renderMarketTables();
  renderRadars();
  renderCalendarAndPlan();
  initSortableTables();
  renderAllVisibleCharts();

  // ==================== BROWSER-SIDE REAL-TIME LIVE ENGINE (JSONP, CORS-FREE) ====================
  let liveBusy = false;
  function loadJsonp(url, charset) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        s.remove();
        reject(new Error("timeout"));
      }, 8000);
      s.src = url;
      if (charset) s.charset = charset;
      s.async = true;
      s.onload = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        s.remove();
        resolve();
      };
      s.onerror = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        s.remove();
        reject(new Error("network"));
      };
      document.head.appendChild(s);
    });
  }

  function isBeijingTradingTime() {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const bj = new Date(utc + 8 * 3600000);
    const day = bj.getDay();
    if (day === 0 || day === 6) return false;
    const mins = bj.getHours() * 60 + bj.getMinutes();
    return (mins >= 565 && mins <= 695) || (mins >= 775 && mins <= 905);
  }

  function hhmmToSlot(hm) {
    const h = parseInt(hm.slice(0, 2), 10);
    const m = parseInt(hm.slice(2, 4), 10);
    const tot = h * 60 + m;
    if (tot <= 570) return 0;
    if (tot <= 690) return Math.min(23, Math.floor((tot - 571) / 5));
    if (tot < 780) return -1;
    if (tot === 780) return 24;
    if (tot <= 900) return Math.min(47, 24 + Math.floor((tot - 781) / 5));
    return 47;
  }

  function parseMinNode(node) {
    const dd = node && node.data;
    if (!dd || !dd.data || !dd.data.length) return null;
    const dr = String(dd.date || "");
    const dStr = dr.length >= 8 ? `${dr.slice(0, 4)}-${dr.slice(4, 6)}-${dr.slice(6, 8)}` : "";
    const slotCum = {};
    let lastSlot = -1;
    let lastHm = "";
    for (const ln of dd.data) {
      const p = String(ln).split(/\s+/);
      if (p.length < 4) continue;
      const sl = hhmmToSlot(p[0]);
      const cumYi = Number(p[3]) / 1e8;
      if (sl >= 0 && isFinite(cumYi)) {
        slotCum[sl] = cumYi;
        if (sl > lastSlot) lastSlot = sl;
        lastHm = p[0];
      }
    }
    if (lastSlot < 0) return null;
    const bars = [];
    let prev = 0;
    for (let i = 0; i < 48; i++) {
      if (i > lastSlot) bars.push(null);
      else if (slotCum[i] !== undefined) { bars.push(Math.max(0, +(slotCum[i] - prev).toFixed(2))); prev = slotCum[i]; }
      else bars.push(0);
    }
    return { date: dStr, hm: lastHm.length === 4 ? `${lastHm.slice(0, 2)}:${lastHm.slice(2, 4)}` : "15:00", bars };
  }

  function toTc(code) {
    if (!code) return "";
    if (code.includes(".")) {
      const [a, b] = code.split(".");
      if (b === "SH") return "sh" + a;
      if (b === "SZ") return "sz" + a;
      return a + b;
    }
    return code;
  }

  function setLivePill(text, isLive) {
    const el = document.getElementById("liveStatus");
    if (!el) return;
    el.className = "live-pill" + (isLive ? " live-on" : "");
    el.innerHTML = `<span class="live-dot"></span>${text}`;
  }

  async function refreshLiveMarket(manual) {
    if (liveBusy) return;
    liveBusy = true;
    const btn = document.getElementById("btnLiveRefresh");
    if (btn && manual) { btn.disabled = true; btn.textContent = "刷新中..."; }
    try {
      const ts = Date.now();
      const symSet = new Set(["sh000001", "sz399001", "sz399006", "sh000688", "bj899050",
        "sh000016", "sh000300", "sh000905", "sh000852", "hkHSI", "hkHSTECH", "usIXIC", "sh000832",
        "sh510300", "sh510310", "sh510330", "sz159919", "sh510050", "sh510500", "sh512100", "sz159915"]);
      ((D.national_team && D.national_team.direct_holdings) || []).forEach(h => symSet.add(toTc(h.code)));
      (D.top_turnover || []).forEach(x => symSet.add(toTc(x.code)));
      (D.hs300_heavy || []).forEach(x => symSet.add(toTc(x.code)));
      const syms = [...symSet].filter(Boolean);

      await Promise.all([
        loadJsonp(`https://qt.gtimg.cn/q=${syms.join(",")}&r=${ts}`, "gbk"),
        loadJsonp(`https://web.ifzq.gtimg.cn/appstock/app/minute/query?_var=min_live_sh&code=sh000001&r=${ts}`),
        loadJsonp(`https://web.ifzq.gtimg.cn/appstock/app/minute/query?_var=min_live_sz&code=sz399001&r=${ts}`),
      ]);

      const quotes = {};
      let latestTs = "";
      let latestDate = "";
      for (const s of syms) {
        const raw = window["v_" + s];
        if (!raw) continue;
        const p = String(raw).split("~");
        if (p.length < 39 || !p[3]) continue;
        const dtRaw = String(p[30] || "").trim();
        const dt = dtRaw.length >= 8 ? `${dtRaw.slice(0, 4)}-${dtRaw.slice(4, 6)}-${dtRaw.slice(6, 8)}` : "";
        const tm = dtRaw.length >= 14 ? `${dtRaw.slice(8, 10)}:${dtRaw.slice(10, 12)}:${dtRaw.slice(12, 14)}` : "";
        if (dt && tm && `${dt} ${tm}` > latestTs) { latestTs = `${dt} ${tm}`; latestDate = dt; }
        quotes[s] = {
          date: dt, time: tm, close: Number(p[3]), prev: Number(p[4]), open: Number(p[5]),
          high: Number(p[33] || p[3]), low: Number(p[34] || p[3]),
          pct: Number(p[32]), amt_yi: Number(p[37]) / 1e4, turn: Number(p[38] || 0),
          shares_yi: (p.length > 72 && p[72]) ? Number(p[72]) / 1e8 : 0,
        };
      }

      // Update 10-index major quote board live
      (D.major_indices || []).forEach(ix => {
        const q = quotes[ix.tc_sym];
        if (q && q.close > 0) {
          ix.close = +q.close.toFixed(2);
          ix.pct1d = +q.pct.toFixed(2);
          if (q.prev > 0) {
            ix.prev = +q.prev.toFixed(2);
            ix.chg = +(q.close - q.prev).toFixed(2);
            if (q.high > 0 && q.low > 0) ix.amp_pct = +((q.high - q.low) / q.prev * 100).toFixed(2);
          }
          if (q.high > 0) ix.high = +q.high.toFixed(2);
          if (q.low > 0) ix.low = +q.low.toFixed(2);
          if (q.amt_yi > 0) ix.amt_yi = +q.amt_yi.toFixed(1);
          if (q.date) ix.date = q.date;
        }
        if (ix.sub_tc && quotes[ix.sub_tc] && quotes[ix.sub_tc].close > 0) {
          ix.sub_close = +quotes[ix.sub_tc].close.toFixed(2);
          ix.sub_pct = +quotes[ix.sub_tc].pct.toFixed(2);
        }
        [5, 10, 20, 60, 120].forEach(w => {
          const mv = ix["ma" + w];
          if (mv && mv > 0 && ix.close > 0) ix["bias" + w] = +((ix.close / mv - 1) * 100).toFixed(2);
        });
      });
      // Sync live close & BIAS% into 11-index MA BIAS matrix
      (D.index_ma_bias || []).forEach(r => {
        const q = quotes[r.tc_sym];
        if (q && q.close > 0) {
          r.close = +q.close.toFixed(2);
          r.pct1d = +q.pct.toFixed(2);
          [5, 10, 20, 60, 120].forEach(w => {
            const mv = r["ma" + w];
            if (mv && mv > 0) r["bias" + w] = +((r.close / mv - 1) * 100).toFixed(2);
          });
        }
      });

      // Update index cards live
      const idxMap = { "000016.SH": "sh000016", "000300.SH": "sh000300", "000905.SH": "sh000905" };
      (D.indices || []).forEach(ix => {
        const q = quotes[idxMap[ix.code]];
        if (q && q.close > 0) { ix.close = +q.close.toFixed(2); ix.pct1d = +q.pct.toFixed(2); }
      });

      // Update National Team ETFs & direct holdings live
      if (D.national_team && D.national_team.etfs) {
        let totMv = 0, totNtMv = 0, totAmt = 0, estBuy = 0;
        D.national_team.etfs.forEach(e => {
          const q = quotes[toTc(e.code)];
          if (q && q.close > 0) {
            e.close = +q.close.toFixed(3);
            e.pct = +q.pct.toFixed(2);
            e.amt_yi = +q.amt_yi.toFixed(2);
            if (q.shares_yi > 1) e.shares_yi = +q.shares_yi.toFixed(2);
          }
          const avg10 = Math.max(e.avg10_amt_yi || 1, 0.1);
          e.vol_ratio = +(e.amt_yi / avg10).toFixed(2);
          e.mv_yi = +(e.shares_yi * e.close).toFixed(1);
          const ntSh = e.q2_shares_yi * (e.inst_pct / 100) * 0.65 + Math.max(0, e.shares_yi - e.q2_shares_yi) * e.w_nt;
          e.nt_est_mv_yi = +(ntSh * e.close).toFixed(1);
          e.status_tag = e.vol_ratio >= 2.0 ? "🔥 放量护盘" : (e.vol_ratio >= 1.3 ? "⚡ 温和放量" : "常态运行");
          totMv += e.mv_yi; totNtMv += e.nt_est_mv_yi; totAmt += e.amt_yi;
          if (e.amt_yi > 1.5 * avg10) estBuy += (e.pct > 2 ? -1 : 1) * (e.amt_yi - avg10) * 0.65 * e.w_nt;
        });
        const sm = D.national_team.summary;
        if (sm) {
          sm.etf_total_mv_yi = +totMv.toFixed(1);
          sm.nt_etf_est_mv_yi = +totNtMv.toFixed(1);
          sm.est_position_pct = +Math.min(98, totNtMv / (sm.position_pool_yi || 10000) * 100).toFixed(1);
          sm.today_est_flow_yi = +estBuy.toFixed(2);
        }
        (D.national_team.direct_holdings || []).forEach(h => {
          const q = quotes[toTc(h.code)];
          if (q && q.close > 0) {
            h.close = +q.close.toFixed(2);
            h.pct1d = +q.pct.toFixed(2);
            const mv = h.shares_wan * q.close / 10000;
            h.live_mv_yi = +mv.toFixed(1);
            h.day_pnl_yi = +(q.pct !== -100 ? mv * (q.pct / (100 + q.pct)) : 0).toFixed(2);
          }
        });
      }

      // Update live top turnover & HS300 heavy
      [D.top_turnover, D.hs300_heavy].forEach(arr => {
        (arr || []).forEach(r => {
          const q = quotes[toTc(r.code)];
          if (q && q.close > 0) {
            r.close = +q.close.toFixed(2);
            r.pct = +q.pct.toFixed(2);
            r.amt_yi = +q.amt_yi.toFixed(2);
            if (q.turn) r.turn = +q.turn.toFixed(2);
          }
        });
      });

      // Update live intraday 5-min turnover curve
      const shM = window.min_live_sh && window.min_live_sh.data && parseMinNode(window.min_live_sh.data.sh000001);
      const szM = window.min_live_sz && window.min_live_sz.data && parseMinNode(window.min_live_sz.data.sz399001);
      if (shM && szM && shM.date && D.intraday_volume) {
        const iv = D.intraday_volume;
        if (shM.date > iv.today_date) {
          iv.prev_date = iv.today_date;
          iv.prev_bar_yi = iv.today_bar_yi.map(v => v === null ? 0 : v);
          iv.prev_source = iv.today_source;
          iv.prev_total_yi = +iv.prev_bar_yi.reduce((a, b) => a + b, 0).toFixed(1);
          iv.today_date = shM.date;
        }
        if (shM.date === iv.today_date) {
          const bars = [];
          const tcum = [];
          const pcum = [];
          let ct = 0, cp = 0, lastIdx = -1;
          for (let i = 0; i < 48; i++) {
            const vb = (shM.bars[i] === null && szM.bars[i] === null) ? null : +(((shM.bars[i] || 0) + (szM.bars[i] || 0)).toFixed(2));
            bars.push(vb);
            if (vb === null) tcum.push(null);
            else { ct += vb; tcum.push(+ct.toFixed(1)); lastIdx = i; }
            cp += (iv.prev_bar_yi[i] || 0);
            pcum.push(+cp.toFixed(1));
          }
          iv.today_bar_yi = bars;
          iv.today_cum_yi = tcum;
          iv.prev_cum_yi = pcum;
          iv.today_source = "浏览器直连实时";
          iv.is_intraday = bars.some(v => v === null);
          iv.as_of_time = shM.hm >= szM.hm ? shM.hm : szM.hm;
          iv.sync_today_yi = +ct.toFixed(1);
          iv.sync_prev_yi = lastIdx >= 0 ? +pcum[lastIdx].toFixed(1) : +cp.toFixed(1);
          iv.sync_delta_yi = +(iv.sync_today_yi - iv.sync_prev_yi).toFixed(1);
          iv.sync_delta_pct = +(iv.sync_delta_yi / Math.max(iv.sync_prev_yi, 1) * 100).toFixed(2);
          iv.today_total_yi = iv.sync_today_yi;
          iv.delta_yi = +(iv.today_total_yi - iv.prev_total_yi).toFixed(1);
          iv.delta_pct = +(iv.delta_yi / Math.max(iv.prev_total_yi, 1) * 100).toFixed(2);
          iv.projected_total_yi = (iv.is_intraday && iv.sync_prev_yi > 50) ? +(iv.prev_total_yi * iv.sync_today_yi / iv.sync_prev_yi).toFixed(1) : iv.sync_today_yi;
          const defs = [["09:30–10:00", 0, 6], ["10:00–11:30", 6, 24], ["13:00–14:00", 24, 36], ["14:00–15:00", 36, 48]];
          iv.slots = defs.map(([label, a, b]) => {
            let has = false, ts2 = 0, psFull = 0, psSync = 0;
            for (let j = a; j < b; j++) {
              psFull += iv.prev_bar_yi[j] || 0;
              if (bars[j] !== null) { has = true; ts2 += bars[j]; psSync += iv.prev_bar_yi[j] || 0; }
            }
            const dy = has ? +(ts2 - psSync).toFixed(1) : 0;
            const dp = has ? +(dy / Math.max(psSync, 1) * 100).toFixed(1) : 0;
            return { label, today_yi: +ts2.toFixed(1), prev_yi: +psFull.toFixed(1), delta_yi: dy, delta_pct: dp, is_peak_surge: false };
          });
          let pk = null;
          iv.slots.forEach(sl => { if (!pk || sl.delta_pct > pk.delta_pct) pk = sl; });
          if (pk && pk.delta_yi > 0) pk.is_peak_surge = true;
        }
      }

      // Update live Nasdaq macro card & CB index (000832.CSI)
      const qIx = quotes["usIXIC"];
      if (qIx && qIx.close > 0 && D.macro_strip) {
        const mc = D.macro_strip.find(m => m.tc_ixic === "usIXIC");
        if (mc) {
          const oldParts = String(mc.value || "").split("/");
          const soxPart = oldParts.length > 1 ? ` /${oldParts[1]}` : "";
          mc.value = `${Math.round(qIx.close).toLocaleString()}${soxPart}`;
          const dParts = String(mc.delta || "").split("/");
          const soxDelta = dParts.length > 1 ? ` / ${dParts[1].split("(")[0].trim()}` : "";
          mc.delta = `${qIx.pct >= 0 ? "+" : ""}${qIx.pct.toFixed(2)}%${soxDelta} (${qIx.date.slice(5)}美股)`;
        }
      }
      const qCb = quotes["sh000832"];
      if (qCb && qCb.close > 0 && D.convertible_bonds && D.convertible_bonds.overview) {
        D.convertible_bonds.overview.csi_cb_close = +qCb.close.toFixed(2);
        D.convertible_bonds.overview.csi_cb_pct = +qCb.pct.toFixed(2);
        D.convertible_bonds.overview.csi_cb_amt_yi = +qCb.amt_yi.toFixed(2);
      }

      renderMacroStrip();
      renderCommandHero();
      renderRegime();
      renderMajorIndices();
      renderIndicesAndThermo();
      renderIntradayAndSectorFlow();
      renderNationalTeam();
      renderCB();
      renderMarketTables();
      renderAllVisibleCharts();

      const liveNow = isBeijingTradingTime();
      if (latestTs) {
        setLivePill(liveNow ? `盘中实时 ${latestTs.slice(11)}` : `最新盘口 ${latestTs}`, liveNow);
      } else {
        setLivePill("已刷新", liveNow);
      }
      if (latestDate) {
        document.getElementById("headerMeta").textContent =
          `最新盘口：${latestDate}（全A ${D.meta.stock_universe_count} 只） · 备战交易日：${D.meta.next_trade_date}${srcTag}`;
      }
    } catch (err) {
      setLivePill("实时连接波动，展示快照", false);
    } finally {
      liveBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = "实时刷新"; }
    }
  }

  const btnLive = document.getElementById("btnLiveRefresh");
  if (btnLive) btnLive.onclick = () => refreshLiveMarket(true);
  setTimeout(() => refreshLiveMarket(false), 350);
  setInterval(() => {
    if (document.visibilityState === "visible" && isBeijingTradingTime()) refreshLiveMarket(false);
  }, 30000);

  let rTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(rTimer);
    rTimer = setTimeout(renderAllVisibleCharts, 120);
  });
})();
