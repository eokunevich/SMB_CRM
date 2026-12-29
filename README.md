# SMB Operating System (SMB OS)

A local-first SMB Operating System featuring configurable multi-funnels, Kanban & Grid views, predictive analytics correlations, RBAC role simulation, and ubiquitous record scoring across Marketing, CRM, Projects, Tickets, and Finance Orders.

## Features

- **Configurable Multi-Funnels (`Funnel Builder`)**: Create, edit, reorder, and delete funnels for **CRM**, **Marketing**, **Tickets**, and **Projects**. Switch between multiple active funnels directly inside each workspace.
- **Kanban & Grid Views**: Toggle between Kanban boards (with stage badges, inline note previews, and one-click stage progression) and high-density data grids.
- **Ubiquitous Scoring**:
  - **Marketing Leads**: Demographic + channel + sentiment `Lead Score`
  - **CRM Deals**: Account health + conversion + response time + note sentiment `Win Probability (%)`
  - **Support Tickets**: Priority + VADER sentiment `Urgency Score`
  - **Projects**: Account health + status + note sentiment `Health Score`
  - **Finance Orders / Invoices**: Account health + gross margin + payment timeliness `Order Score`
- **Executive Analytics Dashboard**: Account selector with health, churn risk, conversion likelihood, LTV, platform-wide scoreboard averages, and statistical correlations (Response Time vs. Win Rate, Tickets vs. Payment Delay, Project Sentiment vs. Margin, Account Size vs. Order Value).
- **One-Click Launcher (`run.py` / `run.exe`)**: Starts both the FastAPI backend (`127.0.0.1:8000`) and static frontend (`127.0.0.1:3000`), waits for readiness, and opens the browser automatically.

## Setup

```powershell
# 1. Create and activate a virtual environment
python -m venv venv
.\venv\Scripts\activate

# 2. Install backend dependencies
pip install -r backend\requirements.txt

# 3. Seed demo data (6 funnels, 100 accounts, leads, deals, projects, tickets, orders)
python backend\scripts\seed_db.py

# 4. Run the app
python run.py
```

Open `http://127.0.0.1:3000` (API docs at `http://127.0.0.1:8000/docs`).

## Building the Executable

```powershell
pip install pyinstaller
pyinstaller --onefile run.py
```
