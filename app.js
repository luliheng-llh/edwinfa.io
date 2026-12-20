/* ALPHA DESK · 交易员晨盘决策台 Frontend Logic (Zero external dependencies, file:// safe) */
(function () {
  const D = window.DESK_DATA;
  if (!D) {
    document.body.innerHTML = "<div style='padding:40px;color:#fff'>未找到 desk_data.js，请先运行 <code>python build_desk.py</code></div>";
    return;
  }

  const LS_CUSTOM_NEWS = "alphadesk_custom_news_v1";
  const LS_CHECKLIST = "alphadesk_checklist_" + D.meta.next_trade_date;
  const LS_NOTES = "alphadesk_notes_v1";
  const LS_WATCHLIST = "alphadesk_watchlist_v1";
  const LS_COLOR_MODE = "alphadesk_us_colors";

  // Color mode (Default A-share: Red Up / Green Down)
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
    const s = (v > 0 ? "+" : "") + Number(v).toFixed(dec) + "%";
    const cls = v > 0 ? "c-up" : (v < 0 ? "c-down" : "c-muted");
    return `<span class="${cls}">${s}</span>`;
  }

  function starsHtml(n) {
    return `<span class="stars" title="影响强度 ${n}/5">${"★".repeat(n)}${"☆".repeat(Math.max(0, 5 - n))}</span>`;
  }

  function impactClass(imp) {
    if (imp.includes("利好") || imp.includes("偏多")) return { card: "imp-bull", tag: "tag-bull" };
    if (imp.includes("利空") || imp.includes("偏空")) return { card: "imp-bear", tag: "tag-bear" };
    return { card: "imp-neu", tag: "tag-neu" };
  }

  // HiDPI-safe canvas helper (locks logical height in dataset.h)
  function prepCanvas(canvas) {
    if (!canvas) return null;
    if (!canvas.dataset.h) canvas.dataset.h = canvas.getAttribute("height") || "240";
    const cssH = parseInt(canvas.dataset.h, 10);
    const parentW = canvas.parentElement ? canvas.parentElement.clientWidth : 0;
    if (parentW < 40) return null; // hidden view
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
    `最新收盘：${D.meta.latest_trade_date}（全A ${D.meta.stock_universe_count} 只实盘数据） · 备战交易日：${D.meta.next_trade_date}`;

  (function renderMacroStrip() {
    const biasColor = { bullish: "c-up", bearish: "c-down", hawkish: "c-neu", neutral: "c-acc" };
    document.getElementById("macroStrip").innerHTML = D.macro_strip.map(m => `
      <div class="macro-item" title="${m.note}（出处：${m.source}）">
        <div class="m-top"><span>${m.name}</span><span>${m.source.split("/")[0].trim()}</span></div>
        <div class="m-val ${biasColor[m.bias] || ''}">${m.value}</div>
        <div class="m-note">${m.delta} · ${m.note}</div>
      </div>
    `).join("");
  })();

  // Index Cards & Thermometer (shared in Overview + Breadth)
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
          <div class="breadth-bar" title="涨 ${th.up} / 平 ${th.flat} / 跌 ${th.down}">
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

  // Trader Plan & Regime Box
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

  // News Store (Built-in + Custom localStorage)
  function getAllNews() {
    let custom = [];
    try { custom = JSON.parse(localStorage.getItem(LS_CUSTOM_NEWS) || "[]"); } catch (e) {}
    return [...custom, ...D.news];
  }

  function renderNewsCard(item, showDelete) {
    const ic = impactClass(item.impact);
    const secHtml = (item.sectors || []).map(s =>
      `<span class="sec-pill ${newsState.sector === s ? 'active' : ''}" data-sector="${s}">#${s}</span>`
    ).join("");
    const srcLink = item.source_url
      ? `<a href="${item.source_url}" target="_blank" rel="noopener">出处：${item.source_name} ↗</a>`
      : `<span>出处：${item.source_name}</span>`;
    const delBtn = showDelete
      ? `<button class="chip-btn" style="padding:2px 7px;font-size:11px;" data-del-news="${item.id}">删除</button>`
      : "";
    return `
      <div class="news-card ${ic.card}">
        <div class="nc-top">
          <div class="nc-badges">
            <span class="tag tag-cat">${item.category}</span>
            <span class="tag ${ic.tag}">${item.impact}</span>
            <span class="tag tag-hor">${item.horizon || "交易催化"}</span>
            ${starsHtml(item.impact_score || 3)}
          </div>
          <div style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--muted);">
            <span>${item.time}</span>${delBtn}
          </div>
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

  // News Filter State
  const newsState = { q: "", cat: "", impact: "", minStar: 0, sector: "" };

  function populateNewsCategories() {
    const cats = [...new Set(getAllNews().map(n => n.category))];
    const sel = document.getElementById("nfCat");
    const cur = sel.value;
    sel.innerHTML = `<option value="">全部分类</option>` + cats.map(c => `<option value="${c}">${c}</option>`).join("");
    sel.value = cur;
  }

  function renderNewsViews() {
    const all = getAllNews();
    // Overview top 5 highest-impact news
    const top5 = [...all].sort((a, b) => (b.impact_score || 0) - (a.impact_score || 0)).slice(0, 5);
    document.getElementById("ovNews").innerHTML = top5.map(n => renderNewsCard(n, false)).join("");

    // Full News Hub filtered
    const filtered = all.filter(n => {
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

    document.getElementById("nfCount").textContent = `显示 ${filtered.length} / ${all.length} 条情报` +
      (newsState.sector ? `（已按板块 #${newsState.sector} 筛选）` : "");
    document.getElementById("btnClearSec").style.display = newsState.sector ? "inline-block" : "none";
    document.getElementById("fullNewsList").innerHTML = filtered.length
      ? filtered.map(n => renderNewsCard(n, String(n.id).startsWith("USR"))).join("")
      : `<div style="padding:30px;text-align:center;color:var(--muted)">没有匹配的新闻情报，请放宽筛选条件。</div>`;

    // Sector tag click delegation
    document.querySelectorAll(".sec-pill").forEach(el => {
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

  // Boards, Movers, Ladder
  function renderMarketTables() {
    // 5 Boards
    document.getElementById("boardTiles").innerHTML = D.boards.map(b => `
      <div class="board-tile">
        <div class="bt-name"><span>${b.name}</span><span style="font-size:11px;color:var(--muted)">${b.cnt}只</span></div>
        <div class="bt-med">${fmtPct(b.median_pct)}</div>
        <div class="bt-meta">涨占比 ${b.up_ratio}% · 成交 ${b.amt_yi.toFixed(0)}亿<br/>涨停 <b class="c-up">${b.lu}</b> / 跌停 <b class="c-down">${b.ld}</b></div>
      </div>
    `).join("");

    // Top turnover
    const toHtml = D.top_turnover.map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> <span class="c-muted">${s.code}</span> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 5px;font-size:10px;">300</span>' : ''}</td>
        <td>${s.close.toFixed(2)}</td>
        <td>${fmtPct(s.pct)}</td>
        <td>${fmtPct(s.r5, 1)}</td>
        <td><b>${s.amt_yi.toFixed(1)}亿</b></td>
        <td>${s.turn.toFixed(1)}%</td>
      </tr>
    `).join("");
    document.querySelector("#tblTopTurnover tbody").innerHTML = toHtml;
    document.querySelector("#ovTopTurnover tbody").innerHTML = D.top_turnover.slice(0, 8).map((s, i) => `
      <tr>
        <td>${i + 1}. <b>${s.name}</b> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 4px;font-size:10px;">300</span>' : ''}</td>
        <td>${fmtPct(s.pct)}</td>
        <td><b>${s.amt_yi.toFixed(1)}亿</b></td>
        <td>${fmtPct(s.r5, 1)}</td>
      </tr>
    `).join("");

    // HS300 Core Heavyweights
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

    // HS300 Gainers & Losers
    document.querySelector("#tblHS300Gain tbody").innerHTML = D.hs300_gainers.map(s => `
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td><td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");
    document.querySelector("#tblHS300Loss tbody").innerHTML = D.hs300_losers.map(s => `
      <tr><td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td><td>${s.close.toFixed(2)}</td><td>${fmtPct(s.pct)}</td><td>${s.amt_yi.toFixed(1)}亿</td></tr>
    `).join("");

    // Consecutive Limit-Up Ladder
    document.querySelector("#tblLadder tbody").innerHTML = D.ladder.length
      ? D.ladder.map(s => `
        <tr>
          <td><span class="tag tag-bull">${s.streak}连板</span> <b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td>
          <td>${fmtPct(s.pct)}</td>
          <td>${s.amt_yi.toFixed(2)}亿</td>
          <td>${s.turn.toFixed(1)}%</td>
        </tr>
      `).join("")
      : `<tr><td colspan="5" style="text-align:center;color:var(--muted)">当日无2连板及以上标的</td></tr>`;
  }

  // Quantitative Strategy Radars
  function renderRadars() {
    const r = D.radars;
    // Overview compact radar
    document.querySelector("#ovRadar tbody").innerHTML = r.lowvol_hs300_today.length
      ? r.lowvol_hs300_today.map(s => `
        <tr>
          <td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td>
          <td>${fmtPct(s.pct)}</td>
          <td>${s.amp.toFixed(2)}%</td>
          <td>+${s.r20.toFixed(1)}%</td>
          <td><b>${s.amt20_yi.toFixed(1)}亿</b></td>
          <td>${s.w_hs300.toFixed(2)}%</td>
        </tr>
      `).join("")
      : `<tr><td colspan="7" style="text-align:center;color:var(--muted)">最新收盘日无沪深300低波慢牛触发信号</td></tr>`;

    // Full Radar Tabs
    renderRadarTab("hs300_today");
  }

  let curRadarKey = "hs300_today";
  function renderRadarTab(key) {
    curRadarKey = key;
    const r = D.radars;
    const thead = document.querySelector("#tblRadarFull thead");
    const tbody = document.querySelector("#tblRadarFull tbody");
    const desc = document.getElementById("radarDesc");
    if (key === "hs300_today" || key === "hs300_5d" || key === "all_today") {
      const list = key === "hs300_today" ? r.lowvol_hs300_today : (key === "hs300_5d" ? r.lowvol_hs300_5d : r.lowvol_all_today_top);
      desc.textContent = key === "hs300_today"
        ? `最新收盘日 (${D.meta.latest_trade_date}) 严格触发「低波慢牛 · 沪深300权重版」的候选标的（共 ${list.length} 只），按 AMT20 降序排列，下个交易日开盘可重点观察。`
        : (key === "hs300_5d"
          ? `近 5 个交易日「低波慢牛 · 沪深300权重版」全部触发轨迹（按日期与 AMT20 排序），便于观察资金近期持续潜伏的低波权重方向。`
          : `最新收盘日全 A 股触发「低波慢牛」公式的标的（共 ${r.lowvol_all_today_cnt} 只，展示 AMT20 前 15 只），供对照拥挤度。`);
      thead.innerHTML = "<tr><th>触发日</th><th>股票</th><th>收盘价</th><th>当日涨跌</th><th>AMP(20日波动)</th><th>R20(20日涨幅)</th><th>AMT20(20日均额)</th><th>沪深300权重</th></tr>";
      tbody.innerHTML = list.length ? list.map(s => `
        <tr>
          <td>${s.date}</td>
          <td><b>${s.name}</b> <span class="c-muted">${s.code}</span> ${s.in_hs300 ? '<span class="tag tag-cat" style="padding:0 4px;font-size:10px;">300</span>' : ''}</td>
          <td>${s.close.toFixed(2)}</td>
          <td>${fmtPct(s.pct)}</td>
          <td>${s.amp.toFixed(2)}%</td>
          <td>${fmtPct(s.r20, 2)}</td>
          <td><b>${s.amt20_yi.toFixed(2)}亿</b></td>
          <td>${s.w_hs300 > 0 ? s.w_hs300.toFixed(3) + "%" : "—"}</td>
        </tr>
      `).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--muted)">暂无信号</td></tr>`;
    } else {
      const list = r.jdip_hs300_today;
      desc.textContent = `最新收盘日沪深300成分股中 KDJ(9,3,3) J < 0 的深跌超卖观察池（按 J 值由低到高展示前 15 只），适用于逆向左侧反弹观察，切忌接无底飞刀。`;
      thead.innerHTML = "<tr><th>触发日</th><th>股票</th><th>收盘价</th><th>当日涨跌</th><th>当日 J 值</th><th>前日 J 值</th><th>20日涨跌</th><th>AMT20</th><th>沪深300权重</th></tr>";
      tbody.innerHTML = list.length ? list.map(s => `
        <tr>
          <td>${s.date}</td>
          <td><b>${s.name}</b> <span class="c-muted">${s.code}</span></td>
          <td>${s.close.toFixed(2)}</td>
          <td>${fmtPct(s.pct)}</td>
          <td class="c-acc"><b>${s.j_val.toFixed(2)}</b></td>
          <td class="c-muted">${s.j_prev.toFixed(2)}</td>
          <td>${fmtPct(s.r20, 1)}</td>
          <td>${s.amt20_yi.toFixed(1)}亿</td>
          <td>${s.w_hs300.toFixed(3)}%</td>
        </tr>
      `).join("") : `<tr><td colspan="9" style="text-align:center;color:var(--muted)">暂无超跌信号</td></tr>`;
    }
  }

  // Calendar, Checklist, Notes & Watchlist
  function renderCalendarAndPlan() {
    const calHtml = D.calendar.map(c => `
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
    document.getElementById("calList").innerHTML = calHtml;
    document.getElementById("ovCalCompact").innerHTML = D.calendar.slice(0, 4).map(c => `
      <div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;justify-content:space-between;gap:10px;">
        <div><span class="tag tag-cat" style="margin-right:6px;">${c.date.slice(5)} ${c.day}</span><b>${c.title}</b></div>
        <div>${starsHtml(c.importance)}</div>
      </div>
    `).join("");

    // Checklist
    let savedChk = {};
    try { savedChk = JSON.parse(localStorage.getItem(LS_CHECKLIST) || "{}"); } catch (e) {}
    function drawChecklist() {
      const html = D.trader_plan.checklist.map((text, idx) => {
        const checked = !!savedChk[idx];
        return `
          <label class="chk-item ${checked ? 'done' : ''}">
            <input type="checkbox" data-chk="${idx}" ${checked ? "checked" : ""} />
            <span>${text}</span>
          </label>
        `;
      }).join("");
      document.getElementById("chkList").innerHTML = html;
      document.querySelectorAll("[data-chk]").forEach(el => {
        el.onchange = () => {
          savedChk[el.dataset.chk] = el.checked;
          localStorage.setItem(LS_CHECKLIST, JSON.stringify(savedChk));
          drawChecklist();
        };
      });
    }
    drawChecklist();

    // Notes
    const noteEl = document.getElementById("traderNotes");
    noteEl.value = localStorage.getItem(LS_NOTES) || "【下周一 12-21 交易计划备忘】\n1. 09:15 看 LPR 报价；\n2. 竞价观察国电南瑞(sh.600406)、上港集团(sh.600018) 开盘承接，不追高；\n3. 科技线只低吸 AIDC 800V 供电与半导体设备回踩均线标的。";
    noteEl.oninput = () => localStorage.setItem(LS_NOTES, noteEl.value);

    // Watchlist
    const defaultWL = [
      { code: "sh.600406", name: "国电南瑞", thesis: "低波慢牛300今日信号 + AIDC电网800V催化" },
      { code: "sh.600018", name: "上港集团", thesis: "低波慢牛300今日信号 + 高股息防御" },
      { code: "sh.600519", name: "贵州茅台", thesis: "沪深300第一权重(3.91%) + 跨年消费风向标" },
      { code: "sz.300308", name: "中际旭创", thesis: "全A成交第一(164.7亿) · AI算力情绪总锚" },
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
        btn.onclick = () => {
          wl.splice(parseInt(btn.dataset.delWl, 10), 1);
          localStorage.setItem(LS_WATCHLIST, JSON.stringify(wl));
          drawWL();
        };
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

  // Charts: 60-day Index Relative Strength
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
      for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 6))) {
        ctx.fillText(ds[i].slice(5), xOf(i), h - 7);
      }
      series.forEach(s => {
        ctx.beginPath();
        s.arr.forEach((v, i) => { if (i === 0) ctx.moveTo(xOf(i), yOf(v)); else ctx.lineTo(xOf(i), yOf(v)); });
        ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.stroke();
      });
      if (hi !== null && hi >= 0 && hi < n) {
        const hx = xOf(hi);
        ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, h - padB); ctx.stroke();
        series.forEach(s => {
          ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(hx, yOf(s.arr[hi]), 3.5, 0, Math.PI * 2); ctx.fill();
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

  // Charts: 25-day Turnover Bars + Up Ratio Line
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

      // Grid
      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.lineWidth = 1;
      ctx.fillStyle = "#8ea0c0"; ctx.font = "10.5px sans-serif";
      for (let k = 0; k <= 4; k++) {
        const v = maxAmt * (k / 4);
        const y = yAmt(v);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.textAlign = "right"; ctx.fillText((v / 10000).toFixed(2) + "万亿", padL - 5, y + 4);
        ctx.textAlign = "left"; ctx.fillText(Math.round(k * 25) + "%", w - padR + 5, y + 4);
      }

      // 50% breadth midline
      ctx.strokeStyle = "rgba(245,158,11,0.35)"; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(padL, yUp(50)); ctx.lineTo(w - padR, yUp(50)); ctx.stroke();
      ctx.setLineDash([]);

      // Bars (turnover)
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

      // Line (Up ratio)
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

  function renderAllVisibleCharts() {
    drawIndexCompare("cOvIdx", "ttOvIdx");
    drawIndexCompare("cBrIdx", "ttBrIdx");
    drawBreadthChart("cOvBreadth", "ttOvBreadth");
    drawBreadthChart("cBrBreadth", "ttBrBreadth");
  }

  // View Switcher
  function switchView(vName) {
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + vName));
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === vName));
    setTimeout(renderAllVisibleCharts, 20);
  }
  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.onclick = () => switchView(btn.dataset.view);
  });
  document.getElementById("btnGoNews").onclick = () => switchView("news");
  document.getElementById("btnGoRadar").onclick = () => switchView("radar");
  document.getElementById("btnGoCal").onclick = () => switchView("plan");

  // Color toggle
  document.getElementById("btnColorMode").onclick = () => {
    usColors = !usColors;
    localStorage.setItem(LS_COLOR_MODE, usColors ? "1" : "0");
    applyColorMode();
    renderAllVisibleCharts();
  };

  // News Filters binding
  document.getElementById("nfSearch").oninput = e => { newsState.q = e.target.value.trim(); renderNewsViews(); };
  document.getElementById("nfCat").onchange = e => { newsState.cat = e.target.value; renderNewsViews(); };
  document.getElementById("nfImpact").onchange = e => { newsState.impact = e.target.value; renderNewsViews(); };
  document.getElementById("nfStar").onchange = e => { newsState.minStar = parseInt(e.target.value || "0", 10); renderNewsViews(); };
  document.getElementById("btnClearSec").onclick = () => { newsState.sector = ""; renderNewsViews(); };

  // Radar tabs
  document.querySelectorAll("#radarTabs .tab-sm").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#radarTabs .tab-sm").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderRadarTab(btn.dataset.rk);
    };
  });

  // Add Custom News Modal
  const modal = document.getElementById("newsModal");
  document.getElementById("btnAddNews").onclick = () => modal.classList.add("open");
  document.getElementById("btnCloseModal").onclick = () => modal.classList.remove("open");
  modal.onclick = e => { if (e.target === modal) modal.classList.remove("open"); };

  document.getElementById("frmAddNews").onsubmit = e => {
    e.preventDefault();
    const item = {
      id: "USR" + Date.now(),
      time: new Date().toISOString().slice(0, 10),
      category: document.getElementById("inCat").value.trim() || "盘面速递",
      title: document.getElementById("inTitle").value.trim(),
      impact: document.getElementById("inImpact").value,
      impact_score: parseInt(document.getElementById("inScore").value, 10),
      horizon: document.getElementById("inHorizon").value,
      sectors: document.getElementById("inSectors").value.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
      source_name: document.getElementById("inSource").value.trim() || "交易员自录",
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
    modal.classList.remove("open");
    populateNewsCategories();
    renderNewsViews();
  };

  // Init all views
  renderIndicesAndThermo();
  populateNewsCategories();
  renderNewsViews();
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
