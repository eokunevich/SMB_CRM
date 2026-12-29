from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base

class Account(Base):
    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    domain = Column(String)
    industry = Column(String, nullable=True)
    employee_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    contacts = relationship("Contact", back_populates="account")
    leads = relationship("MarketingLead", back_populates="account")
    deals = relationship("Deal", back_populates="account")
    projects = relationship("Project", back_populates="account")
    tickets = relationship("Ticket", back_populates="account")
    invoices = relationship("Invoice", back_populates="account")


class Funnel(Base):
    __tablename__ = "funnels"
    id = Column(Integer, primary_key=True, index=True)
    module_type = Column(String) # 'crm' or 'marketing'
    name = Column(String)
    
    stages = relationship("FunnelStage", back_populates="funnel")

class FunnelStage(Base):
    __tablename__ = "funnel_stages"
    id = Column(Integer, primary_key=True, index=True)
    funnel_id = Column(Integer, ForeignKey("funnels.id"))
    name = Column(String)
    order_index = Column(Integer)
    
    funnel = relationship("Funnel", back_populates="stages")

class Contact(Base):
    __tablename__ = "contacts"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    name = Column(String)
    email = Column(String, index=True)
    phone = Column(String)

    account = relationship("Account", back_populates="contacts")


class MarketingLead(Base):
    __tablename__ = "marketing_leads"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    stage_id = Column(Integer, ForeignKey("funnel_stages.id"), nullable=True)
    email = Column(String, index=True)
    utm_source = Column(String)
    utm_medium = Column(String)
    utm_campaign = Column(String)
    notes = Column(Text, default="")
    lead_score = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    account = relationship("Account", back_populates="leads")


class AdSpendLog(Base):
    __tablename__ = "ad_spend_logs"

    id = Column(Integer, primary_key=True, index=True)
    channel = Column(String, index=True)
    date = Column(DateTime)
    spend_amount = Column(Float)


class Deal(Base):
    __tablename__ = "deals"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    stage_id = Column(Integer, ForeignKey("funnel_stages.id"), nullable=True)
    title = Column(String)
    value = Column(Float)
    response_time_minutes = Column(Float)
    notes = Column(Text, default="")
    win_probability = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    closed_at = Column(DateTime, nullable=True)

    account = relationship("Account", back_populates="deals")
    invoices = relationship("Invoice", back_populates="deal")


class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    stage_id = Column(Integer, ForeignKey("funnel_stages.id"), nullable=True)
    title = Column(String)
    status = Column(String)
    budget = Column(Float)
    notes = Column(Text, default="")
    health_score = Column(Float, nullable=True)

    account = relationship("Account", back_populates="projects")
    notes_log = relationship("ProjectNote", back_populates="project")


class ProjectNote(Base):
    __tablename__ = "project_notes"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"))
    author = Column(String)
    raw_text = Column(Text)
    sentiment_score = Column(Float, nullable=True)
    scope_creep_flag = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    project = relationship("Project", back_populates="notes_log")


class Ticket(Base):
    __tablename__ = "tickets"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    stage_id = Column(Integer, ForeignKey("funnel_stages.id"), nullable=True)
    subject = Column(String)
    priority = Column(String)
    status = Column(String)
    category_tag = Column(String) # 'Bug', 'Feature', 'Billing'
    first_response_hours = Column(Float)
    notes = Column(Text, default="")
    urgency_score = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    account = relationship("Account", back_populates="tickets")


class Invoice(Base):
    __tablename__ = "invoices"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"))
    deal_id = Column(Integer, ForeignKey("deals.id"), nullable=True)
    invoice_number = Column(String)
    amount = Column(Float)
    status = Column(String)
    due_date = Column(DateTime)
    paid_date = Column(DateTime, nullable=True)
    gross_margin_pct = Column(Float)
    order_score = Column(Float, nullable=True)

    account = relationship("Account", back_populates="invoices")
    deal = relationship("Deal", back_populates="invoices")
