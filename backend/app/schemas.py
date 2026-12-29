from pydantic import BaseModel
from typing import List, Optional
from datetime import datetime

class FunnelStageBase(BaseModel):
    name: str
    order_index: int

class FunnelStageCreate(FunnelStageBase):
    pass

class FunnelStageUpdateItem(FunnelStageBase):
    id: Optional[int] = None

class FunnelStage(FunnelStageBase):
    id: int
    funnel_id: int
    class Config:
        from_attributes = True

class FunnelBase(BaseModel):
    module_type: str
    name: str

class FunnelCreate(FunnelBase):
    stages: List[FunnelStageBase] = []

class FunnelUpdate(BaseModel):
    module_type: Optional[str] = None
    name: Optional[str] = None
    stages: Optional[List[FunnelStageUpdateItem]] = None

class Funnel(FunnelBase):
    id: int
    stages: List[FunnelStage] = []
    class Config:
        from_attributes = True

class AccountBase(BaseModel):
    name: str
    domain: str
    industry: Optional[str] = None
    employee_count: Optional[int] = None

class AccountCreate(AccountBase):
    pass

class Account(AccountBase):
    id: int
    created_at: datetime
    conversion_score: Optional[float] = None
    health_score: Optional[float] = None
    class Config:
        from_attributes = True

class DealBase(BaseModel):
    title: str
    value: float
    response_time_minutes: float
    stage_id: Optional[int] = None
    notes: Optional[str] = ""
    win_probability: Optional[float] = None

class DealCreate(DealBase):
    account_id: int

class DealUpdate(BaseModel):
    title: Optional[str] = None
    value: Optional[float] = None
    response_time_minutes: Optional[float] = None
    stage_id: Optional[int] = None
    notes: Optional[str] = None
    win_probability: Optional[float] = None

class Deal(DealBase):
    id: int
    account_id: int
    account_name: Optional[str] = None
    account_industry: Optional[str] = None
    account_employees: Optional[int] = None
    stage_name: Optional[str] = None
    funnel_id: Optional[int] = None
    created_at: datetime
    closed_at: Optional[datetime] = None
    class Config:
        from_attributes = True

class TicketBase(BaseModel):
    subject: str
    priority: str
    status: str
    category_tag: str
    first_response_hours: float
    stage_id: Optional[int] = None
    notes: Optional[str] = ""
    urgency_score: Optional[float] = None

class TicketCreate(TicketBase):
    account_id: int

class TicketUpdate(BaseModel):
    subject: Optional[str] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    category_tag: Optional[str] = None
    first_response_hours: Optional[float] = None
    stage_id: Optional[int] = None
    notes: Optional[str] = None
    urgency_score: Optional[float] = None

class Ticket(TicketBase):
    id: int
    account_id: int
    account_name: Optional[str] = None
    stage_name: Optional[str] = None
    funnel_id: Optional[int] = None
    created_at: datetime
    class Config:
        from_attributes = True

class ProjectBase(BaseModel):
    title: str
    status: str
    budget: float
    stage_id: Optional[int] = None
    notes: Optional[str] = ""
    health_score: Optional[float] = None

class ProjectCreate(ProjectBase):
    account_id: int

class ProjectUpdate(BaseModel):
    title: Optional[str] = None
    status: Optional[str] = None
    budget: Optional[float] = None
    stage_id: Optional[int] = None
    notes: Optional[str] = None
    health_score: Optional[float] = None

class Project(ProjectBase):
    id: int
    account_id: int
    account_name: Optional[str] = None
    stage_name: Optional[str] = None
    funnel_id: Optional[int] = None
    class Config:
        from_attributes = True

class InvoiceBase(BaseModel):
    invoice_number: str
    amount: float
    status: str
    due_date: datetime
    gross_margin_pct: float
    order_score: Optional[float] = None

class InvoiceCreate(InvoiceBase):
    account_id: int
    deal_id: Optional[int] = None
    paid_date: Optional[datetime] = None

class InvoiceUpdate(BaseModel):
    invoice_number: Optional[str] = None
    amount: Optional[float] = None
    status: Optional[str] = None
    due_date: Optional[datetime] = None
    paid_date: Optional[datetime] = None
    gross_margin_pct: Optional[float] = None
    order_score: Optional[float] = None

class Invoice(InvoiceBase):
    id: int
    account_id: int
    account_name: Optional[str] = None
    deal_id: Optional[int] = None
    deal_title: Optional[str] = None
    paid_date: Optional[datetime] = None
    class Config:
        from_attributes = True

class MarketingLeadBase(BaseModel):
    email: str
    utm_source: str
    utm_medium: str
    utm_campaign: str
    stage_id: Optional[int] = None
    notes: Optional[str] = ""
    lead_score: Optional[float] = None

class MarketingLeadCreate(MarketingLeadBase):
    account_id: int

class MarketingLeadUpdate(BaseModel):
    email: Optional[str] = None
    utm_source: Optional[str] = None
    utm_medium: Optional[str] = None
    utm_campaign: Optional[str] = None
    stage_id: Optional[int] = None
    notes: Optional[str] = None
    lead_score: Optional[float] = None

class MarketingLead(MarketingLeadBase):
    id: int
    account_id: int
    account_name: Optional[str] = None
    account_industry: Optional[str] = None
    account_employees: Optional[int] = None
    stage_name: Optional[str] = None
    funnel_id: Optional[int] = None
    created_at: datetime
    class Config:
        from_attributes = True
