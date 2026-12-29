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

// --- Dashboard & Analytics ---
async function loadAnalytics() {
    await Promise.all([loadAccountHealth(), loadScoreboard(), loadCorrelations()]);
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
    document.getElementById("summary-lead-count").innerText = `${summary.counts.leads} leads`;

    document.getElementById("summary-win-prob").innerText = `${summary.scores.avg_win_probability}%`;
    document.getElementById("summary-deal-count").innerText = `${summary.counts.deals} deals ($${Math.round(summary.totals.pipeline_value).toLocaleString()})`;

    document.getElementById("summary-urgency").innerText = summary.scores.avg_ticket_urgency;
    document.getElementById("summary-ticket-count").innerText = `${summary.counts.tickets} tickets`;

    document.getElementById("summary-project-health").innerText = summary.scores.avg_project_health;
    document.getElementById("summary-project-count").innerText = `${summary.counts.projects} projects`;

    document.getElementById("summary-order-score").innerText = summary.scores.avg_order_score;
    document.getElementById("summary-order-count").innerText = `${summary.counts.orders} orders ($${Math.round(summary.totals.orders_value).toLocaleString()})`;
}

async function loadCorrelations() {
    const list = document.getElementById("insights-list");
    list.innerHTML = "<li>Loading insights...</li>";
    const data = await fetchWithAuth(`${API_BASE}/analytics/correlations`);
    if (data && data.insights) {
        list.innerHTML = "";
        data.insights.forEach(insight => {
            const li = document.createElement("li");
            li.innerHTML = `<span class="material-icons-outlined" style="vertical-align: middle; font-size: 18px; color: var(--md-sys-color-primary); margin-right: 6px;">auto_awesome</span> ${esc(insight)}`;
            list.appendChild(li);
        });
    } else {
        list.innerHTML = "<li>Failed to load insights or permission denied for this role.</li>";
    }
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
        if (moduleType === "finance") loadInvoices();
        else loadModuleView(moduleType);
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
