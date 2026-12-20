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

  let usColors = localStorage.getItem(LS_COLOR_MODE) === "1";
  function applyColorMode() {
    document.body.classList.toggle("us-colors", usColors);
    const btn = document.getElementById("btnColorMode");
    if (btn) btn.textContent = usColors ? "配色：绿涨红跌 (国际)" : "配色：红涨绿跌 (A股)";
  }
  applyColorMode();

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
  document.getElementById("headerMeta").textContent =
    `最新收盘：${D.meta.latest_trade_date}（全A ${D.meta.stock_universe_count} 只真实数据） · 备战交易日：${D.meta.next_trade_date}`;

  (function renderMacroStrip() {
    const biasColor = { bullish: "c-up", bearish: "c-down", hawkish: "c-neu", neutral: "c-acc" };
    document.getElementById("macroStrip").innerHTML = D.macro_strip.map(m => `
      <div class="macro-item" title="${m.note}（出处：${m.source}）">
        <div class="m-top"><span>${m.name}</span><span>${m.source}</span></div>
        <div class="m-val ${biasColor[m.bias] || ''}">${m.value}</div>
        <div class="m-note">${m.delta} · ${m.note}</div>
      </div>
    `).join("");
  })();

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
    document.getElementById("ovIndices").innerHTML = idxHtml;
    document.getElementById("brIndices").innerHTML = idxHtml;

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
    document.getElementById("ovThermo").innerHTML = thermoHtml;
    document.getElementById("brThermo").innerHTML = thermoHtml;
  }

  // Regime Banner
  (function renderRegime() {
    const p = D.trader_plan;
    const html = `
      <div class="regime-box">
        <div class="r-title"><span>🎯 交易员核心研判：${p.regime_title}</span><span class="r-pos">${p.position_advice}</span></div>
        <p>${p.core_thesis}</p>
      </div>
    `;
    document.getElementById("ovRegime").innerHTML = html;
    document.getElementById("planRegime").innerHTML = html;
  })();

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

    document.querySelector("#tblTopTurnover tbody").innerHTML = D.top_turnover.map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> <span class="c-muted">${s.code}</span> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 5px;font-size:10px;">300</span>' : ''}</td>
        <td>${s.close.toFixed(2)}</td>
        <td>${fmtPct(s.pct)}</td>
        <td>${fmtPct(s.r5, 1)}</td>
        <td><b>${s.amt_yi.toFixed(1)}亿</b></td>
        <td>${s.turn.toFixed(1)}%</td>
      </tr>
    `).join("");

    document.querySelector("#ovTopTurnover tbody").innerHTML = D.top_turnover.slice(0, 8).map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 4px;font-size:10px;">300</span>' : ''}</td>
        <td>${fmtPct(s.pct)}</td>
        <td><b>${s.amt_yi.toFixed(1)}亿</b></td>
        <td>${fmtPct(s.r5, 1)}</td>
      </tr>
    `).join("");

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
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td><td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");
    document.querySelector("#tblHS300Loss tbody").innerHTML = D.hs300_losers.map(s => `
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td><td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");

    document.querySelector("#tblLadder tbody").innerHTML = D.ladder.length
      ? D.ladder.map(s => `
        <tr>
          <td><span class="tag tag-bull">${s.streak}连板</span> <b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td><td>${s.amt_yi.toFixed(2)}亿</td><td>${s.turn.toFixed(1)}%</td>
        </tr>
      `).join("")
      : `<tr><td colspan="5" style="text-align:center;color:var(--muted)">当日无2连板及以上标的</td></tr>`;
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
      series.forEach(s => {
        ctx.beginPath();
        s.arr.forEach((v, i) => { if (i === 0) ctx.moveTo(xOf(i), yOf(v)); else ctx.lineTo(xOf(i), yOf(v)); });
        ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.stroke();
      });
      if (hi !== null && hi >= 0 && hi < n) {
        const hx = xOf(hi);
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
        series.forEach(s => { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(hx, yOf(s.arr[hi]), 3.5, 0, Math.PI * 2); ctx.fill(); });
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
        ctx.fillStyle = hi === i ? "rgba(56,189,248,0.75)" : "rgba(56,189,248,0.35)";
        ctx.fillRect(x, y, bw, h - padB - y);
        if (i % 4 === 0 || i === n - 1) {
          ctx.fillStyle = "#8ea0c0"; ctx.textAlign = "center";
          ctx.fillText(d.date.slice(5), x + bw / 2, h - 8);
        }
      });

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

  function renderAllVisibleCharts() {
    drawIndexCompare("cOvIdx", "ttOvIdx");
    drawIndexCompare("cBrIdx", "ttBrIdx");
    drawBreadthChart("cOvBreadth", "ttOvBreadth");
    drawBreadthChart("cBrBreadth", "ttBrBreadth");
    drawCbCharts();
    drawShPropCharts();
  }

  // ==================== NAVIGATION & MODALS ====================
  function switchView(vName) {
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + vName));
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === vName));
    setTimeout(renderAllVisibleCharts, 20);
  }
  document.querySelectorAll(".nav-btn").forEach(btn => { btn.onclick = () => switchView(btn.dataset.view); });
  document.getElementById("btnGoNews").onclick = () => switchView("news");
  document.getElementById("btnGoRumors").onclick = () => switchView("rumors");
  document.getElementById("btnGoReports").onclick = () => switchView("reports");
  document.getElementById("btnGoRadar").onclick = () => switchView("radar");
  document.getElementById("btnGoCal").onclick = () => switchView("plan");

  document.getElementById("btnColorMode").onclick = () => {
    usColors = !usColors;
    localStorage.setItem(LS_COLOR_MODE, usColors ? "1" : "0");
    applyColorMode();
    renderRumors();
    renderReports();
    renderCB();
    renderShProperty();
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
  renderIndicesAndThermo();
  populateNewsCategories();
  renderNewsViews();
  renderRumors();
  renderReports();
  renderCB();
  renderShProperty();
  renderMarketTables();
  renderRadars();
  renderCalendarAndPlan();
  renderAllVisibleCharts();

  let rTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(rTimer);
    rTimer = setTimeout(renderAllVisibleCharts, 120);
  });
})();
