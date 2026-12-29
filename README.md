# SMB Operating System (SMB OS)

A local-first **SMB Operating System** with configurable multi-funnels, **Kanban & Grid** views, predictive statistical correlations, RBAC role simulation, and **ubiquitous record scoring** across Marketing, CRM, Projects, Customer Care Tickets, and Finance Orders.

---

## Features

- **Configurable Multi-Funnels (`Funnel Builder`)**
  - Create, rename, edit, delete, and reorder stages for **CRM**, **Marketing**, **Tickets**, and **Projects**.
  - Switch between multiple active funnels directly inside each workspace.
- **Kanban & Grid Views**
  - Toggle seamlessly between **Kanban** boards (stage pills, inline note previews, one-click **Progress →** button) and high-density **Grid** tables.
  - Click any card or row to open a **Record / Order Detail Modal** to edit fields, change stage/status, update notes, and re-score live.
- **Ubiquitous Scoring Across Every Record**
  - Scores appear on **Kanban cards**, **Grid rows**, and **every Order / Record detail view**.
- **Executive Analytics Dashboard**
  - Account selector showing live **Health Score**, **Churn Risk**, **Demographic Conversion Likelihood**, and **Realized / Projected LTV**.
  - **Platform-Wide Scoreboard** aggregating average scores, record counts, pipeline value, and order value.
  - **Predictive Insights Feed** computing live Pearson / point-biserial correlations (`scipy.stats`) directly from SQLite data.
- **Role-Based Access Control (RBAC)**
  - Test permissions live from the top-right role selector (`Admin`, `Sales`, `Finance`).
- **One-Click Desktop Launcher (`run.py` / `run.exe`)**
  - Starts both the FastAPI backend (`127.0.0.1:8000`) and static frontend (`127.0.0.1:3000`), polls until both servers respond, and opens the app in your browser automatically.

---

## Scoring Methodology

| Entity | Score Field | Factors Used | Badge Coloring |
| --- | --- | --- | --- |
| **Account** | `conversion_score` / `health_score` | Industry, employee count, open/urgent tickets, overdue orders, payment delay, project note sentiment | Green ≥ 80, Yellow 50–79, Red < 50 |
| **Marketing Lead** | `lead_score` | Account demographic conversion score, UTM source intent, note sentiment (VADER) | Green ≥ 75, Amber 50–74, Red < 50 |
| **CRM Deal** | `win_probability` (%) | Account health, conversion score, sales response time, deal size, stage, note sentiment | Green ≥ 75%, Amber 50–74%, Red < 50% |
| **Support Ticket** | `urgency_score` | Priority (`Low` / `Medium` / `High` / `Urgent`), VADER sentiment of subject + notes | **Inverse**: Red ≥ 75 (critical), Amber 50–74, Green < 50 |
| **Project** | `health_score` | Account health, project status, budget size, project note sentiment | Green ≥ 75, Amber 50–74, Red < 50 |
| **Order / Invoice** | `order_score` | Account health (45%), gross margin %, payment status (`Paid` / `Pending` / `Overdue`), payment timeliness | Green ≥ 75, Amber 50–74, Red < 50 |

---

## Quick Start

### Option 1: One-Click Launcher (`run.exe`)
If you have built or downloaded `run.exe` in the project root, double-click it to launch both servers and open `http://127.0.0.1:3000`.

### Option 2: Run from Source (Windows PowerShell)

```powershell
# 1. Create and activate a virtual environment
python -m venv venv
.\venv\Scripts\activate

# 2. Install backend dependencies
pip install -r backend\requirements.txt

# 3. Seed demo data (6 funnels, 100 accounts, leads, deals, projects, tickets, orders)
python backend\scripts\seed_db.py

# 4. Launch backend + frontend and open the browser
python run.py
```

- **App URL:** `http://127.0.0.1:3000`
- **API Docs (Swagger UI):** `http://127.0.0.1:8000/docs`

### Building `run.exe` (Optional)

```powershell
pip install pyinstaller
pyinstaller --onefile run.py
```

---

## Demo Data

Running `backend/scripts/seed_db.py` creates `smbos.db` in the project root with computed analytics scores and statistically meaningful correlations:

- **6 Funnels**: *Main Sales Funnel*, *Enterprise Sales Funnel*, *Main Marketing Funnel*, *Partner Marketing Funnel*, *Support Escalation Funnel*, *Delivery Funnel*
- **100 Accounts**, **~200 Leads**, **~200 Deals**, **~150 Projects**, **~130 Tickets**, and **~55 Orders** (mix of Paid, Pending, and Overdue)

---

## API Overview

| Endpoint | Methods | Permission | Description |
| --- | --- | --- | --- |
| `/api/funnels` | `GET`, `POST`, `PUT /{id}`, `DELETE /{id}` | `crm.read` / `admin.write` | List and manage funnels & ordered stages |
| `/api/accounts` | `GET`, `GET /{id}/health` | `crm.read` | Accounts with demographic conversion & health metrics |
| `/api/leads` | `GET`, `POST`, `PUT /{id}` | `marketing.read` | Marketing leads (supports `?funnel_id=`) with auto Lead Score |
| `/api/deals` | `GET`, `POST`, `PUT /{id}` | `crm.read` | CRM deals (supports `?funnel_id=`) with auto Win Probability |
| `/api/projects` | `GET`, `POST`, `PUT /{id}` | `projects.read` | Projects (supports `?funnel_id=`) with auto Health Score |
| `/api/tickets` | `GET`, `POST`, `PUT /{id}` | `support.read` | Support tickets (supports `?funnel_id=`) with auto Urgency Score |
| `/api/invoices` | `GET`, `POST`, `PUT /{id}` | `finance.read` | Orders / invoices with auto Order Score |
| `/api/analytics/summary` | `GET` | `crm.read` | Platform-wide counts, average scores, and totals |
| `/api/analytics/correlations` | `GET` | `admin.read` | Statistical correlation insights across modules |

### Demo RBAC Tokens (`Authorization` header)

| Role | Token | Permissions |
| --- | --- | --- |
| **Admin** | `admin-token` | All read permissions + `admin.write` |
| **Sales** | `sales-token` | `crm.read`, `marketing.read` |
| **Finance** | `finance-token` | `finance.read`, `projects.read` |

---

## Project Structure

```text
smb_os/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI routes & CRUD + auto re-scoring
│   │   ├── models.py            # SQLAlchemy models
│   │   ├── schemas.py           # Pydantic request/response schemas
│   │   ├── analytics_engine.py  # Correlations, health & record scoring
│   │   ├── auth.py              # RBAC token permissions
│   │   └── database.py          # SQLite connection (resolved to project root)
│   ├── scripts/
│   │   └── seed_db.py           # Demo data generator with real scores
│   └── requirements.txt
├── frontend/
│   ├── index.html               # Material-inspired SPA shell & modals
│   ├── style.css                # Layout, Kanban, grid, score badge styles
│   └── app.js                   # Funnel switcher, Kanban/Grid, Funnel Builder
├── run.py                       # One-click backend + frontend launcher
├── start.bat                    # Windows batch launcher alternative
└── docker-compose.yml           # Optional container configuration
```

---

## Tech Stack

- **Backend:** Python, FastAPI, Uvicorn, SQLAlchemy, Pydantic, SQLite
- **Analytics:** pandas, SciPy, VADER Sentiment
- **Frontend:** Vanilla HTML, CSS, JavaScript (Material Design 3 styling)
- **Packaging:** PyInstaller (`run.exe`)

---

## License & Commercial Inquiries

**Copyright © 2026 Eric Okunevich. All Rights Reserved.**

This repository is **proprietary and source-available for viewing and review only** (not open source). You may browse and evaluate the code on GitHub, provided you give clear attribution to **Eric Okunevich**, but you may **not** copy, run in production, modify, redistribute, or use any part of this software commercially without a separate **paid written license**.

See [LICENSE](LICENSE) and [NOTICE](NOTICE) for full terms.

To purchase a license or discuss commercial use, partnerships, or custom development, contact:

- **Eric Okunevich** — [eokunevich@gmail.com](mailto:eokunevich@gmail.com)

