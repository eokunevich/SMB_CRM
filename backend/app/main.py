from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func
from typing import List, Optional
from datetime import datetime

from .database import engine, Base, get_db
from . import models, schemas, auth, analytics_engine

# Create database tables
Base.metadata.create_all(bind=engine)

app = FastAPI(title="SMB OS API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def _stage_map(db: Session):
    stages = db.query(models.FunnelStage).all()
    return {s.id: s for s in stages}

def _enrich_deal(d: models.Deal, stages_by_id: dict) -> dict:
    st = stages_by_id.get(d.stage_id)
    return {
        "id": d.id,
        "account_id": d.account_id,
        "account_name": d.account.name if d.account else None,
        "account_industry": d.account.industry if d.account else None,
        "account_employees": d.account.employee_count if d.account else None,
        "stage_id": d.stage_id,
        "stage_name": st.name if st else None,
        "funnel_id": st.funnel_id if st else None,
        "title": d.title,
        "value": d.value,
        "response_time_minutes": d.response_time_minutes,
        "notes": d.notes or "",
        "win_probability": d.win_probability,
        "created_at": d.created_at,
        "closed_at": d.closed_at,
    }

def _enrich_lead(l: models.MarketingLead, stages_by_id: dict) -> dict:
    st = stages_by_id.get(l.stage_id)
    return {
        "id": l.id,
        "account_id": l.account_id,
        "account_name": l.account.name if l.account else None,
        "account_industry": l.account.industry if l.account else None,
        "account_employees": l.account.employee_count if l.account else None,
        "stage_id": l.stage_id,
        "stage_name": st.name if st else None,
        "funnel_id": st.funnel_id if st else None,
        "email": l.email,
        "utm_source": l.utm_source,
        "utm_medium": l.utm_medium,
        "utm_campaign": l.utm_campaign,
        "notes": l.notes or "",
        "lead_score": l.lead_score,
        "created_at": l.created_at,
    }

def _enrich_ticket(t: models.Ticket, stages_by_id: dict) -> dict:
    st = stages_by_id.get(t.stage_id)
    return {
        "id": t.id,
        "account_id": t.account_id,
        "account_name": t.account.name if t.account else None,
        "stage_id": t.stage_id,
        "stage_name": st.name if st else None,
        "funnel_id": st.funnel_id if st else None,
        "subject": t.subject,
        "priority": t.priority,
        "status": t.status,
        "category_tag": t.category_tag,
        "first_response_hours": t.first_response_hours,
        "notes": t.notes or "",
        "urgency_score": t.urgency_score,
        "created_at": t.created_at,
    }

def _enrich_project(p: models.Project, stages_by_id: dict) -> dict:
    st = stages_by_id.get(p.stage_id)
    return {
        "id": p.id,
        "account_id": p.account_id,
        "account_name": p.account.name if p.account else None,
        "stage_id": p.stage_id,
        "stage_name": st.name if st else None,
        "funnel_id": st.funnel_id if st else None,
        "title": p.title,
        "status": p.status,
        "budget": p.budget,
        "notes": p.notes or "",
        "health_score": p.health_score,
    }

def _enrich_invoice(i: models.Invoice) -> dict:
    return {
        "id": i.id,
        "account_id": i.account_id,
        "account_name": i.account.name if i.account else None,
        "deal_id": i.deal_id,
        "deal_title": i.deal.title if i.deal else None,
        "invoice_number": i.invoice_number,
        "amount": i.amount,
        "status": i.status,
        "due_date": i.due_date,
        "paid_date": i.paid_date,
        "gross_margin_pct": i.gross_margin_pct,
        "order_score": i.order_score,
    }

@app.get("/")
def read_root():
    return {"message": "Welcome to SMB OS API"}

# --- Funnels ---
@app.get("/api/funnels", response_model=List[schemas.Funnel], dependencies=[Depends(auth.has_permission("crm.read"))])
def get_funnels(module_type: Optional[str] = None, db: Session = Depends(get_db)):
    q = db.query(models.Funnel).options(joinedload(models.Funnel.stages))
    if module_type:
        q = q.filter(models.Funnel.module_type == module_type)
    funnels = q.all()
    for f in funnels:
        f.stages.sort(key=lambda s: s.order_index)
    return funnels

@app.post("/api/funnels", response_model=schemas.Funnel, dependencies=[Depends(auth.has_permission("admin.write"))])
def create_funnel(funnel: schemas.FunnelCreate, db: Session = Depends(get_db)):
    db_funnel = models.Funnel(module_type=funnel.module_type, name=funnel.name)
    db.add(db_funnel)
    db.commit()
    db.refresh(db_funnel)
    for idx, stage in enumerate(funnel.stages, start=1):
        db_stage = models.FunnelStage(
            funnel_id=db_funnel.id,
            name=stage.name,
            order_index=stage.order_index or idx
        )
        db.add(db_stage)
    db.commit()
    db.refresh(db_funnel)
    db_funnel.stages.sort(key=lambda s: s.order_index)
    return db_funnel

@app.put("/api/funnels/{funnel_id}", response_model=schemas.Funnel, dependencies=[Depends(auth.has_permission("admin.write"))])
def update_funnel(funnel_id: int, funnel_update: schemas.FunnelUpdate, db: Session = Depends(get_db)):
    db_funnel = db.query(models.Funnel).filter(models.Funnel.id == funnel_id).first()
    if not db_funnel:
        raise HTTPException(status_code=404, detail="Funnel not found")

    if funnel_update.name is not None:
        db_funnel.name = funnel_update.name
    if funnel_update.module_type is not None:
        db_funnel.module_type = funnel_update.module_type

    if funnel_update.stages is not None:
        existing_stages = {s.id: s for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()}
        kept_ids = set()
        for idx, st in enumerate(funnel_update.stages, start=1):
            if st.id and st.id in existing_stages:
                existing_stages[st.id].name = st.name
                existing_stages[st.id].order_index = idx
                kept_ids.add(st.id)
            else:
                new_st = models.FunnelStage(funnel_id=funnel_id, name=st.name, order_index=idx)
                db.add(new_st)
        for sid, s in existing_stages.items():
            if sid not in kept_ids:
                db.delete(s)

    db.commit()
    db.refresh(db_funnel)
    db_funnel.stages.sort(key=lambda s: s.order_index)
    return db_funnel

@app.delete("/api/funnels/{funnel_id}", dependencies=[Depends(auth.has_permission("admin.write"))])
def delete_funnel(funnel_id: int, db: Session = Depends(get_db)):
    funnel = db.query(models.Funnel).filter(models.Funnel.id == funnel_id).first()
    if not funnel:
        raise HTTPException(status_code=404, detail="Funnel not found")
    stage_ids = [s.id for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()]
    if stage_ids:
        db.query(models.Deal).filter(models.Deal.stage_id.in_(stage_ids)).update({"stage_id": None}, synchronize_session=False)
        db.query(models.MarketingLead).filter(models.MarketingLead.stage_id.in_(stage_ids)).update({"stage_id": None}, synchronize_session=False)
        db.query(models.Ticket).filter(models.Ticket.stage_id.in_(stage_ids)).update({"stage_id": None}, synchronize_session=False)
        db.query(models.Project).filter(models.Project.stage_id.in_(stage_ids)).update({"stage_id": None}, synchronize_session=False)
        db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).delete(synchronize_session=False)
    db.delete(funnel)
    db.commit()
    return {"message": "Deleted"}

# --- Accounts ---
@app.get("/api/accounts", response_model=List[schemas.Account], dependencies=[Depends(auth.has_permission("crm.read"))])
def get_accounts(skip: int = 0, limit: int = 200, db: Session = Depends(get_db)):
    accounts = db.query(models.Account).offset(skip).limit(limit).all()
    results = []
    for a in accounts:
        conv = analytics_engine.calculate_conversion_from_demographics(a.industry, a.employee_count)
        results.append({
            "id": a.id,
            "name": a.name,
            "domain": a.domain,
            "industry": a.industry,
            "employee_count": a.employee_count,
            "created_at": a.created_at,
            "conversion_score": conv,
            "health_score": None,
        })
    return results

@app.get("/api/accounts/{account_id}/health", dependencies=[Depends(auth.has_permission("crm.read"))])
def get_account_health(account_id: int):
    return analytics_engine.calculate_account_health(account_id)

# --- Deals ---
@app.get("/api/deals", response_model=List[schemas.Deal], dependencies=[Depends(auth.has_permission("crm.read"))])
def get_deals(skip: int = 0, limit: int = 1000, funnel_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(models.Deal).options(joinedload(models.Deal.account))
    if funnel_id is not None:
        stage_ids = [s.id for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()]
        q = q.filter(models.Deal.stage_id.in_(stage_ids))
    deals = q.offset(skip).limit(limit).all()
    stages_by_id = _stage_map(db)
    return [_enrich_deal(d, stages_by_id) for d in deals]

@app.post("/api/deals", response_model=schemas.Deal, dependencies=[Depends(auth.has_permission("crm.read"))])
def create_deal(deal: schemas.DealCreate, db: Session = Depends(get_db)):
    db_deal = models.Deal(**deal.model_dump())
    db.add(db_deal)
    db.commit()
    db.refresh(db_deal)
    stages_by_id = _stage_map(db)
    st_name = stages_by_id[db_deal.stage_id].name if db_deal.stage_id in stages_by_id else ""
    db_deal.win_probability = analytics_engine.calculate_deal_probability(
        db_deal.account_id, db_deal.response_time_minutes, db_deal.value, db_deal.notes or "", st_name
    )
    if st_name in ("Closed Won", "Closed Lost"):
        db_deal.closed_at = datetime.utcnow()
    db.commit()
    db_deal = db.query(models.Deal).options(joinedload(models.Deal.account)).filter(models.Deal.id == db_deal.id).first()
    return _enrich_deal(db_deal, stages_by_id)

@app.put("/api/deals/{deal_id}", response_model=schemas.Deal, dependencies=[Depends(auth.has_permission("crm.read"))])
def update_deal(deal_id: int, deal_update: schemas.DealUpdate, db: Session = Depends(get_db)):
    db_deal = db.query(models.Deal).filter(models.Deal.id == deal_id).first()
    if not db_deal:
        raise HTTPException(status_code=404, detail="Deal not found")
    for key, value in deal_update.model_dump(exclude_unset=True).items():
        setattr(db_deal, key, value)
    stages_by_id = _stage_map(db)
    st_name = stages_by_id[db_deal.stage_id].name if db_deal.stage_id in stages_by_id else ""
    db_deal.win_probability = analytics_engine.calculate_deal_probability(
        db_deal.account_id, db_deal.response_time_minutes, db_deal.value, db_deal.notes or "", st_name
    )
    if st_name in ("Closed Won", "Closed Lost") and not db_deal.closed_at:
        db_deal.closed_at = datetime.utcnow()
    db.commit()
    db_deal = db.query(models.Deal).options(joinedload(models.Deal.account)).filter(models.Deal.id == deal_id).first()
    return _enrich_deal(db_deal, stages_by_id)

# --- Tickets ---
@app.get("/api/tickets", response_model=List[schemas.Ticket], dependencies=[Depends(auth.has_permission("support.read"))])
def get_tickets(skip: int = 0, limit: int = 1000, funnel_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(models.Ticket).options(joinedload(models.Ticket.account))
    if funnel_id is not None:
        stage_ids = [s.id for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()]
        q = q.filter(models.Ticket.stage_id.in_(stage_ids))
    tickets = q.offset(skip).limit(limit).all()
    stages_by_id = _stage_map(db)
    return [_enrich_ticket(t, stages_by_id) for t in tickets]

@app.post("/api/tickets", response_model=schemas.Ticket, dependencies=[Depends(auth.has_permission("support.read"))])
def create_ticket(ticket: schemas.TicketCreate, db: Session = Depends(get_db)):
    db_ticket = models.Ticket(**ticket.model_dump())
    db.add(db_ticket)
    db.commit()
    db.refresh(db_ticket)
    db_ticket.urgency_score = analytics_engine.calculate_ticket_urgency(
        db_ticket.priority, db_ticket.subject, db_ticket.notes or ""
    )
    db.commit()
    stages_by_id = _stage_map(db)
    db_ticket = db.query(models.Ticket).options(joinedload(models.Ticket.account)).filter(models.Ticket.id == db_ticket.id).first()
    return _enrich_ticket(db_ticket, stages_by_id)

@app.put("/api/tickets/{ticket_id}", response_model=schemas.Ticket, dependencies=[Depends(auth.has_permission("support.read"))])
def update_ticket(ticket_id: int, ticket_update: schemas.TicketUpdate, db: Session = Depends(get_db)):
    db_ticket = db.query(models.Ticket).filter(models.Ticket.id == ticket_id).first()
    if not db_ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    for key, value in ticket_update.model_dump(exclude_unset=True).items():
        setattr(db_ticket, key, value)
    db_ticket.urgency_score = analytics_engine.calculate_ticket_urgency(
        db_ticket.priority, db_ticket.subject, db_ticket.notes or ""
    )
    db.commit()
    stages_by_id = _stage_map(db)
    db_ticket = db.query(models.Ticket).options(joinedload(models.Ticket.account)).filter(models.Ticket.id == ticket_id).first()
    return _enrich_ticket(db_ticket, stages_by_id)

# --- Projects ---
@app.get("/api/projects", response_model=List[schemas.Project], dependencies=[Depends(auth.has_permission("projects.read"))])
def get_projects(skip: int = 0, limit: int = 1000, funnel_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(models.Project).options(joinedload(models.Project.account))
    if funnel_id is not None:
        stage_ids = [s.id for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()]
        q = q.filter(models.Project.stage_id.in_(stage_ids))
    projects = q.offset(skip).limit(limit).all()
    stages_by_id = _stage_map(db)
    return [_enrich_project(p, stages_by_id) for p in projects]

@app.post("/api/projects", response_model=schemas.Project, dependencies=[Depends(auth.has_permission("projects.read"))])
def create_project(project: schemas.ProjectCreate, db: Session = Depends(get_db)):
    db_project = models.Project(**project.model_dump())
    db.add(db_project)
    db.commit()
    db.refresh(db_project)
    db_project.health_score = analytics_engine.calculate_project_health(
        db_project.account_id, db_project.status, db_project.budget, db_project.notes or ""
    )
    db.commit()
    stages_by_id = _stage_map(db)
    db_project = db.query(models.Project).options(joinedload(models.Project.account)).filter(models.Project.id == db_project.id).first()
    return _enrich_project(db_project, stages_by_id)

@app.put("/api/projects/{project_id}", response_model=schemas.Project, dependencies=[Depends(auth.has_permission("projects.read"))])
def update_project(project_id: int, project_update: schemas.ProjectUpdate, db: Session = Depends(get_db)):
    db_project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")
    for key, value in project_update.model_dump(exclude_unset=True).items():
        setattr(db_project, key, value)
    avg_sent = db.query(func.avg(models.ProjectNote.sentiment_score)).filter(models.ProjectNote.project_id == project_id).scalar()
    db_project.health_score = analytics_engine.calculate_project_health(
        db_project.account_id, db_project.status, db_project.budget, db_project.notes or "", avg_sent
    )
    db.commit()
    stages_by_id = _stage_map(db)
    db_project = db.query(models.Project).options(joinedload(models.Project.account)).filter(models.Project.id == project_id).first()
    return _enrich_project(db_project, stages_by_id)

# --- Finance / Orders ---
@app.get("/api/invoices", response_model=List[schemas.Invoice], dependencies=[Depends(auth.has_permission("finance.read"))])
def get_invoices(skip: int = 0, limit: int = 1000, db: Session = Depends(get_db)):
    invoices = db.query(models.Invoice).options(joinedload(models.Invoice.account), joinedload(models.Invoice.deal)).offset(skip).limit(limit).all()
    return [_enrich_invoice(i) for i in invoices]

@app.post("/api/invoices", response_model=schemas.Invoice, dependencies=[Depends(auth.has_permission("finance.read"))])
def create_invoice(invoice: schemas.InvoiceCreate, db: Session = Depends(get_db)):
    db_inv = models.Invoice(**invoice.model_dump())
    db.add(db_inv)
    db.commit()
    db.refresh(db_inv)
    db_inv.order_score = analytics_engine.calculate_order_score(
        db_inv.account_id, db_inv.amount, db_inv.status, db_inv.gross_margin_pct, db_inv.due_date, db_inv.paid_date
    )
    db.commit()
    db_inv = db.query(models.Invoice).options(joinedload(models.Invoice.account), joinedload(models.Invoice.deal)).filter(models.Invoice.id == db_inv.id).first()
    return _enrich_invoice(db_inv)

@app.put("/api/invoices/{invoice_id}", response_model=schemas.Invoice, dependencies=[Depends(auth.has_permission("finance.read"))])
def update_invoice(invoice_id: int, inv_update: schemas.InvoiceUpdate, db: Session = Depends(get_db)):
    db_inv = db.query(models.Invoice).filter(models.Invoice.id == invoice_id).first()
    if not db_inv:
        raise HTTPException(status_code=404, detail="Invoice not found")
    for key, value in inv_update.model_dump(exclude_unset=True).items():
        setattr(db_inv, key, value)
    if db_inv.status == "Paid" and not db_inv.paid_date:
        db_inv.paid_date = datetime.utcnow()
    elif db_inv.status in ("Pending", "Overdue"):
        db_inv.paid_date = None
    db_inv.order_score = analytics_engine.calculate_order_score(
        db_inv.account_id, db_inv.amount, db_inv.status, db_inv.gross_margin_pct, db_inv.due_date, db_inv.paid_date
    )
    db.commit()
    db_inv = db.query(models.Invoice).options(joinedload(models.Invoice.account), joinedload(models.Invoice.deal)).filter(models.Invoice.id == invoice_id).first()
    return _enrich_invoice(db_inv)

# --- Marketing Leads ---
@app.get("/api/leads", response_model=List[schemas.MarketingLead], dependencies=[Depends(auth.has_permission("marketing.read"))])
def get_leads(skip: int = 0, limit: int = 1000, funnel_id: Optional[int] = None, db: Session = Depends(get_db)):
    q = db.query(models.MarketingLead).options(joinedload(models.MarketingLead.account))
    if funnel_id is not None:
        stage_ids = [s.id for s in db.query(models.FunnelStage).filter(models.FunnelStage.funnel_id == funnel_id).all()]
        q = q.filter(models.MarketingLead.stage_id.in_(stage_ids))
    leads = q.offset(skip).limit(limit).all()
    stages_by_id = _stage_map(db)
    return [_enrich_lead(l, stages_by_id) for l in leads]

@app.post("/api/leads", response_model=schemas.MarketingLead, dependencies=[Depends(auth.has_permission("marketing.read"))])
def create_lead(lead: schemas.MarketingLeadCreate, db: Session = Depends(get_db)):
    db_lead = models.MarketingLead(**lead.model_dump())
    db.add(db_lead)
    db.commit()
    db.refresh(db_lead)
    db_lead.lead_score = analytics_engine.calculate_lead_score(db_lead.account_id, db_lead.utm_source, db_lead.notes or "")
    db.commit()
    stages_by_id = _stage_map(db)
    db_lead = db.query(models.MarketingLead).options(joinedload(models.MarketingLead.account)).filter(models.MarketingLead.id == db_lead.id).first()
    return _enrich_lead(db_lead, stages_by_id)

@app.put("/api/leads/{lead_id}", response_model=schemas.MarketingLead, dependencies=[Depends(auth.has_permission("marketing.read"))])
def update_lead(lead_id: int, lead_update: schemas.MarketingLeadUpdate, db: Session = Depends(get_db)):
    db_lead = db.query(models.MarketingLead).filter(models.MarketingLead.id == lead_id).first()
    if not db_lead:
        raise HTTPException(status_code=404, detail="Lead not found")
    for key, value in lead_update.model_dump(exclude_unset=True).items():
        setattr(db_lead, key, value)
    db_lead.lead_score = analytics_engine.calculate_lead_score(db_lead.account_id, db_lead.utm_source, db_lead.notes or "")
    db.commit()
    stages_by_id = _stage_map(db)
    db_lead = db.query(models.MarketingLead).options(joinedload(models.MarketingLead.account)).filter(models.MarketingLead.id == lead_id).first()
    return _enrich_lead(db_lead, stages_by_id)

# --- Analytics ---
@app.get("/api/analytics/correlations", dependencies=[Depends(auth.has_permission("admin.read"))])
def get_correlations():
    insights = analytics_engine.calculate_correlations()
    structured = []
    for text in insights:
        lower = text.lower()
        if "response time vs win rate" in lower:
            metric = "deals"
        elif "tickets vs payment delay" in lower:
            metric = "tickets"
        elif "project sentiment vs margin" in lower:
            metric = "projects"
        elif "account size vs order value" in lower:
            metric = "orders"
        else:
            metric = "deals"
        structured.append({"text": text, "drilldown_metric": metric})
    return {"insights": insights, "items": structured}

@app.get("/api/analytics/trends", dependencies=[Depends(auth.has_permission("crm.read"))])
def get_trends(months: int = Query(default=6, ge=3, le=24)):
    return analytics_engine.calculate_trends(months=months)

@app.get("/api/analytics/exceptions", dependencies=[Depends(auth.has_permission("crm.read"))])
def get_exceptions():
    return analytics_engine.calculate_exceptions_summary()

@app.get("/api/analytics/drilldown/{metric}", dependencies=[Depends(auth.has_permission("crm.read"))])
def get_drilldown(
    metric: str,
    account_id: Optional[int] = None,
    exceptions_only: bool = False,
    db: Session = Depends(get_db),
):
    stages_by_id = _stage_map(db)

    if metric == "at_risk_accounts":
        rows = analytics_engine.calculate_all_account_health_rows()
        if exceptions_only:
            rows = [r for r in rows if r["is_exception"]]
        rows.sort(key=lambda r: r["health_score"])
        return {"metric": metric, "title": "Accounts Health & Churn Exceptions", "rows": rows}

    if metric in ("account_health", "account_churn", "account_conversion", "account_ltv"):
        if not account_id:
            raise HTTPException(status_code=400, detail="account_id is required")
        health = analytics_engine.calculate_account_health(account_id)
        if "error" in health:
            raise HTTPException(status_code=404, detail="Account not found")
        deals = [_enrich_deal(d, stages_by_id) for d in db.query(models.Deal).options(joinedload(models.Deal.account)).filter(models.Deal.account_id == account_id).all()]
        leads = [_enrich_lead(l, stages_by_id) for l in db.query(models.MarketingLead).options(joinedload(models.MarketingLead.account)).filter(models.MarketingLead.account_id == account_id).all()]
        tickets = [_enrich_ticket(t, stages_by_id) for t in db.query(models.Ticket).options(joinedload(models.Ticket.account)).filter(models.Ticket.account_id == account_id).all()]
        projects = [_enrich_project(p, stages_by_id) for p in db.query(models.Project).options(joinedload(models.Project.account)).filter(models.Project.account_id == account_id).all()]
        orders = [_enrich_invoice(i) for i in db.query(models.Invoice).options(joinedload(models.Invoice.account), joinedload(models.Invoice.deal)).filter(models.Invoice.account_id == account_id).all()]
        return {
            "metric": metric,
            "account": health,
            "deals": deals,
            "leads": leads,
            "tickets": tickets,
            "projects": projects,
            "orders": orders,
        }

    if metric == "leads":
        rows = [_enrich_lead(l, stages_by_id) for l in db.query(models.MarketingLead).options(joinedload(models.MarketingLead.account)).all()]
        if account_id:
            rows = [r for r in rows if r["account_id"] == account_id]
        if exceptions_only:
            rows = [r for r in rows if (r["lead_score"] or 0) < 60]
        rows.sort(key=lambda r: r["lead_score"] if r["lead_score"] is not None else 999)
        return {"metric": metric, "title": "Marketing Leads", "rows": rows}

    if metric == "deals":
        rows = [_enrich_deal(d, stages_by_id) for d in db.query(models.Deal).options(joinedload(models.Deal.account)).all()]
        if account_id:
            rows = [r for r in rows if r["account_id"] == account_id]
        if exceptions_only:
            rows = [
                r for r in rows
                if r["stage_name"] not in ("Closed Won", "Closed Lost")
                and ((r["win_probability"] or 0) < 50 or (r["response_time_minutes"] or 0) > 60)
            ]
        rows.sort(key=lambda r: r["win_probability"] if r["win_probability"] is not None else 999)
        return {"metric": metric, "title": "CRM Deals", "rows": rows}

    if metric == "tickets":
        rows = [_enrich_ticket(t, stages_by_id) for t in db.query(models.Ticket).options(joinedload(models.Ticket.account)).all()]
        if account_id:
            rows = [r for r in rows if r["account_id"] == account_id]
        if exceptions_only:
            rows = [
                r for r in rows
                if r["status"] == "Open" and ((r["urgency_score"] or 0) >= 75 or r["priority"] in ("High", "Urgent"))
            ]
        rows.sort(key=lambda r: -(r["urgency_score"] if r["urgency_score"] is not None else -1))
        return {"metric": metric, "title": "Support Tickets", "rows": rows}

    if metric == "projects":
        rows = [_enrich_project(p, stages_by_id) for p in db.query(models.Project).options(joinedload(models.Project.account)).all()]
        if account_id:
            rows = [r for r in rows if r["account_id"] == account_id]
        if exceptions_only:
            rows = [r for r in rows if r["status"] == "At Risk" or (r["health_score"] or 100) < 55]
        rows.sort(key=lambda r: r["health_score"] if r["health_score"] is not None else 999)
        return {"metric": metric, "title": "Projects", "rows": rows}

    if metric == "orders":
        rows = [_enrich_invoice(i) for i in db.query(models.Invoice).options(joinedload(models.Invoice.account), joinedload(models.Invoice.deal)).all()]
        if account_id:
            rows = [r for r in rows if r["account_id"] == account_id]
        if exceptions_only:
            rows = [r for r in rows if r["status"] == "Overdue" or (r["order_score"] or 100) < 50]
        rows.sort(key=lambda r: r["order_score"] if r["order_score"] is not None else 999)
        return {"metric": metric, "title": "Finance Orders / Invoices", "rows": rows}

    raise HTTPException(status_code=404, detail=f"Unknown metric: {metric}")

@app.get("/api/analytics/summary", dependencies=[Depends(auth.has_permission("crm.read"))])
def get_analytics_summary(db: Session = Depends(get_db)):
    avg_lead = db.query(func.avg(models.MarketingLead.lead_score)).scalar() or 0
    avg_win = db.query(func.avg(models.Deal.win_probability)).scalar() or 0
    avg_urgency = db.query(func.avg(models.Ticket.urgency_score)).scalar() or 0
    avg_proj = db.query(func.avg(models.Project.health_score)).scalar() or 0
    avg_order = db.query(func.avg(models.Invoice.order_score)).scalar() or 0
    pipeline_val = db.query(func.sum(models.Deal.value)).scalar() or 0
    orders_val = db.query(func.sum(models.Invoice.amount)).scalar() or 0
    return {
        "counts": {
            "accounts": db.query(models.Account).count(),
            "leads": db.query(models.MarketingLead).count(),
            "deals": db.query(models.Deal).count(),
            "projects": db.query(models.Project).count(),
            "tickets": db.query(models.Ticket).count(),
            "orders": db.query(models.Invoice).count(),
            "funnels": db.query(models.Funnel).count(),
        },
        "scores": {
            "avg_lead_score": round(float(avg_lead), 1),
            "avg_win_probability": round(float(avg_win), 1),
            "avg_ticket_urgency": round(float(avg_urgency), 1),
            "avg_project_health": round(float(avg_proj), 1),
            "avg_order_score": round(float(avg_order), 1),
        },
        "totals": {
            "pipeline_value": round(float(pipeline_val), 2),
            "orders_value": round(float(orders_val), 2),
        }
    }
