const API_HOST = window.location.hostname || "127.0.0.1";
const API_BASE = `http://${API_HOST}:8000/api`;

let currentToken = "admin-token";
let globalFunnels = [];
let globalAccounts = [];

// Cache records by module so clicking/modal lookup is safe (no fragile inline escaping)
const recordCache = {
    deals: [],
    leads: [],
    tickets: [],
    projects: [],
    invoices: [],
};

// Track current view mode per module
const moduleView = {
    marketing: "kanban",
    crm: "kanban",
    projects: "grid",
    tickets: "grid",
};

// Track selected funnel id per module
const selectedFunnel = {
    marketing: null,
    crm: null,
    projects: null,
    tickets: null,
};

let activeDetailContext = null;

function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function scoreBadge(score, label = "", inverse = false, suffix = "") {
    const val = (score === null || score === undefined || isNaN(score)) ? null : Math.round(Number(score));
    if (val === null) return `<span class="score-badge score-med">N/A</span>`;
    let cls = "score-med";
    if (!inverse) {
        if (val >= 75) cls = "score-high";
        else if (val < 50) cls = "score-low";
    } else {
        // For urgency score: higher = more critical (red)
        if (val >= 75) cls = "score-low";
        else if (val < 50) cls = "score-high";
    }
    const text = label ? `${label}: ${val}${suffix}` : `${val}${suffix}`;
    return `<span class="score-badge ${cls}">${esc(text)}</span>`;
}

function statusPill(status) {
    const st = (status || "").toLowerCase().replace(/\s+/g, "-");
    return `<span class="status-pill status-${esc(st)}">${esc(status || "-")}</span>`;
}

async function fetchWithAuth(url, options = {}) {
    try {
        const headers = Object.assign({ "Authorization": currentToken }, options.headers || {});
        const response = await fetch(url, Object.assign({}, options, { headers }));
        if (response.status === 403) {
            alert("Forbidden: Your current role does not have permission for this action.");
            return null;
        }
        if (!response.ok) {
            const errText = await response.text();
            console.error(`HTTP ${response.status}:`, errText);
            return null;
        }
        return await response.json();
    } catch (error) {
        console.error("Fetch error:", error);
        return null;
    }
}

async function init() {
    await Promise.all([loadFunnels(), loadAccounts()]);
    resetFunnelForm();
    loadAnalytics();
}

async function loadAccounts() {
    const data = await fetchWithAuth(`${API_BASE}/accounts?limit=200`);
    globalAccounts = data || [];
    const sel = document.getElementById("dashboard-account-select");
    if (sel && globalAccounts.length) {
        const prev = sel.value;
        sel.innerHTML = globalAccounts.map(a =>
            `<option value="${a.id}">${esc(a.name)} (${esc(a.industry || "N/A")}, ${a.employee_count || 0} emp) — Conv: ${Math.round(a.conversion_score || 0)}%</option>`
        ).join("");
        if (prev && globalAccounts.some(a => String(a.id) === prev)) {
            sel.value = prev;
        }
    }
}

async function loadFunnels() {
    const data = await fetchWithAuth(`${API_BASE}/funnels`);
    globalFunnels = data || [];
    populateAllFunnelSelectors();
}

function populateAllFunnelSelectors() {
    const map = [
        { module: "crm", id: "crm-funnel-select" },
        { module: "marketing", id: "mkt-funnel-select" },
        { module: "tickets", id: "tickets-funnel-select" },
        { module: "projects", id: "projects-funnel-select" },
    ];
    map.forEach(({ module, id }) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const funnels = globalFunnels.filter(f => f.module_type === module);
        if (!funnels.length) {
            sel.innerHTML = `<option value="">No funnels configured</option>`;
            selectedFunnel[module] = null;
            return;
        }
        const prev = selectedFunnel[module];
        const validPrev = prev && funnels.some(f => f.id === prev);
        const chosen = validPrev ? prev : funnels[0].id;
        selectedFunnel[module] = chosen;
        sel.innerHTML = funnels.map(f =>
            `<option value="${f.id}" ${f.id === chosen ? "selected" : ""}>${esc(f.name)} (${(f.stages || []).length} stages)</option>`
        ).join("");
    });
}

function switchTab(tabId, clickedEl = null) {
    document.querySelectorAll(".drawer-menu li").forEach(li => li.classList.remove("active"));
    const targetLi = clickedEl || document.querySelector(`.drawer-menu li[data-tab="${tabId}"]`);
    if (targetLi) targetLi.classList.add("active");

    document.querySelectorAll(".workspace").forEach(section => section.classList.remove("active"));
    document.getElementById(tabId).classList.add("active");

    const titles = {
        dashboard: "Dashboard",
        marketing: "Marketing & Leads",
        crm: "CRM Pipeline",
        projects: "Projects",
        tickets: "Support Tickets",
        finance: "Finance (Orders)",
        settings: "Funnel Builder",
        admin: "Admin (RBAC)",
    };
    document.getElementById("breadcrumbs").innerText = titles[tabId] || tabId;

    const btnNew = document.getElementById("btn-new");
    if (["crm", "projects", "tickets", "marketing", "finance"].includes(tabId)) {
        btnNew.style.display = "inline-block";
    } else {
        btnNew.style.display = "none";
    }

    if (tabId === "dashboard") loadAnalytics();
    if (tabId === "marketing") loadModuleView("marketing");
    if (tabId === "crm") loadModuleView("crm");
    if (tabId === "projects") loadModuleView("projects");
    if (tabId === "tickets") loadModuleView("tickets");
    if (tabId === "finance") loadInvoices();
    if (tabId === "settings") renderExistingFunnels();
}

function changeRole() {
    currentToken = document.getElementById("role-selector").value;
    const activeTab = document.querySelector(".workspace.active").id;
    switchTab(activeTab);
}

// --- Dashboard & Analytics (Interactive Manage by Exception) ---
let trendMonths = 6;
let currentDrilldown = null; // { metric, title, rows, exceptionsOnly, accountData, isAccount }

async function loadAnalytics() {
    await Promise.all([
        loadExceptions(),
        loadScoreboard(),
        loadTrends(),
        loadAccountHealth(),
        loadCorrelations(),
    ]);
}

function setTrendMonths(months) {
    trendMonths = months;
    document.querySelectorAll("#trend-window-toggle button").forEach(b => {
        b.classList.toggle("active", parseInt(b.getAttribute("data-months")) === months);
    });
    const lbl = document.getElementById("trends-window-label");
    if (lbl) lbl.innerText = `(Last ${months} Months)`;
    loadTrends();
}

async function loadExceptions() {
    const data = await fetchWithAuth(`${API_BASE}/analytics/exceptions`);
    if (!data) return;
    document.getElementById("exc-accounts").innerText = data.at_risk_accounts;
    document.getElementById("exc-orders").innerText = data.overdue_orders;
    document.getElementById("exc-tickets").innerText = data.critical_tickets;
    document.getElementById("exc-deals").innerText = data.at_risk_deals;
    document.getElementById("exc-projects").innerText = data.at_risk_projects;
    document.getElementById("exc-leads").innerText = data.low_score_leads;
    const pill = document.getElementById("exc-total-pill");
    if (pill) pill.innerText = `${data.total_exceptions} total exceptions`;
}

function renderDelta(elId, deltaInfo, suffix = "") {
    const el = document.getElementById(elId);
    if (!el || !deltaInfo) return;
    const arrow = deltaInfo.direction === "up" ? "▲" : deltaInfo.direction === "down" ? "▼" : "●";
    const sign = deltaInfo.delta > 0 ? "+" : "";
    el.innerText = `${arrow} ${sign}${deltaInfo.delta}${suffix}`;
    el.className = `trend-delta delta-${deltaInfo.sentiment || "neutral"}`;
    el.title = deltaInfo.previous !== null ? `Current: ${deltaInfo.current}${suffix} vs Previous Month: ${deltaInfo.previous}${suffix}` : "No prior month comparison";
}

function renderSparkline(containerId, values, color = "#006494") {
    const el = document.getElementById(containerId);
    if (!el) return;
    const pts = (values || []).map((v, i) => ({ i, v: v === null || v === undefined ? null : Number(v) })).filter(p => p.v !== null);
    if (pts.length < 2) {
        el.innerHTML = `<div style="font-size:0.7rem;color:#94a3b8;padding-top:8px;">Insufficient trend history</div>`;
        return;
    }
    const w = 160, h = 28, pad = 3;
    const minV = Math.min(...pts.map(p => p.v));
    const maxV = Math.max(...pts.map(p => p.v));
    const span = maxV - minV || 1;
    const maxI = Math.max(1, (values.length - 1));
    const coords = pts.map(p => {
        const x = pad + (p.i / maxI) * (w - pad * 2);
        const y = h - pad - ((p.v - minV) / span) * (h - pad * 2);
        return [x, y, p.v];
    });
    const pathD = coords.map((c, idx) => `${idx === 0 ? "M" : "L"}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(" ");
    const areaD = `${pathD} L${coords[coords.length - 1][0].toFixed(1)},${h} L${coords[0][0].toFixed(1)},${h} Z`;
    const last = coords[coords.length - 1];
    el.innerHTML = `
        <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
            <path d="${areaD}" fill="${color}" fill-opacity="0.12"></path>
            <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
            <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.8" fill="${color}"></circle>
        </svg>
    `;
}

function renderBarLineChart(containerId, labels, barVals, lineVals, lineColor, barLabelPrefix = "", lineSuffix = "") {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!labels || !labels.length) {
        el.innerHTML = `<div style="font-size:0.8rem;color:#94a3b8;padding:40px 0;text-align:center;">No trend data available</div>`;
        return;
    }
    const w = 440, h = 155, padL = 38, padR = 36, padT = 14, padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const n = labels.length;
    const maxBar = Math.max(1, ...barVals.map(v => Number(v) || 0));
    const validLine = lineVals.filter(v => v !== null && v !== undefined).map(Number);
    const maxLine = lineSuffix === "%" || lineSuffix === "" && validLine.every(v => v <= 100 && v >= 0)
        ? 100
        : Math.max(1, ...validLine, maxBar);
    const fmtCompact = (v) => v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${Math.round(v)}`;

    let barsSvg = "";
    let labelsSvg = "";
    const slotW = plotW / n;
    const barW = Math.max(8, Math.min(28, slotW * 0.56));
    const linePts = [];

    for (let i = 0; i < n; i++) {
        const bv = Number(barVals[i]) || 0;
        const bh = (bv / maxBar) * plotH;
        const bx = padL + i * slotW + (slotW - barW) / 2;
        const by = padT + plotH - bh;
        const cx = padL + i * slotW + slotW / 2;
        barsSvg += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="#006494" fill-opacity="0.22"><title>${esc(labels[i])}: ${barLabelPrefix}${Math.round(bv).toLocaleString()}</title></rect>`;

        if (n <= 8 || i % 2 === 0 || i === n - 1) {
            labelsSvg += `<text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="9.5" fill="#64748b">${esc(labels[i])}</text>`;
        }

        if (lineVals[i] !== null && lineVals[i] !== undefined) {
            const lv = Number(lineVals[i]);
            const ly = padT + plotH - (Math.min(lv, maxLine) / maxLine) * plotH;
            linePts.push({ x: cx, y: ly, v: lv, lbl: labels[i] });
        }
    }

    let lineSvg = "";
    if (linePts.length >= 2) {
        const d = linePts.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        lineSvg += `<path d="${d}" fill="none" stroke="${lineColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>`;
    }
    linePts.forEach(p => {
        const titleVal = barLabelPrefix && lineColor === "#16a34a" ? `${barLabelPrefix}${Math.round(p.v).toLocaleString()}` : `${p.v}${lineSuffix}`;
        lineSvg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="${lineColor}" stroke="white" stroke-width="1"><title>${esc(p.lbl)}: ${titleVal}</title></circle>`;
    });

    const gridSvg = `
        <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#e2e8f0" stroke-dasharray="3,3"></line>
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${w - padR}" y2="${padT + plotH / 2}" stroke="#e2e8f0" stroke-dasharray="3,3"></line>
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#cbd5e1"></line>
        <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" font-size="9" fill="#64748b">${barLabelPrefix}${fmtCompact(maxBar)}</text>
        <text x="${padL - 5}" y="${padT + plotH}" text-anchor="end" font-size="9" fill="#64748b">0</text>
        <text x="${w - padR + 5}" y="${padT + 4}" text-anchor="start" font-size="9" fill="${lineColor}">${lineColor === "#16a34a" ? barLabelPrefix + fmtCompact(maxLine) : Math.round(maxLine) + lineSuffix}</text>
        <text x="${w - padR + 5}" y="${padT + plotH}" text-anchor="start" font-size="9" fill="${lineColor}">0</text>
    `;

    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">${gridSvg}${barsSvg}${lineSvg}${labelsSvg}</svg>`;
}

async function loadTrends() {
    const data = await fetchWithAuth(`${API_BASE}/analytics/trends?months=${trendMonths}`);
    if (!data || !data.series) return;
    const { labels, series } = data;

    // Sparklines & MoM deltas on scoreboard cards
    renderDelta("delta-leads", series.leads.delta_score);
    renderSparkline("spark-leads", series.leads.avg_scores, "#006494");

    renderDelta("delta-deals", series.deals.delta_score, "%");
    renderSparkline("spark-deals", series.deals.avg_scores, "#16a34a");

    renderDelta("delta-tickets", series.tickets.delta_score);
    renderSparkline("spark-tickets", series.tickets.avg_scores, "#dc2626");

    renderDelta("delta-projects", series.projects.delta_score);
    renderSparkline("spark-projects", series.projects.avg_scores, "#0284c7");

    renderDelta("delta-orders", series.orders.delta_score);
    renderSparkline("spark-orders", series.orders.avg_scores, "#d97706");

    // 4 Trend Charts
    renderBarLineChart("chart-deals", labels, series.deals.values, series.deals.won_values, "#16a34a", "$", "");
    renderBarLineChart("chart-leads", labels, series.leads.counts, series.leads.avg_scores, "#006494", "", "");
    renderBarLineChart("chart-tickets", labels, series.tickets.counts, series.tickets.avg_scores, "#dc2626", "", "");
    renderBarLineChart("chart-orders", labels, series.orders.values, series.orders.avg_scores, "#d97706", "$", "");
}

async function loadAccountHealth() {
    const sel = document.getElementById("dashboard-account-select");
    const accountId = (sel && sel.value) ? sel.value : 1;
    const healthData = await fetchWithAuth(`${API_BASE}/accounts/${accountId}/health`);
    if (healthData && !healthData.error) {
        const hEl = document.getElementById("kpi-health");
        hEl.innerText = Math.round(healthData.health_score);
        hEl.style.color = healthData.health_score >= 80 ? "#16a34a" : healthData.health_score >= 50 ? "#d97706" : "#dc2626";
        document.getElementById("kpi-health-status").innerText = healthData.health_status;

        document.getElementById("kpi-churn").innerText = `${healthData.churn_probability_pct}%`;
        document.getElementById("kpi-churn-drivers").innerText = `${healthData.open_tickets} open ticket(s), ${healthData.overdue_orders} overdue`;

        document.getElementById("kpi-conversion").innerText = `${Math.round(healthData.conversion_score)}%`;
        document.getElementById("kpi-demographics").innerText = `${healthData.industry || "Unknown"} • ${healthData.employee_count} employees`;

        document.getElementById("kpi-ltv").innerText = `$${Math.round(healthData.projected_ltv).toLocaleString()}`;
        document.getElementById("kpi-realized-ltv").innerText = `Realized: $${Math.round(healthData.realized_ltv).toLocaleString()}`;
    }
}

async function loadScoreboard() {
    const summary = await fetchWithAuth(`${API_BASE}/analytics/summary`);
    if (!summary) return;
    document.getElementById("summary-lead-score").innerText = summary.scores.avg_lead_score;
    document.getElementById("summary-lead-count").innerText = `${summary.counts.leads} leads • Click to inspect`;

    document.getElementById("summary-win-prob").innerText = `${summary.scores.avg_win_probability}%`;
    document.getElementById("summary-deal-count").innerText = `${summary.counts.deals} deals ($${Math.round(summary.totals.pipeline_value).toLocaleString()})`;

    document.getElementById("summary-urgency").innerText = summary.scores.avg_ticket_urgency;
    document.getElementById("summary-ticket-count").innerText = `${summary.counts.tickets} tickets • Click to inspect`;

    document.getElementById("summary-project-health").innerText = summary.scores.avg_project_health;
    document.getElementById("summary-project-count").innerText = `${summary.counts.projects} projects • Click to inspect`;

    document.getElementById("summary-order-score").innerText = summary.scores.avg_order_score;
    document.getElementById("summary-order-count").innerText = `${summary.counts.orders} orders ($${Math.round(summary.totals.orders_value).toLocaleString()})`;
}

async function loadCorrelations() {
    const list = document.getElementById("insights-list");
    list.innerHTML = "<li>Loading insights...</li>";
    const data = await fetchWithAuth(`${API_BASE}/analytics/correlations`);
    if (data && (data.items || data.insights)) {
        list.innerHTML = "";
        const items = data.items || data.insights.map(t => ({ text: t, drilldown_metric: "deals" }));
        items.forEach(item => {
            const li = document.createElement("li");
            li.className = "clickable-insight";
            li.onclick = () => openDrilldown(item.drilldown_metric || "deals", false);
            li.innerHTML = `<span class="material-icons-outlined" style="vertical-align: middle; font-size: 18px; color: var(--md-sys-color-primary); margin-right: 6px;">auto_awesome</span> ${esc(item.text)} <span style="float:right; color:var(--md-sys-color-primary); font-size:0.78rem; font-weight:500;">View data &rarr;</span>`;
            list.appendChild(li);
        });
    } else {
        list.innerHTML = "<li>Failed to load insights or permission denied for this role.</li>";
    }
}

// --- Drill-Down Modal Logic ---
async function openDrilldown(metric, exceptionsOnly = false) {
    currentDrilldown = { metric, title: metric, rows: [], exceptionsOnly, isAccount: false };
    document.getElementById("drilldown-controls").style.display = "flex";
    document.getElementById("drilldown-search").value = "";
    document.querySelectorAll("#drilldown-filter-toggle button").forEach(b => {
        b.classList.toggle("active", (b.getAttribute("data-mode") === "exc") === exceptionsOnly);
    });
    document.getElementById("drilldown-modal").classList.add("show");
    document.getElementById("drilldown-body").innerHTML = `<div style="padding:20px;">Loading records...</div>`;

    const modBtn = document.getElementById("drilldown-open-module");
    modBtn.style.display = metric === "at_risk_accounts" ? "none" : "inline-block";

    await fetchDrilldownData();
}

async function fetchDrilldownData() {
    if (!currentDrilldown || currentDrilldown.isAccount) return;
    const { metric, exceptionsOnly } = currentDrilldown;
    const url = `${API_BASE}/analytics/drilldown/${metric}?exceptions_only=${exceptionsOnly ? "true" : "false"}`;
    const data = await fetchWithAuth(url);
    if (!data) {
        document.getElementById("drilldown-body").innerHTML = `<div style="padding:20px;">Permission denied or error loading drill-down.</div>`;
        return;
    }
    currentDrilldown.title = data.title || metric;
    currentDrilldown.rows = data.rows || [];

    // Sync into recordCache so clicking any row opens the full editable Detail Modal
    if (metric === "leads") recordCache.leads = currentDrilldown.rows;
    if (metric === "deals") recordCache.deals = currentDrilldown.rows;
    if (metric === "tickets") recordCache.tickets = currentDrilldown.rows;
    if (metric === "projects") recordCache.projects = currentDrilldown.rows;
    if (metric === "orders") recordCache.invoices = currentDrilldown.rows;

    renderDrilldownRows();
}

function setDrilldownExceptionFilter(exceptionsOnly) {
    if (!currentDrilldown || currentDrilldown.isAccount) return;
    currentDrilldown.exceptionsOnly = exceptionsOnly;
    document.querySelectorAll("#drilldown-filter-toggle button").forEach(b => {
        b.classList.toggle("active", (b.getAttribute("data-mode") === "exc") === exceptionsOnly);
    });
    fetchDrilldownData();
}

function renderDrilldownRows() {
    if (!currentDrilldown || currentDrilldown.isAccount) return;
    const { metric, title, rows, exceptionsOnly } = currentDrilldown;
    const q = (document.getElementById("drilldown-search").value || "").toLowerCase().trim();
    const filtered = q ? rows.filter(r => JSON.stringify(r).toLowerCase().includes(q)) : rows;

    document.getElementById("drilldown-title").innerText = `${title} ${exceptionsOnly ? "(Exceptions Only)" : "(All Records)"}`;
    document.getElementById("drilldown-subtitle").innerText = `Showing ${filtered.length} of ${rows.length} record(s) sorted worst-first. Click any row to edit & re-score.`;

    const body = document.getElementById("drilldown-body");
    if (!filtered.length) {
        body.innerHTML = `<div class="drilldown-note">No matching records found. ${exceptionsOnly ? "Great news — zero exceptions in this category!" : ""}</div>`;
        return;
    }

    let summaryHtml = `<div class="drilldown-summary-bar"><span class="summary-pill">${filtered.length} records</span>`;
    let headHtml = "";
    let bodyHtml = "";

    if (metric === "at_risk_accounts") {
        const avgH = (filtered.reduce((s, r) => s + r.health_score, 0) / filtered.length).toFixed(1);
        summaryHtml += `<span class="summary-pill">Avg Health: ${avgH}</span>`;
        headHtml = `<tr><th>ID</th><th>Health</th><th>Churn %</th><th>Account</th><th>Industry</th><th>Open Tkt</th><th>Overdue</th><th>Exception Driver</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="inspectAccountFromDrilldown(${r.account_id})">
                <td>${r.account_id}</td>
                <td>${scoreBadge(r.health_score)}</td>
                <td>${r.churn_probability_pct}%</td>
                <td><b>${esc(r.account_name)}</b></td>
                <td>${esc(r.industry || "-")} (${r.employee_count})</td>
                <td>${r.open_tickets}</td>
                <td>${r.overdue_orders}</td>
                <td>${esc(r.exception_reason)}</td>
            </tr>
        `).join("");
    } else if (metric === "leads") {
        const avg = (filtered.reduce((s, r) => s + (r.lead_score || 0), 0) / filtered.length).toFixed(1);
        summaryHtml += `<span class="summary-pill">Avg Lead Score: ${avg}</span>`;
        headHtml = `<tr><th>ID</th><th>Score</th><th>Email</th><th>Account</th><th>Stage</th><th>Source</th><th>Notes</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="openDetailModal('marketing', ${r.id})">
                <td>${r.id}</td>
                <td>${scoreBadge(r.lead_score)}</td>
                <td><b>${esc(r.email)}</b></td>
                <td>${esc(r.account_name || "#" + r.account_id)}</td>
                <td><span class="stage-pill">${esc(r.stage_name || "-")}</span></td>
                <td>${esc(r.utm_source)}</td>
                <td>${esc((r.notes || "").substring(0, 40))}</td>
            </tr>
        `).join("");
    } else if (metric === "deals") {
        const avg = (filtered.reduce((s, r) => s + (r.win_probability || 0), 0) / filtered.length).toFixed(1);
        const total = filtered.reduce((s, r) => s + (r.value || 0), 0);
        summaryHtml += `<span class="summary-pill">Avg Win Prob: ${avg}%</span><span class="summary-pill">Total Pipeline: $${Math.round(total).toLocaleString()}</span>`;
        headHtml = `<tr><th>ID</th><th>Win Prob</th><th>Deal Title</th><th>Account</th><th>Stage</th><th>Value</th><th>Resp (min)</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="openDetailModal('crm', ${r.id})">
                <td>${r.id}</td>
                <td>${scoreBadge(r.win_probability, "", false, "%")}</td>
                <td><b>${esc(r.title)}</b></td>
                <td>${esc(r.account_name || "#" + r.account_id)}</td>
                <td><span class="stage-pill">${esc(r.stage_name || "-")}</span></td>
                <td>$${Math.round(r.value).toLocaleString()}</td>
                <td>${Math.round(r.response_time_minutes)}</td>
            </tr>
        `).join("");
    } else if (metric === "tickets") {
        const avg = (filtered.reduce((s, r) => s + (r.urgency_score || 0), 0) / filtered.length).toFixed(1);
        summaryHtml += `<span class="summary-pill">Avg Urgency: ${avg}</span>`;
        headHtml = `<tr><th>ID</th><th>Urgency</th><th>Subject</th><th>Account</th><th>Priority</th><th>Status</th><th>Category</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="openDetailModal('tickets', ${r.id})">
                <td>${r.id}</td>
                <td>${scoreBadge(r.urgency_score, "", true)}</td>
                <td><b>${esc(r.subject)}</b></td>
                <td>${esc(r.account_name || "#" + r.account_id)}</td>
                <td>${esc(r.priority)}</td>
                <td>${statusPill(r.status)}</td>
                <td>${esc(r.category_tag)}</td>
            </tr>
        `).join("");
    } else if (metric === "projects") {
        const avg = (filtered.reduce((s, r) => s + (r.health_score || 0), 0) / filtered.length).toFixed(1);
        const total = filtered.reduce((s, r) => s + (r.budget || 0), 0);
        summaryHtml += `<span class="summary-pill">Avg Health: ${avg}</span><span class="summary-pill">Total Budget: $${Math.round(total).toLocaleString()}</span>`;
        headHtml = `<tr><th>ID</th><th>Health</th><th>Project Title</th><th>Account</th><th>Status</th><th>Budget</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="openDetailModal('projects', ${r.id})">
                <td>${r.id}</td>
                <td>${scoreBadge(r.health_score)}</td>
                <td><b>${esc(r.title)}</b></td>
                <td>${esc(r.account_name || "#" + r.account_id)}</td>
                <td>${statusPill(r.status)}</td>
                <td>$${Math.round(r.budget).toLocaleString()}</td>
            </tr>
        `).join("");
    } else if (metric === "orders") {
        const avg = (filtered.reduce((s, r) => s + (r.order_score || 0), 0) / filtered.length).toFixed(1);
        const total = filtered.reduce((s, r) => s + (r.amount || 0), 0);
        summaryHtml += `<span class="summary-pill">Avg Order Score: ${avg}</span><span class="summary-pill">Total Value: $${Math.round(total).toLocaleString()}</span>`;
        headHtml = `<tr><th>ID</th><th>Score</th><th>Invoice #</th><th>Account</th><th>Amount</th><th>Status</th><th>Margin %</th><th>Due Date</th></tr>`;
        bodyHtml = filtered.map(r => `
            <tr onclick="openDetailModal('finance', ${r.id})">
                <td>${r.id}</td>
                <td>${scoreBadge(r.order_score)}</td>
                <td><b>${esc(r.invoice_number)}</b></td>
                <td>${esc(r.account_name || "#" + r.account_id)}</td>
                <td>$${Math.round(r.amount).toLocaleString()}</td>
                <td>${statusPill(r.status)}</td>
                <td>${Number(r.gross_margin_pct).toFixed(1)}%</td>
                <td>${r.due_date ? new Date(r.due_date).toLocaleDateString() : "-"}</td>
            </tr>
        `).join("");
    }
    summaryHtml += `</div>`;

    body.innerHTML = `
        ${summaryHtml}
        <div class="table-container">
            <table class="dense-table">
                <thead>${headHtml}</thead>
                <tbody>${bodyHtml}</tbody>
            </table>
        </div>
    `;
}

async function openAccountDrilldown(metric) {
    const sel = document.getElementById("dashboard-account-select");
    const accountId = (sel && sel.value) ? parseInt(sel.value) : 1;
    currentDrilldown = { metric, isAccount: true, accountId };
    document.getElementById("drilldown-controls").style.display = "none";
    document.getElementById("drilldown-modal").classList.add("show");
    document.getElementById("drilldown-body").innerHTML = `<div style="padding:20px;">Loading account details...</div>`;

    const data = await fetchWithAuth(`${API_BASE}/analytics/drilldown/${metric}?account_id=${accountId}`);
    if (!data || !data.account) {
        document.getElementById("drilldown-body").innerHTML = `<div style="padding:20px;">Failed to load account drill-down.</div>`;
        return;
    }

    const a = data.account;
    recordCache.deals = data.deals || [];
    recordCache.leads = data.leads || [];
    recordCache.tickets = data.tickets || [];
    recordCache.projects = data.projects || [];
    recordCache.invoices = data.orders || [];

    const labels = {
        account_health: "Health Score Breakdown",
        account_churn: "Churn Risk Drivers",
        account_conversion: "Conversion Likelihood Breakdown",
        account_ltv: "Projected & Realized LTV Breakdown",
    };
    document.getElementById("drilldown-title").innerText = `${a.account_name} — ${labels[metric] || "Details"}`;
    document.getElementById("drilldown-subtitle").innerText = `${a.industry || "N/A"} • ${a.employee_count} employees • Click any record below to edit & re-score`;

    const miniTable = (rows, head, rowFn, emptyText) => rows.length
        ? `<div class="table-container"><table class="dense-table"><thead>${head}</thead><tbody>${rows.map(rowFn).join("")}</tbody></table></div>`
        : `<div style="font-size:0.8rem;color:#64748b;padding:4px 0;">${emptyText}</div>`;

    document.getElementById("drilldown-body").innerHTML = `
        <div class="drilldown-note">${esc(a.actionable_insight)}</div>
        <div class="drilldown-summary-bar" style="margin-top:10px;">
            ${scoreBadge(a.health_score, "Health")}
            ${scoreBadge(a.churn_probability_pct, "Churn", true, "%")}
            ${scoreBadge(a.conversion_score, "Conversion", false, "%")}
            <span class="summary-pill">Realized LTV: $${Math.round(a.realized_ltv).toLocaleString()}</span>
            <span class="summary-pill">Projected LTV: $${Math.round(a.projected_ltv).toLocaleString()}</span>
            <span class="summary-pill">Avg Sentiment: ${a.avg_sentiment}</span>
        </div>

        <div class="drilldown-section-title">Open &amp; Historical Tickets (${(data.tickets || []).length})</div>
        ${miniTable(
            data.tickets || [],
            `<tr><th>Urgency</th><th>Subject</th><th>Priority</th><th>Status</th></tr>`,
            t => `<tr onclick="openDetailModal('tickets', ${t.id})"><td>${scoreBadge(t.urgency_score, "", true)}</td><td>${esc(t.subject)}</td><td>${esc(t.priority)}</td><td>${statusPill(t.status)}</td></tr>`,
            "No tickets for this account."
        )}

        <div class="drilldown-section-title">Orders / Invoices (${(data.orders || []).length})</div>
        ${miniTable(
            data.orders || [],
            `<tr><th>Order Score</th><th>Invoice #</th><th>Amount</th><th>Status</th><th>Margin %</th></tr>`,
            i => `<tr onclick="openDetailModal('finance', ${i.id})"><td>${scoreBadge(i.order_score)}</td><td>${esc(i.invoice_number)}</td><td>$${Math.round(i.amount).toLocaleString()}</td><td>${statusPill(i.status)}</td><td>${Number(i.gross_margin_pct).toFixed(1)}%</td></tr>`,
            "No orders for this account."
        )}

        <div class="drilldown-section-title">CRM Deals (${(data.deals || []).length})</div>
        ${miniTable(
            data.deals || [],
            `<tr><th>Win Prob</th><th>Title</th><th>Stage</th><th>Value</th></tr>`,
            d => `<tr onclick="openDetailModal('crm', ${d.id})"><td>${scoreBadge(d.win_probability, "", false, "%")}</td><td>${esc(d.title)}</td><td><span class="stage-pill">${esc(d.stage_name || "-")}</span></td><td>$${Math.round(d.value).toLocaleString()}</td></tr>`,
            "No deals for this account."
        )}

        <div class="drilldown-section-title">Marketing Leads (${(data.leads || []).length})</div>
        ${miniTable(
            data.leads || [],
            `<tr><th>Lead Score</th><th>Email</th><th>Source</th><th>Stage</th></tr>`,
            l => `<tr onclick="openDetailModal('marketing', ${l.id})"><td>${scoreBadge(l.lead_score)}</td><td>${esc(l.email)}</td><td>${esc(l.utm_source)}</td><td><span class="stage-pill">${esc(l.stage_name || "-")}</span></td></tr>`,
            "No leads for this account."
        )}

        <div class="drilldown-section-title">Projects (${(data.projects || []).length})</div>
        ${miniTable(
            data.projects || [],
            `<tr><th>Health</th><th>Title</th><th>Status</th><th>Budget</th></tr>`,
            p => `<tr onclick="openDetailModal('projects', ${p.id})"><td>${scoreBadge(p.health_score)}</td><td>${esc(p.title)}</td><td>${statusPill(p.status)}</td><td>$${Math.round(p.budget).toLocaleString()}</td></tr>`,
            "No projects for this account."
        )}
    `;
}

function inspectAccountFromDrilldown(accountId) {
    const sel = document.getElementById("dashboard-account-select");
    if (sel) sel.value = String(accountId);
    loadAccountHealth();
    openAccountDrilldown("account_health");
}

function jumpFromDrilldown() {
    if (!currentDrilldown) return;
    const modMap = { leads: "marketing", deals: "crm", tickets: "tickets", projects: "projects", orders: "finance" };
    const tab = modMap[currentDrilldown.metric];
    closeDrilldownModal();
    if (tab) switchTab(tab);
}

function closeDrilldownModal() {
    document.getElementById("drilldown-modal").classList.remove("show");
    currentDrilldown = null;
}

// --- Unified Module View (Kanban + Grid + Funnel Switcher) ---
const MODULE_CFG = {
    marketing: { endpoint: "leads", selectId: "mkt-funnel-select", kanbanId: "mkt-kanban", gridWrapId: "mkt-grid-wrap", tableId: "leads-table", summaryId: "mkt-summary", scoreKey: "lead_score", scoreLabel: "Lead", inverseScore: false },
    crm:       { endpoint: "deals", selectId: "crm-funnel-select", kanbanId: "crm-kanban", gridWrapId: "crm-grid-wrap", tableId: "deals-table", summaryId: "crm-summary", scoreKey: "win_probability", scoreLabel: "Win", inverseScore: false },
    tickets:   { endpoint: "tickets", selectId: "tickets-funnel-select", kanbanId: "tickets-kanban", gridWrapId: "tickets-grid-wrap", tableId: "tickets-table", summaryId: "tickets-summary", scoreKey: "urgency_score", scoreLabel: "Urgency", inverseScore: true },
    projects:  { endpoint: "projects", selectId: "projects-funnel-select", kanbanId: "projects-kanban", gridWrapId: "projects-grid-wrap", tableId: "projects-table", summaryId: "projects-summary", scoreKey: "health_score", scoreLabel: "Health", inverseScore: false },
};

function setModuleView(moduleType, view) {
    moduleView[moduleType] = view;
    const section = document.getElementById(moduleType);
    section.querySelectorAll(".view-toggle button").forEach(btn => {
        btn.classList.toggle("active", btn.getAttribute("data-view") === view);
    });
    loadModuleView(moduleType);
}

async function loadModuleView(moduleType) {
    const cfg = MODULE_CFG[moduleType];
    const sel = document.getElementById(cfg.selectId);
    const funnelId = sel && sel.value ? parseInt(sel.value) : null;
    selectedFunnel[moduleType] = funnelId;

    const view = moduleView[moduleType];
    const kanbanEl = document.getElementById(cfg.kanbanId);
    const gridWrap = document.getElementById(cfg.gridWrapId);
    kanbanEl.style.display = view === "kanban" ? "flex" : "none";
    gridWrap.style.display = view === "grid" ? "block" : "none";

    const url = funnelId ? `${API_BASE}/${cfg.endpoint}?funnel_id=${funnelId}` : `${API_BASE}/${cfg.endpoint}`;
    const data = await fetchWithAuth(url);
    if (!data) {
        if (view === "kanban") kanbanEl.innerHTML = `<div style="padding:20px;">Permission Denied or Error loading data.</div>`;
        else document.querySelector(`#${cfg.tableId} tbody`).innerHTML = `<tr><td colspan="10">Permission Denied or Error loading data.</td></tr>`;
        return;
    }

    recordCache[cfg.endpoint] = data;

    // Summary pill
    const avgScore = data.length
        ? (data.reduce((sum, x) => sum + (Number(x[cfg.scoreKey]) || 0), 0) / data.length).toFixed(1)
        : "0";
    let extra = "";
    if (moduleType === "crm") {
        const totalVal = data.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
        extra = ` • Pipeline: $${Math.round(totalVal).toLocaleString()}`;
    } else if (moduleType === "projects") {
        const totalBud = data.reduce((sum, p) => sum + (Number(p.budget) || 0), 0);
        extra = ` • Budget: $${Math.round(totalBud).toLocaleString()}`;
    }
    document.getElementById(cfg.summaryId).innerText = `${data.length} records • Avg ${cfg.scoreLabel}: ${avgScore}${extra}`;

    if (view === "kanban") {
        renderKanban(moduleType, cfg, funnelId, data);
    } else {
        renderModuleGrid(moduleType, cfg, data);
    }
}

function renderKanban(moduleType, cfg, funnelId, data) {
    const board = document.getElementById(cfg.kanbanId);
    const funnel = globalFunnels.find(f => f.id === funnelId);
    if (!funnel) {
        board.innerHTML = `<div class="card-panel">No funnel configured for ${esc(moduleType)}. Go to <b>Funnel Builder</b> to create one.</div>`;
        return;
    }

    const stages = [...(funnel.stages || [])].sort((a, b) => a.order_index - b.order_index);
    board.innerHTML = "";

    stages.forEach((stage, idx) => {
        const col = document.createElement("div");
        col.className = "kanban-column";
        const items = data.filter(d => d.stage_id === stage.id);
        const nextStage = idx + 1 < stages.length ? stages[idx + 1] : null;
        const avgColScore = items.length
            ? Math.round(items.reduce((s, x) => s + (Number(x[cfg.scoreKey]) || 0), 0) / items.length)
            : "-";

        let colMeta = `${items.length} items • Avg: ${avgColScore}`;
        if (moduleType === "crm") {
            const colVal = items.reduce((s, x) => s + (Number(x.value) || 0), 0);
            colMeta = `${items.length} • $${Math.round(colVal).toLocaleString()}`;
        }

        const cardsHtml = items.map(item => {
            const title = moduleType === "crm" ? item.title
                : moduleType === "marketing" ? item.email
                : moduleType === "tickets" ? item.subject
                : item.title;
            const subtitle = moduleType === "crm" ? `$${Math.round(item.value).toLocaleString()} • ${item.response_time_minutes}m resp`
                : moduleType === "marketing" ? `${item.utm_source} / ${item.utm_campaign}`
                : moduleType === "tickets" ? `${item.priority} • ${item.category_tag} • ${item.status}`
                : `$${Math.round(item.budget).toLocaleString()} • ${item.status}`;
            const demo = item.account_industry ? ` (${item.account_industry}, ${item.account_employees} emp)` : "";
            const notesRaw = item.notes || "";
            const notesTrunc = notesRaw.length > 70 ? notesRaw.substring(0, 70) + "..." : notesRaw;
            const suffix = moduleType === "crm" ? "%" : "";
            const badge = scoreBadge(item[cfg.scoreKey], cfg.scoreLabel, cfg.inverseScore, suffix);

            return `
                <div class="kanban-card">
                    <div class="kanban-card-top">
                        ${badge}
                        <span class="stage-pill">${esc(stage.name)}</span>
                    </div>
                    <div class="kanban-card-title" onclick="openDetailModal('${moduleType}', ${item.id})">${esc(title)}</div>
                    <div class="kanban-card-meta">${esc(item.account_name || "Account #" + item.account_id)}${esc(demo)}</div>
                    <div class="kanban-card-meta"><b>${esc(subtitle)}</b></div>
                    ${notesTrunc ? `<div class="kanban-card-note">${esc(notesTrunc)}</div>` : ""}
                    <div class="kanban-card-actions">
                        <button class="btn-secondary" onclick="openDetailModal('${moduleType}', ${item.id})">Details</button>
                        <button class="btn-secondary" onclick="openNoteModal(${item.id}, '${cfg.endpoint}')">Note</button>
                        ${nextStage ? `<button class="btn-primary" onclick="progressStage(${item.id}, '${moduleType}', ${nextStage.id})">Progress &rarr;</button>` : ""}
                    </div>
                </div>
            `;
        }).join("");

        col.innerHTML = `
            <div class="kanban-column-header">
                <span>${esc(stage.name)}</span>
                <span class="kanban-col-meta">${esc(colMeta)}</span>
            </div>
            <div class="kanban-cards">
                ${cardsHtml || `<div style="font-size:0.8rem; color:#64748b; padding:8px;">No records in this stage</div>`}
            </div>
        `;
        board.appendChild(col);
    });
}

function renderModuleGrid(moduleType, cfg, data) {
    const tbody = document.querySelector(`#${cfg.tableId} tbody`);
    tbody.innerHTML = "";
    if (!data.length) {
        tbody.innerHTML = `<tr><td colspan="10">No records found for this funnel.</td></tr>`;
        return;
    }

    data.forEach(item => {
        const tr = document.createElement("tr");
        tr.onclick = (e) => {
            if (e.target.tagName === "BUTTON") return;
            openDetailModal(moduleType, item.id);
        };

        const noteShort = (item.notes || "").length > 36 ? item.notes.substring(0, 36) + "..." : (item.notes || "");

        if (moduleType === "marketing") {
            tr.innerHTML = `
                <td>${item.id}</td>
                <td>${scoreBadge(item.lead_score, "", false)}</td>
                <td><b>${esc(item.email)}</b></td>
                <td>${esc(item.account_name || "#" + item.account_id)}</td>
                <td><span class="stage-pill">${esc(item.stage_name || "Unassigned")}</span></td>
                <td>${esc(item.utm_source)}</td>
                <td>${esc(item.utm_campaign)}</td>
                <td>${esc(noteShort)}</td>
                <td><button class="btn-secondary btn-sm" onclick="openDetailModal('marketing', ${item.id})">View</button></td>
            `;
        } else if (moduleType === "crm") {
            tr.innerHTML = `
                <td>${item.id}</td>
                <td>${scoreBadge(item.win_probability, "", false, "%")}</td>
                <td><b>${esc(item.title)}</b></td>
                <td>${esc(item.account_name || "#" + item.account_id)}</td>
                <td><span class="stage-pill">${esc(item.stage_name || "Unassigned")}</span></td>
                <td>$${Math.round(item.value).toLocaleString()}</td>
                <td>${Number(item.response_time_minutes).toFixed(0)}</td>
                <td>${esc(noteShort)}</td>
                <td><button class="btn-secondary btn-sm" onclick="openDetailModal('crm', ${item.id})">View</button></td>
            `;
        } else if (moduleType === "tickets") {
            tr.innerHTML = `
                <td>${item.id}</td>
                <td>${scoreBadge(item.urgency_score, "", true)}</td>
                <td>${esc(item.account_name || "#" + item.account_id)}</td>
                <td><b>${esc(item.subject)}</b></td>
                <td>${esc(item.priority)}</td>
                <td><span class="stage-pill">${esc(item.stage_name || "Unassigned")}</span></td>
                <td>${statusPill(item.status)}</td>
                <td>${esc(item.category_tag)}</td>
                <td>${Number(item.first_response_hours).toFixed(1)}</td>
                <td><button class="btn-secondary btn-sm" onclick="openDetailModal('tickets', ${item.id})">View</button></td>
            `;
        } else if (moduleType === "projects") {
            tr.innerHTML = `
                <td>${item.id}</td>
                <td>${scoreBadge(item.health_score, "", false)}</td>
                <td>${esc(item.account_name || "#" + item.account_id)}</td>
                <td><b>${esc(item.title)}</b></td>
                <td><span class="stage-pill">${esc(item.stage_name || "Unassigned")}</span></td>
                <td>${statusPill(item.status)}</td>
                <td>$${Math.round(item.budget).toLocaleString()}</td>
                <td><button class="btn-secondary btn-sm" onclick="openDetailModal('projects', ${item.id})">View</button></td>
            `;
        }
        tbody.appendChild(tr);
    });
}

// --- Finance / Orders ---
async function loadInvoices() {
    const tbody = document.querySelector("#invoices-table tbody");
    tbody.innerHTML = `<tr><td colspan="10">Loading...</td></tr>`;
    const data = await fetchWithAuth(`${API_BASE}/invoices`);
    if (!data) {
        tbody.innerHTML = `<tr><td colspan="10">Permission Denied or Error</td></tr>`;
        return;
    }
    recordCache.invoices = data;

    const avgScore = data.length
        ? (data.reduce((s, i) => s + (Number(i.order_score) || 0), 0) / data.length).toFixed(1)
        : "0";
    const totalAmt = data.reduce((s, i) => s + (Number(i.amount) || 0), 0);
    document.getElementById("finance-summary").innerText = `${data.length} orders • Avg Order Score: ${avgScore} • Total: $${Math.round(totalAmt).toLocaleString()}`;

    tbody.innerHTML = "";
    data.forEach(item => {
        const tr = document.createElement("tr");
        tr.onclick = (e) => {
            if (e.target.tagName === "BUTTON") return;
            openDetailModal("finance", item.id);
        };
        tr.innerHTML = `
            <td>${item.id}</td>
            <td>${scoreBadge(item.order_score, "", false)}</td>
            <td><b>${esc(item.invoice_number)}</b></td>
            <td>${esc(item.account_name || "#" + item.account_id)}</td>
            <td>${esc(item.deal_title || "-")}</td>
            <td>$${Math.round(item.amount).toLocaleString()}</td>
            <td>${statusPill(item.status)}</td>
            <td>${item.due_date ? new Date(item.due_date).toLocaleDateString() : "-"}</td>
            <td>${Number(item.gross_margin_pct).toFixed(1)}%</td>
            <td><button class="btn-secondary btn-sm" onclick="openDetailModal('finance', ${item.id})">View Order</button></td>
        `;
        tbody.appendChild(tr);
    });
}

// --- Stage Progression & Notes ---
async function progressStage(id, moduleType, nextStageId) {
    const cfg = MODULE_CFG[moduleType];
    const res = await fetchWithAuth(`${API_BASE}/${cfg.endpoint}/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage_id: nextStageId }),
    });
    if (res) loadModuleView(moduleType);
}

function openNoteModal(id, endpoint) {
    const item = (recordCache[endpoint] || []).find(x => x.id === id);
    document.getElementById("note-entity-id").value = id;
    document.getElementById("note-entity-type").value = endpoint;
    document.getElementById("note-text").value = item ? (item.notes || "") : "";
    document.getElementById("note-modal").classList.add("show");
}

function closeNoteModal() {
    document.getElementById("note-modal").classList.remove("show");
}

async function submitNote() {
    const id = document.getElementById("note-entity-id").value;
    const endpoint = document.getElementById("note-entity-type").value;
    const noteText = document.getElementById("note-text").value;

    const res = await fetchWithAuth(`${API_BASE}/${endpoint}/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: noteText }),
    });
    if (res) {
        closeNoteModal();
        const mod = Object.keys(MODULE_CFG).find(k => MODULE_CFG[k].endpoint === endpoint);
        if (mod) loadModuleView(mod);
    }
}

// --- Record & Order Detail Modal ---
function stageOptionsForModule(moduleType, currentStageId) {
    const funnels = globalFunnels.filter(f => f.module_type === moduleType);
    let html = `<option value="">-- Unassigned --</option>`;
    funnels.forEach(f => {
        const stages = [...(f.stages || [])].sort((a, b) => a.order_index - b.order_index);
        html += `<optgroup label="${esc(f.name)}">`;
        stages.forEach(s => {
            html += `<option value="${s.id}" ${s.id === currentStageId ? "selected" : ""}>${esc(s.name)}</option>`;
        });
        html += `</optgroup>`;
    });
    return html;
}

function openDetailModal(moduleType, id) {
    const endpoint = moduleType === "finance" ? "invoices" : MODULE_CFG[moduleType].endpoint;
    const item = (recordCache[endpoint] || []).find(x => x.id === id);
    if (!item) return;

    activeDetailContext = { moduleType, endpoint, id };
    const titleEl = document.getElementById("detail-modal-title");
    const body = document.getElementById("detail-modal-body");

    if (moduleType === "crm") {
        titleEl.innerText = `Deal #${item.id}: ${item.title}`;
        body.innerHTML = `
            <div class="detail-banner">
                <div>
                    <div style="font-size:0.78rem; color:#475569;">Account</div>
                    <b>${esc(item.account_name || "#" + item.account_id)}</b>
                    <div style="font-size:0.78rem; color:#64748b;">${esc(item.account_industry || "N/A")} • ${item.account_employees || 0} employees</div>
                </div>
                <div>${scoreBadge(item.win_probability, "Win Prob", false, "%")}</div>
            </div>
            <div class="detail-meta-grid">
                <div class="form-group"><label>Title</label><input type="text" id="det-title" value="${esc(item.title)}"></div>
                <div class="form-group"><label>Stage</label><select id="det-stage">${stageOptionsForModule("crm", item.stage_id)}</select></div>
                <div class="form-group"><label>Value ($)</label><input type="number" id="det-value" value="${item.value}"></div>
                <div class="form-group"><label>Response Time (min)</label><input type="number" id="det-resp" value="${item.response_time_minutes}"></div>
            </div>
            <div class="form-group"><label>Notes (affects sentiment & win probability)</label><textarea id="det-notes" rows="4">${esc(item.notes || "")}</textarea></div>
        `;
    } else if (moduleType === "marketing") {
        titleEl.innerText = `Lead #${item.id}: ${item.email}`;
        body.innerHTML = `
            <div class="detail-banner">
                <div>
                    <div style="font-size:0.78rem; color:#475569;">Account</div>
                    <b>${esc(item.account_name || "#" + item.account_id)}</b>
                    <div style="font-size:0.78rem; color:#64748b;">${esc(item.account_industry || "N/A")} • ${item.account_employees || 0} employees</div>
                </div>
                <div>${scoreBadge(item.lead_score, "Lead Score")}</div>
            </div>
            <div class="detail-meta-grid">
                <div class="form-group"><label>Email</label><input type="email" id="det-email" value="${esc(item.email)}"></div>
                <div class="form-group"><label>Stage</label><select id="det-stage">${stageOptionsForModule("marketing", item.stage_id)}</select></div>
                <div class="form-group"><label>UTM Source</label><input type="text" id="det-source" value="${esc(item.utm_source)}"></div>
                <div class="form-group"><label>UTM Campaign</label><input type="text" id="det-campaign" value="${esc(item.utm_campaign)}"></div>
            </div>
            <div class="form-group"><label>Notes (affects sentiment & lead score)</label><textarea id="det-notes" rows="4">${esc(item.notes || "")}</textarea></div>
        `;
    } else if (moduleType === "tickets") {
        titleEl.innerText = `Ticket #${item.id}`;
        body.innerHTML = `
            <div class="detail-banner">
                <div>
                    <div style="font-size:0.78rem; color:#475569;">Account</div>
                    <b>${esc(item.account_name || "#" + item.account_id)}</b>
                </div>
                <div>${scoreBadge(item.urgency_score, "Urgency", true)}</div>
            </div>
            <div class="form-group"><label>Subject</label><input type="text" id="det-subject" value="${esc(item.subject)}"></div>
            <div class="detail-meta-grid">
                <div class="form-group"><label>Priority</label>
                    <select id="det-priority">
                        ${["Low", "Medium", "High", "Urgent"].map(p => `<option ${p === item.priority ? "selected" : ""}>${p}</option>`).join("")}
                    </select>
                </div>
                <div class="form-group"><label>Status</label>
                    <select id="det-status">
                        ${["Open", "Closed"].map(s => `<option ${s === item.status ? "selected" : ""}>${s}</option>`).join("")}
                    </select>
                </div>
                <div class="form-group"><label>Funnel Stage</label><select id="det-stage">${stageOptionsForModule("tickets", item.stage_id)}</select></div>
                <div class="form-group"><label>Category</label>
                    <select id="det-category">
                        ${["Bug", "Feature", "Billing"].map(c => `<option ${c === item.category_tag ? "selected" : ""}>${c}</option>`).join("")}
                    </select>
                </div>
            </div>
            <div class="form-group"><label>Notes (negative sentiment boosts urgency score)</label><textarea id="det-notes" rows="4">${esc(item.notes || "")}</textarea></div>
        `;
    } else if (moduleType === "projects") {
        titleEl.innerText = `Project #${item.id}`;
        body.innerHTML = `
            <div class="detail-banner">
                <div>
                    <div style="font-size:0.78rem; color:#475569;">Account</div>
                    <b>${esc(item.account_name || "#" + item.account_id)}</b>
                </div>
                <div>${scoreBadge(item.health_score, "Health Score")}</div>
            </div>
            <div class="form-group"><label>Title</label><input type="text" id="det-title" value="${esc(item.title)}"></div>
            <div class="detail-meta-grid">
                <div class="form-group"><label>Status</label>
                    <select id="det-status">
                        ${["Not Started", "In Progress", "At Risk", "Completed"].map(s => `<option ${s === item.status ? "selected" : ""}>${s}</option>`).join("")}
                    </select>
                </div>
                <div class="form-group"><label>Funnel Stage</label><select id="det-stage">${stageOptionsForModule("projects", item.stage_id)}</select></div>
                <div class="form-group"><label>Budget ($)</label><input type="number" id="det-budget" value="${item.budget}"></div>
            </div>
            <div class="form-group"><label>Notes (sentiment impacts health score)</label><textarea id="det-notes" rows="4">${esc(item.notes || "")}</textarea></div>
        `;
    } else if (moduleType === "finance") {
        titleEl.innerText = `Order / Invoice ${item.invoice_number}`;
        body.innerHTML = `
            <div class="detail-banner">
                <div>
                    <div style="font-size:0.78rem; color:#475569;">Account</div>
                    <b>${esc(item.account_name || "#" + item.account_id)}</b>
                    <div style="font-size:0.78rem; color:#64748b;">Linked Deal: ${esc(item.deal_title || "None")}</div>
                </div>
                <div>${scoreBadge(item.order_score, "Order Score")}</div>
            </div>
            <div class="detail-meta-grid">
                <div class="form-group"><label>Amount ($)</label><input type="number" id="det-amount" value="${item.amount}"></div>
                <div class="form-group"><label>Status</label>
                    <select id="det-status">
                        ${["Paid", "Pending", "Overdue"].map(s => `<option ${s === item.status ? "selected" : ""}>${s}</option>`).join("")}
                    </select>
                </div>
                <div class="form-group"><label>Gross Margin (%)</label><input type="number" id="det-margin" value="${item.gross_margin_pct}" step="0.1"></div>
                <div class="form-group"><label>Due Date</label><input type="text" value="${item.due_date ? new Date(item.due_date).toLocaleDateString() : "-"}" disabled></div>
            </div>
            <p style="font-size:0.8rem; color:#475569; margin:0;">
                Order Score blends account health (45%), gross margin profitability (up to 35 pts), and payment timeliness/status.
            </p>
        `;
    }

    document.getElementById("detail-modal").classList.add("show");
}

function closeDetailModal() {
    document.getElementById("detail-modal").classList.remove("show");
    activeDetailContext = null;
}

async function saveDetailModal() {
    if (!activeDetailContext) return;
    const { moduleType, endpoint, id } = activeDetailContext;
    let payload = {};

    const parseStage = () => {
        const val = document.getElementById("det-stage").value;
        return val ? parseInt(val) : null;
    };

    if (moduleType === "crm") {
        payload = {
            title: document.getElementById("det-title").value,
            stage_id: parseStage(),
            value: parseFloat(document.getElementById("det-value").value || 0),
            response_time_minutes: parseFloat(document.getElementById("det-resp").value || 0),
            notes: document.getElementById("det-notes").value,
        };
    } else if (moduleType === "marketing") {
        payload = {
            email: document.getElementById("det-email").value,
            stage_id: parseStage(),
            utm_source: document.getElementById("det-source").value,
            utm_campaign: document.getElementById("det-campaign").value,
            notes: document.getElementById("det-notes").value,
        };
    } else if (moduleType === "tickets") {
        payload = {
            subject: document.getElementById("det-subject").value,
            priority: document.getElementById("det-priority").value,
            status: document.getElementById("det-status").value,
            stage_id: parseStage(),
            category_tag: document.getElementById("det-category").value,
            notes: document.getElementById("det-notes").value,
        };
    } else if (moduleType === "projects") {
        payload = {
            title: document.getElementById("det-title").value,
            status: document.getElementById("det-status").value,
            stage_id: parseStage(),
            budget: parseFloat(document.getElementById("det-budget").value || 0),
            notes: document.getElementById("det-notes").value,
        };
    } else if (moduleType === "finance") {
        payload = {
            amount: parseFloat(document.getElementById("det-amount").value || 0),
            status: document.getElementById("det-status").value,
            gross_margin_pct: parseFloat(document.getElementById("det-margin").value || 0),
        };
    }

    const res = await fetchWithAuth(`${API_BASE}/${endpoint}/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (res) {
        closeDetailModal();
        const activeTab = document.querySelector(".workspace.active").id;
        if (activeTab === "dashboard") {
            loadAnalytics();
            if (currentDrilldown) {
                if (currentDrilldown.isAccount) openAccountDrilldown(currentDrilldown.metric);
                else fetchDrilldownData();
            }
        } else if (moduleType === "finance") {
            loadInvoices();
        } else {
            loadModuleView(moduleType);
        }
    }
}

// --- Creation Modal Logic ---
function openNewModal() {
    const activeTab = document.querySelector(".workspace.active").id;
    document.getElementById("modal-title").innerText = `Create New ${activeTab.toUpperCase()}`;
    const body = document.getElementById("modal-body");

    const accOpts = globalAccounts.map(a => `<option value="${a.id}">${esc(a.name)} (${esc(a.industry)})</option>`).join("");
    let formHtml = `<div class="form-group"><label>Account</label><select id="form-account-id">${accOpts}</select></div>`;

    if (activeTab === "crm") {
        const funnel = globalFunnels.find(f => f.id === selectedFunnel.crm) || globalFunnels.find(f => f.module_type === "crm");
        const stageOpts = funnel ? funnel.stages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") : "";
        formHtml += `
            <div class="form-group"><label>Title</label><input type="text" id="form-title" placeholder="e.g. Annual Platform License"></div>
            <div class="form-group"><label>Stage (${esc(funnel ? funnel.name : "None")})</label><select id="form-stage">${stageOpts}</select></div>
            <div class="form-group"><label>Value ($)</label><input type="number" id="form-value" value="15000"></div>
            <div class="form-group"><label>Response Time (min)</label><input type="number" id="form-resp" value="20"></div>
            <div class="form-group"><label>Notes</label><textarea id="form-notes" rows="2"></textarea></div>
        `;
    } else if (activeTab === "projects") {
        const funnel = globalFunnels.find(f => f.id === selectedFunnel.projects) || globalFunnels.find(f => f.module_type === "projects");
        const stageOpts = funnel ? funnel.stages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") : "";
        formHtml += `
            <div class="form-group"><label>Title</label><input type="text" id="form-title" placeholder="e.g. Implementation Kickoff"></div>
            <div class="form-group"><label>Status</label><select id="form-status"><option>Not Started</option><option>In Progress</option><option>At Risk</option><option>Completed</option></select></div>
            <div class="form-group"><label>Stage</label><select id="form-stage">${stageOpts}</select></div>
            <div class="form-group"><label>Budget ($)</label><input type="number" id="form-budget" value="25000"></div>
            <div class="form-group"><label>Notes</label><textarea id="form-notes" rows="2"></textarea></div>
        `;
    } else if (activeTab === "tickets") {
        const funnel = globalFunnels.find(f => f.id === selectedFunnel.tickets) || globalFunnels.find(f => f.module_type === "tickets");
        const stageOpts = funnel ? funnel.stages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") : "";
        formHtml += `
            <div class="form-group"><label>Subject</label><input type="text" id="form-subject" placeholder="Describe the issue"></div>
            <div class="form-group"><label>Priority</label><select id="form-priority"><option>Low</option><option selected>Medium</option><option>High</option><option>Urgent</option></select></div>
            <div class="form-group"><label>Stage</label><select id="form-stage">${stageOpts}</select></div>
            <div class="form-group"><label>Category</label><select id="form-category"><option>Bug</option><option>Feature</option><option>Billing</option></select></div>
            <div class="form-group"><label>Notes</label><textarea id="form-notes" rows="2"></textarea></div>
        `;
    } else if (activeTab === "marketing") {
        const funnel = globalFunnels.find(f => f.id === selectedFunnel.marketing) || globalFunnels.find(f => f.module_type === "marketing");
        const stageOpts = funnel ? funnel.stages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") : "";
        formHtml += `
            <div class="form-group"><label>Email</label><input type="email" id="form-email" placeholder="lead@company.com"></div>
            <div class="form-group"><label>Stage (${esc(funnel ? funnel.name : "None")})</label><select id="form-stage">${stageOpts}</select></div>
            <div class="form-group"><label>UTM Source</label><select id="form-source"><option>google</option><option>direct</option><option>linkedin</option><option>partner</option><option>facebook</option><option>email</option></select></div>
            <div class="form-group"><label>UTM Campaign</label><input type="text" id="form-campaign" value="q4_growth"></div>
            <div class="form-group"><label>Notes</label><textarea id="form-notes" rows="2"></textarea></div>
        `;
    } else if (activeTab === "finance") {
        const dueDefault = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
        formHtml += `
            <div class="form-group"><label>Invoice / Order #</label><input type="text" id="form-inv-num" value="INV-${Math.floor(10000 + Math.random() * 90000)}"></div>
            <div class="form-group"><label>Amount ($)</label><input type="number" id="form-amount" value="12000"></div>
            <div class="form-group"><label>Status</label><select id="form-status"><option>Pending</option><option>Paid</option><option>Overdue</option></select></div>
            <div class="form-group"><label>Gross Margin (%)</label><input type="number" id="form-margin" value="55"></div>
            <div class="form-group"><label>Due Date</label><input type="date" id="form-due" value="${dueDefault}"></div>
        `;
    }

    body.innerHTML = formHtml;
    document.getElementById("new-modal").classList.add("show");
}

function closeModal() {
    document.getElementById("new-modal").classList.remove("show");
}

async function submitModal() {
    const activeTab = document.querySelector(".workspace.active").id;
    let endpoint = "";
    let payload = { account_id: parseInt(document.getElementById("form-account-id").value || 1) };

    if (activeTab === "crm") {
        endpoint = "/deals";
        payload.title = document.getElementById("form-title").value || "New Deal";
        payload.stage_id = parseInt(document.getElementById("form-stage").value) || null;
        payload.value = parseFloat(document.getElementById("form-value").value || 0);
        payload.response_time_minutes = parseFloat(document.getElementById("form-resp").value || 0);
        payload.notes = document.getElementById("form-notes").value || "";
    } else if (activeTab === "projects") {
        endpoint = "/projects";
        payload.title = document.getElementById("form-title").value || "New Project";
        payload.status = document.getElementById("form-status").value;
        payload.stage_id = parseInt(document.getElementById("form-stage").value) || null;
        payload.budget = parseFloat(document.getElementById("form-budget").value || 0);
        payload.notes = document.getElementById("form-notes").value || "";
    } else if (activeTab === "tickets") {
        endpoint = "/tickets";
        payload.subject = document.getElementById("form-subject").value || "Support Request";
        payload.priority = document.getElementById("form-priority").value;
        payload.stage_id = parseInt(document.getElementById("form-stage").value) || null;
        payload.category_tag = document.getElementById("form-category").value;
        payload.status = "Open";
        payload.first_response_hours = 0;
        payload.notes = document.getElementById("form-notes").value || "";
    } else if (activeTab === "marketing") {
        endpoint = "/leads";
        payload.email = document.getElementById("form-email").value || "newlead@example.com";
        payload.stage_id = parseInt(document.getElementById("form-stage").value) || null;
        payload.utm_source = document.getElementById("form-source").value;
        payload.utm_medium = "website";
        payload.utm_campaign = document.getElementById("form-campaign").value;
        payload.notes = document.getElementById("form-notes").value || "";
    } else if (activeTab === "finance") {
        endpoint = "/invoices";
        payload.invoice_number = document.getElementById("form-inv-num").value;
        payload.amount = parseFloat(document.getElementById("form-amount").value || 0);
        payload.status = document.getElementById("form-status").value;
        payload.gross_margin_pct = parseFloat(document.getElementById("form-margin").value || 0);
        payload.due_date = new Date(document.getElementById("form-due").value).toISOString();
    }

    const res = await fetchWithAuth(API_BASE + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (res) {
        closeModal();
        if (activeTab === "finance") loadInvoices();
        else loadModuleView(activeTab);
    }
}

// --- Funnel Builder (Settings) ---
let stageBuilderRows = [];

function resetFunnelForm() {
    document.getElementById("edit-funnel-id").value = "";
    document.getElementById("funnel-form-title").innerText = "Create New Funnel";
    document.getElementById("btn-save-funnel").innerText = "Create Funnel";
    document.getElementById("btn-cancel-funnel").style.display = "none";
    document.getElementById("new-funnel-name").value = "";
    document.getElementById("new-funnel-module").value = "crm";
    stageBuilderRows = [
        { id: null, name: "New" },
        { id: null, name: "Qualified" },
        { id: null, name: "Proposal" },
        { id: null, name: "Closed Won" },
    ];
    renderStageBuilderRows();
}

function renderStageBuilderRows() {
    const container = document.getElementById("stage-builder-list");
    container.innerHTML = "";
    stageBuilderRows.forEach((row, idx) => {
        const div = document.createElement("div");
        div.className = "stage-builder-row";
        div.innerHTML = `
            <span style="width:18px; color:#64748b; font-size:0.8rem;">${idx + 1}.</span>
            <input type="text" value="${esc(row.name)}" oninput="stageBuilderRows[${idx}].name = this.value" placeholder="Stage name">
            <button type="button" class="icon-btn" onclick="moveStageRow(${idx}, -1)" title="Move Up">&uarr;</button>
            <button type="button" class="icon-btn" onclick="moveStageRow(${idx}, 1)" title="Move Down">&darr;</button>
            <button type="button" class="icon-btn danger" onclick="removeStageRow(${idx})" title="Remove">&times;</button>
        `;
        container.appendChild(div);
    });
}

function addStageBuilderRow() {
    stageBuilderRows.push({ id: null, name: "" });
    renderStageBuilderRows();
}

function moveStageRow(idx, dir) {
    const target = idx + dir;
    if (target < 0 || target >= stageBuilderRows.length) return;
    const tmp = stageBuilderRows[idx];
    stageBuilderRows[idx] = stageBuilderRows[target];
    stageBuilderRows[target] = tmp;
    renderStageBuilderRows();
}

function removeStageRow(idx) {
    if (stageBuilderRows.length <= 1) return;
    stageBuilderRows.splice(idx, 1);
    renderStageBuilderRows();
}

function editFunnel(funnelId) {
    const funnel = globalFunnels.find(f => f.id === funnelId);
    if (!funnel) return;
    document.getElementById("edit-funnel-id").value = funnel.id;
    document.getElementById("funnel-form-title").innerText = `Edit Funnel: ${funnel.name}`;
    document.getElementById("btn-save-funnel").innerText = "Save Funnel";
    document.getElementById("btn-cancel-funnel").style.display = "inline-block";
    document.getElementById("new-funnel-name").value = funnel.name;
    document.getElementById("new-funnel-module").value = funnel.module_type;
    stageBuilderRows = [...(funnel.stages || [])]
        .sort((a, b) => a.order_index - b.order_index)
        .map(s => ({ id: s.id, name: s.name }));
    renderStageBuilderRows();
}

async function saveFunnel() {
    const editId = document.getElementById("edit-funnel-id").value;
    const name = document.getElementById("new-funnel-name").value.trim();
    const module_type = document.getElementById("new-funnel-module").value;
    const stages = stageBuilderRows
        .map((r, i) => ({ id: r.id, name: r.name.trim(), order_index: i + 1 }))
        .filter(r => r.name.length > 0);

    if (!name || !stages.length) {
        alert("Please provide a funnel name and at least one stage.");
        return;
    }

    const url = editId ? `${API_BASE}/funnels/${editId}` : `${API_BASE}/funnels`;
    const method = editId ? "PUT" : "POST";
    const body = editId
        ? { name, module_type, stages }
        : { name, module_type, stages: stages.map(s => ({ name: s.name, order_index: s.order_index })) };

    const res = await fetchWithAuth(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (res) {
        await loadFunnels();
        renderExistingFunnels();
        resetFunnelForm();
    }
}

async function deleteFunnel(funnelId) {
    if (!confirm("Delete this funnel? Records in it will become unassigned.")) return;
    const res = await fetchWithAuth(`${API_BASE}/funnels/${funnelId}`, { method: "DELETE" });
    if (res) {
        await loadFunnels();
        renderExistingFunnels();
    }
}

function openFunnelInModule(moduleType, funnelId) {
    selectedFunnel[moduleType] = funnelId;
    populateAllFunnelSelectors();
    moduleView[moduleType] = "kanban";
    switchTab(moduleType);
}

function renderExistingFunnels() {
    const container = document.getElementById("existing-funnels-list");
    if (!globalFunnels.length) {
        container.innerHTML = `<p style="color:#64748b;">No funnels yet. Create your first funnel on the left.</p>`;
        return;
    }

    container.innerHTML = globalFunnels.map(f => {
        const stages = [...(f.stages || [])].sort((a, b) => a.order_index - b.order_index);
        const chips = stages.map(s => `<span class="funnel-stage-chip">${s.order_index}. ${esc(s.name)}</span>`).join(" &rarr; ");
        return `
            <div class="funnel-card">
                <div class="funnel-card-header">
                    <div>
                        <span class="funnel-card-title">${esc(f.name)}</span>
                        <span class="funnel-module-badge">${esc(f.module_type)}</span>
                    </div>
                </div>
                <div class="funnel-stages-flow">${chips}</div>
                <div class="funnel-card-actions">
                    <button class="btn-primary btn-sm" onclick="openFunnelInModule('${esc(f.module_type)}', ${f.id})">Open Board</button>
                    <button class="btn-secondary btn-sm" onclick="editFunnel(${f.id})">Edit</button>
                    <button class="btn-danger btn-sm" onclick="deleteFunnel(${f.id})">Delete</button>
                </div>
            </div>
        `;
    }).join("");
}

window.onload = () => {
    init();
};
