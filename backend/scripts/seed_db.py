import os
import sys
import random
from datetime import datetime, timedelta
from faker import Faker

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app.database import SessionLocal, engine
from app import models
from app.analytics_engine import (
    process_note_sentiment,
    calculate_conversion_from_demographics,
    calculate_lead_score,
    calculate_ticket_urgency,
    calculate_deal_probability,
    calculate_project_health,
    calculate_order_score,
)

faker = Faker()

POSITIVE_NOTES = [
    "Great kickoff meeting, client is thrilled with our timeline and deliverables.",
    "Team hit milestone ahead of schedule. Strong executive sponsorship.",
    "Positive feedback from stakeholders on prototype demo. Smooth collaboration.",
    "Renewal looks very strong, customer praised our fast support response.",
]

NEUTRAL_NOTES = [
    "Waiting on client to share updated branding assets before phase 2.",
    "Scheduled weekly sync for Thursday to review scope items.",
    "Sent revised timeline document for internal review.",
]

NEGATIVE_NOTES = [
    "Client is frustrated by unexpected delay and missing integration specs. Risk of scope creep.",
    "Escalation raised during review call; unhappy with response time and billing confusion.",
    "Budget overrun warning — stakeholders requested unapproved extra features.",
    "Critical defect discovered before launch, urgent fix needed to avoid churn.",
]

SAMPLE_TICKET_SUBJECTS = [
    ("Production outage impacting checkout flow", "Urgent", "Bug"),
    ("Critical billing discrepancy on Q3 invoice", "High", "Billing"),
    ("Unable to login after SSO update", "High", "Bug"),
    ("Request for custom analytics export", "Low", "Feature"),
    ("API webhook returning intermittent 500 errors", "Urgent", "Bug"),
    ("Add new team members to workspace", "Low", "Feature"),
    ("Dashboard loading slowly for large datasets", "Medium", "Bug"),
    ("Need copy of latest receipt and tax invoice", "Medium", "Billing"),
    ("Feature inquiry: multi-funnel reporting", "Low", "Feature"),
    ("Frustrated with recurring sync failure", "High", "Bug"),
]

SAMPLE_DEAL_NOTES = [
    "Decision maker engaged and ready to review pricing.",
    "Waiting on procurement team; competitor also evaluating.",
    "Strong ROI fit — requested annual enterprise discount.",
    "Great demo call, moving forward to proposal stage.",
    "Slow reply from legal, follow up scheduled next week.",
    "",
]

SAMPLE_LEAD_NOTES = [
    "Downloaded ROI guide and requested live walkthrough.",
    "Referred by existing customer, high urgency.",
    "Attended webinar; asked about enterprise pricing.",
    "Opened 3 follow-up emails this week.",
    "",
]

def seed_db():
    print("Recreating database schema...")
    models.Base.metadata.drop_all(bind=engine)
    models.Base.metadata.create_all(bind=engine)

    db = SessionLocal()
    print("Seeding database...")

    # Create Funnels across modules
    crm_funnel = models.Funnel(module_type="crm", name="Main Sales Funnel")
    crm_funnel_ent = models.Funnel(module_type="crm", name="Enterprise Sales Funnel")
    mkt_funnel = models.Funnel(module_type="marketing", name="Main Marketing Funnel")
    mkt_funnel_part = models.Funnel(module_type="marketing", name="Partner Marketing Funnel")
    tkt_funnel = models.Funnel(module_type="tickets", name="Support Escalation Funnel")
    prj_funnel = models.Funnel(module_type="projects", name="Delivery Funnel")

    db.add_all([crm_funnel, crm_funnel_ent, mkt_funnel, mkt_funnel_part, tkt_funnel, prj_funnel])
    db.commit()

    crm_stages = [
        models.FunnelStage(funnel_id=crm_funnel.id, name="Prospecting", order_index=1),
        models.FunnelStage(funnel_id=crm_funnel.id, name="Qualified", order_index=2),
        models.FunnelStage(funnel_id=crm_funnel.id, name="Proposal", order_index=3),
        models.FunnelStage(funnel_id=crm_funnel.id, name="Closed Won", order_index=4),
        models.FunnelStage(funnel_id=crm_funnel.id, name="Closed Lost", order_index=5),
    ]
    crm_stages_ent = [
        models.FunnelStage(funnel_id=crm_funnel_ent.id, name="Discovery", order_index=1),
        models.FunnelStage(funnel_id=crm_funnel_ent.id, name="Security Review", order_index=2),
        models.FunnelStage(funnel_id=crm_funnel_ent.id, name="Legal Review", order_index=3),
        models.FunnelStage(funnel_id=crm_funnel_ent.id, name="Closed Won", order_index=4),
        models.FunnelStage(funnel_id=crm_funnel_ent.id, name="Closed Lost", order_index=5),
    ]
    mkt_stages = [
        models.FunnelStage(funnel_id=mkt_funnel.id, name="Lead", order_index=1),
        models.FunnelStage(funnel_id=mkt_funnel.id, name="MQL", order_index=2),
        models.FunnelStage(funnel_id=mkt_funnel.id, name="SQL", order_index=3),
        models.FunnelStage(funnel_id=mkt_funnel.id, name="Converted", order_index=4),
    ]
    mkt_stages_part = [
        models.FunnelStage(funnel_id=mkt_funnel_part.id, name="Inquired", order_index=1),
        models.FunnelStage(funnel_id=mkt_funnel_part.id, name="Screening", order_index=2),
        models.FunnelStage(funnel_id=mkt_funnel_part.id, name="Onboarding", order_index=3),
        models.FunnelStage(funnel_id=mkt_funnel_part.id, name="Active Partner", order_index=4),
    ]
    tkt_stages = [
        models.FunnelStage(funnel_id=tkt_funnel.id, name="New", order_index=1),
        models.FunnelStage(funnel_id=tkt_funnel.id, name="Triaging", order_index=2),
        models.FunnelStage(funnel_id=tkt_funnel.id, name="In Progress", order_index=3),
        models.FunnelStage(funnel_id=tkt_funnel.id, name="Resolved", order_index=4),
    ]
    prj_stages = [
        models.FunnelStage(funnel_id=prj_funnel.id, name="Kickoff", order_index=1),
        models.FunnelStage(funnel_id=prj_funnel.id, name="In Progress", order_index=2),
        models.FunnelStage(funnel_id=prj_funnel.id, name="QA Review", order_index=3),
        models.FunnelStage(funnel_id=prj_funnel.id, name="Delivered", order_index=4),
    ]

    db.add_all(crm_stages + crm_stages_ent + mkt_stages + mkt_stages_part + tkt_stages + prj_stages)
    db.commit()

    # Generate Accounts
    now = datetime.now()
    accounts = []
    industries = ['Technology', 'Finance', 'Healthcare', 'Retail', 'Manufacturing', 'Other']
    for _ in range(100):
        acc = models.Account(
            name=faker.company(),
            domain=faker.domain_name(),
            industry=random.choice(industries),
            employee_count=random.choice([15, 35, 65, 120, 240, 480, 750, 1200]),
            created_at=faker.date_time_between(start_date="-540d", end_date="-10d"),
        )
        db.add(acc)
        accounts.append(acc)
    db.commit()

    # First pass: create Contacts, Leads, Deals, Projects, ProjectNotes, Tickets, Invoices
    for acc in accounts:
        # Contacts
        for _ in range(random.randint(1, 3)):
            db.add(models.Contact(
                account_id=acc.id,
                name=faker.name(),
                email=faker.email(),
                phone=faker.phone_number(),
            ))

        # Marketing Leads
        for _ in range(random.randint(1, 3)):
            is_part = random.choice([True, False])
            stage = random.choice(mkt_stages_part) if is_part else random.choice(mkt_stages)
            utm_source = random.choice(['google', 'direct', 'linkedin', 'partner', 'facebook', 'email'])
            note = random.choice(SAMPLE_LEAD_NOTES)
            lead_created = faker.date_time_between(start_date="-350d", end_date="now")
            db.add(models.MarketingLead(
                account_id=acc.id,
                stage_id=stage.id,
                email=faker.email(),
                utm_source=utm_source,
                utm_medium=random.choice(['cpc', 'organic', 'referral', 'email']),
                utm_campaign=random.choice(['q4_growth', 'enterprise_abm', 'partner_launch', 'webinar_series']),
                notes=note,
                lead_score=0.0,
                created_at=lead_created,
            ))

        # Deals
        created_invoices = []
        for _ in range(random.randint(1, 3)):
            is_ent = acc.employee_count >= 240 or random.random() < 0.3
            stage = random.choice(crm_stages_ent) if is_ent else random.choice(crm_stages)
            created = faker.date_time_between(start_date="-350d", end_date="-5d")
            raw_closed = created + timedelta(days=random.randint(10, 65))
            closed = min(raw_closed, now) if stage.name in ('Closed Won', 'Closed Lost') else None

            # Inject realistic bias: faster response time for Won deals
            if stage.name == 'Closed Won':
                response_time = round(random.uniform(5, 40), 1)
            elif stage.name == 'Closed Lost':
                response_time = round(random.uniform(55, 160), 1)
            else:
                response_time = round(random.uniform(10, 110), 1)

            value = round(random.uniform(18000, 75000) if is_ent else random.uniform(4000, 28000), 2)
            note = random.choice(SAMPLE_DEAL_NOTES)
            deal = models.Deal(
                account_id=acc.id,
                title=f"{acc.name} - {faker.catch_phrase()}",
                stage_id=stage.id,
                value=value,
                response_time_minutes=response_time,
                notes=note,
                win_probability=0.0,
                created_at=created,
                closed_at=closed,
            )
            db.add(deal)
            db.flush()

            # Invoices / Orders for Closed Won deals (and some Proposal/Legal Review orders)
            if stage.name == 'Closed Won' or (stage.name in ('Proposal', 'Legal Review') and random.random() < 0.35):
                status = random.choices(['Paid', 'Pending', 'Overdue'], weights=[65, 20, 15])[0]
                if status == 'Paid':
                    due_date = min((closed or now) + timedelta(days=30), now - timedelta(days=5))
                    paid_date = min(due_date + timedelta(days=random.randint(-7, 35)), now)
                elif status == 'Overdue':
                    due_date = now - timedelta(days=random.randint(5, 65))
                    paid_date = None
                else:
                    due_date = now + timedelta(days=random.randint(3, 30))
                    paid_date = None

                margin = round(random.uniform(22.0, 78.0), 1)
                inv = models.Invoice(
                    account_id=acc.id,
                    deal_id=deal.id,
                    invoice_number=f"INV-{random.randint(10000, 99999)}",
                    amount=deal.value,
                    status=status,
                    due_date=due_date,
                    paid_date=paid_date,
                    gross_margin_pct=margin,
                    order_score=0.0,
                )
                db.add(inv)
                created_invoices.append(inv)

        # Projects & Notes (correlate sentiment slightly with account margin)
        avg_margin = sum(i.gross_margin_pct for i in created_invoices) / len(created_invoices) if created_invoices else 50.0
        for _ in range(random.randint(1, 2)):
            status = random.choices(['Not Started', 'In Progress', 'At Risk', 'Completed'], weights=[15, 45, 15, 25])[0]
            p_stage = prj_stages[0] if status == 'Not Started' else prj_stages[1] if status == 'In Progress' else prj_stages[2] if status == 'At Risk' else prj_stages[3]
            note_pool = POSITIVE_NOTES if avg_margin > 55 else NEGATIVE_NOTES if avg_margin < 38 else NEUTRAL_NOTES
            proj_note = random.choice(note_pool)
            proj = models.Project(
                account_id=acc.id,
                stage_id=p_stage.id,
                title=f"{acc.name} - {random.choice(['Onboarding', 'CRM Migration', 'Analytics Rollout', 'API Integration', 'Portal Redesign'])}",
                status=status,
                budget=round(random.uniform(12000, 95000), 2),
                notes=proj_note,
                health_score=0.0,
            )
            db.add(proj)
            db.flush()

            for _ in range(random.randint(2, 4)):
                text = random.choice(note_pool) if random.random() < 0.7 else random.choice(POSITIVE_NOTES + NEUTRAL_NOTES + NEGATIVE_NOTES)
                sentiment = process_note_sentiment(text)
                db.add(models.ProjectNote(
                    project_id=proj.id,
                    author=faker.name(),
                    raw_text=text,
                    sentiment_score=sentiment,
                    scope_creep_flag="Yes" if sentiment < -0.2 else "No",
                    created_at=faker.date_time_between(start_date="-350d", end_date="now"),
                ))

        # Tickets (correlate open tickets with payment delay)
        delay_days = 0
        for inv in created_invoices:
            if inv.paid_date and inv.due_date:
                delay_days = max(delay_days, (inv.paid_date - inv.due_date).days)
            elif inv.status == 'Overdue':
                delay_days = max(delay_days, 25)

        ticket_count = max(0, int(delay_days / 10)) + random.randint(0, 2)
        for _ in range(ticket_count):
            subj, prio, cat = random.choice(SAMPLE_TICKET_SUBJECTS)
            t_status = random.choices(['Open', 'Closed'], weights=[70, 30])[0]
            t_stage = tkt_stages[3] if t_status == 'Closed' else random.choice(tkt_stages[:3])
            db.add(models.Ticket(
                account_id=acc.id,
                stage_id=t_stage.id,
                subject=subj,
                priority=prio,
                status=t_status,
                category_tag=cat,
                first_response_hours=round(random.uniform(0.5, 36.0), 1),
                notes=random.choice(NEUTRAL_NOTES + NEGATIVE_NOTES if prio in ('High', 'Urgent') else POSITIVE_NOTES + NEUTRAL_NOTES),
                urgency_score=0.0,
                created_at=faker.date_time_between(start_date="-350d", end_date="now"),
            ))

    db.commit()

    # Second pass: compute real analytics scores for every seeded record!
    print("Computing real analytics scores for all records...")
    stages_by_id = {s.id: s.name for s in db.query(models.FunnelStage).all()}

    for lead in db.query(models.MarketingLead).all():
        lead.lead_score = calculate_lead_score(lead.account_id, lead.utm_source, lead.notes or "")

    for deal in db.query(models.Deal).all():
        st_name = stages_by_id.get(deal.stage_id, "")
        deal.win_probability = calculate_deal_probability(
            deal.account_id, deal.response_time_minutes, deal.value, deal.notes or "", st_name
        )

    for ticket in db.query(models.Ticket).all():
        ticket.urgency_score = calculate_ticket_urgency(ticket.priority, ticket.subject, ticket.notes or "")

    for proj in db.query(models.Project).all():
        notes = db.query(models.ProjectNote).filter(models.ProjectNote.project_id == proj.id).all()
        avg_sent = sum(n.sentiment_score or 0 for n in notes) / len(notes) if notes else None
        proj.health_score = calculate_project_health(
            proj.account_id, proj.status, proj.budget, proj.notes or "", avg_sent
        )

    for inv in db.query(models.Invoice).all():
        inv.order_score = calculate_order_score(
            inv.account_id, inv.amount, inv.status, inv.gross_margin_pct, inv.due_date, inv.paid_date
        )

    db.commit()

    print(
        f"Database seeded successfully!\n"
        f"  Funnels:  {db.query(models.Funnel).count()}\n"
        f"  Accounts: {db.query(models.Account).count()}\n"
        f"  Leads:    {db.query(models.MarketingLead).count()}\n"
        f"  Deals:    {db.query(models.Deal).count()}\n"
        f"  Projects: {db.query(models.Project).count()}\n"
        f"  Tickets:  {db.query(models.Ticket).count()}\n"
        f"  Orders:   {db.query(models.Invoice).count()}"
    )
    db.close()

if __name__ == "__main__":
    seed_db()
