from datetime import datetime
from typing import Optional
import pandas as pd
from scipy import stats
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
from .database import engine

analyzer = SentimentIntensityAnalyzer()

def get_data(query: str):
    return pd.read_sql(query, engine)

def generate_executive_insight(correlation_type: str, r_stat: float, p_val: float, n: int) -> str:
    if n < 30:
        return f"({correlation_type}) Not enough data for statistical significance (n={n}, needs 30+)."
    if pd.isna(r_stat) or pd.isna(p_val):
        return f"({correlation_type}) Insufficient variance in data to compute correlation (n={n})."

    strength = "strong" if abs(r_stat) > 0.5 else "moderate" if abs(r_stat) > 0.3 else "weak"
    direction = "positive" if r_stat > 0 else "negative"
    significance = "statistically significant" if p_val < 0.05 else "not statistically significant"

    insight = f"There is a {strength}, {direction} correlation ({r_stat:.2f}) between {correlation_type} which is {significance} (p={p_val:.3f}, n={n})."

    if correlation_type == "Response Time vs Win Rate" and r_stat < 0:
        insight += " Faster response times are associated with higher win rates."
    elif correlation_type == "Tickets vs Payment Delay" and r_stat > 0:
        insight += " More open tickets are associated with longer payment delays."
    elif correlation_type == "Project Sentiment vs Margin" and r_stat > 0:
        insight += " Positive project note sentiment correlates with healthier gross margins."

    return insight

def calculate_correlations():
    insights = []

    # 1. Sales response time vs. Deal win rate (joining funnel_stages)
    try:
        deals_df = get_data("""
            SELECT d.response_time_minutes, fs.name AS stage_name
            FROM deals d
            JOIN funnel_stages fs ON d.stage_id = fs.id
            WHERE fs.name IN ('Closed Won', 'Closed Lost')
        """)
        if len(deals_df) >= 30 and deals_df['stage_name'].nunique() > 1:
            deals_df['win'] = (deals_df['stage_name'] == 'Closed Won').astype(int)
            r, p = stats.pointbiserialr(deals_df['response_time_minutes'], deals_df['win'])
            insights.append(generate_executive_insight("Response Time vs Win Rate", r, p, len(deals_df)))
        else:
            insights.append(generate_executive_insight("Response Time vs Win Rate", 0, 1, len(deals_df)))
    except Exception as e:
        insights.append(f"(Response Time vs Win Rate) Error computing insight: {e}")

    # 2. Open support tickets vs. Invoice payment delay days
    try:
        query = """
        SELECT a.id, COUNT(t.id) as open_tickets, AVG(julianday(i.paid_date) - julianday(i.due_date)) as payment_delay
        FROM accounts a
        LEFT JOIN tickets t ON a.id = t.account_id AND t.status = 'Open'
        JOIN invoices i ON a.id = i.account_id
        WHERE i.paid_date IS NOT NULL
        GROUP BY a.id
        """
        delay_df = get_data(query).dropna(subset=['open_tickets', 'payment_delay'])
        if len(delay_df) >= 30:
            r, p = stats.pearsonr(delay_df['open_tickets'], delay_df['payment_delay'])
            insights.append(generate_executive_insight("Tickets vs Payment Delay", r, p, len(delay_df)))
        else:
            insights.append(generate_executive_insight("Tickets vs Payment Delay", 0, 1, len(delay_df)))
    except Exception as e:
        insights.append(f"(Tickets vs Payment Delay) Error computing insight: {e}")

    # 3. Project note sentiment vs. Margin
    try:
        query2 = """
        SELECT p.id, i.gross_margin_pct, AVG(pn.sentiment_score) as avg_sentiment
        FROM projects p
        JOIN project_notes pn ON p.id = pn.project_id
        JOIN deals d ON p.account_id = d.account_id
        JOIN invoices i ON d.id = i.deal_id
        GROUP BY p.id, i.gross_margin_pct
        """
        sentiment_df = get_data(query2).dropna(subset=['avg_sentiment', 'gross_margin_pct'])
        if len(sentiment_df) >= 30:
            r, p = stats.pearsonr(sentiment_df['avg_sentiment'], sentiment_df['gross_margin_pct'])
            insights.append(generate_executive_insight("Project Sentiment vs Margin", r, p, len(sentiment_df)))
        else:
            insights.append(generate_executive_insight("Project Sentiment vs Margin", 0, 1, len(sentiment_df)))
    except Exception as e:
        insights.append(f"(Project Sentiment vs Margin) Error computing insight: {e}")

    # 4. Demographic score vs. Order value
    try:
        query3 = """
        SELECT a.employee_count, AVG(i.amount) as avg_order
        FROM accounts a
        JOIN invoices i ON a.id = i.account_id
        WHERE a.employee_count IS NOT NULL
        GROUP BY a.id
        """
        demo_df = get_data(query3).dropna()
        if len(demo_df) >= 30:
            r, p = stats.pearsonr(demo_df['employee_count'], demo_df['avg_order'])
            insights.append(generate_executive_insight("Account Size vs Order Value", r, p, len(demo_df)))
    except Exception as e:
        insights.append(f"(Account Size vs Order Value) Error computing insight: {e}")

    return insights

def calculate_conversion_from_demographics(industry: Optional[str], employee_count: Optional[int]) -> float:
    conversion_score = 45.0
    if industry in ['Technology', 'Finance', 'Healthcare']:
        conversion_score += 20.0
    elif industry in ['Retail', 'Manufacturing']:
        conversion_score += 10.0
    elif industry:
        conversion_score += 2.0

    employees = employee_count or 0
    if employees > 500:
        conversion_score += 25.0
    elif employees > 150:
        conversion_score += 18.0
    elif employees > 50:
        conversion_score += 10.0
    elif employees > 20:
        conversion_score += 5.0

    return round(min(100.0, max(5.0, conversion_score)), 1)

def calculate_account_health(account_id: int):
    account_df = get_data(f"SELECT id, name, industry, employee_count FROM accounts WHERE id = {int(account_id)}")
    if account_df.empty:
        return {"error": "Account not found"}

    row = account_df.iloc[0]
    industry = row['industry']
    employees = row['employee_count'] or 0
    conversion_score = calculate_conversion_from_demographics(industry, employees)

    # Open tickets hurt health
    tickets_df = get_data(f"SELECT status, priority FROM tickets WHERE account_id = {int(account_id)}")
    open_tickets = len(tickets_df[tickets_df['status'] == 'Open']) if not tickets_df.empty else 0
    urgent_tickets = len(tickets_df[(tickets_df['status'] == 'Open') & (tickets_df['priority'].isin(['High', 'Urgent']))]) if not tickets_df.empty else 0

    # Payment behavior and LTV
    inv_df = get_data(f"SELECT amount, status, due_date, paid_date, gross_margin_pct FROM invoices WHERE account_id = {int(account_id)}")
    realized_ltv = float(inv_df[inv_df['status'] == 'Paid']['amount'].sum()) if not inv_df.empty else 0.0
    overdue_count = len(inv_df[inv_df['status'] == 'Overdue']) if not inv_df.empty else 0

    avg_delay = 0.0
    if not inv_df.empty:
        paid = inv_df.dropna(subset=['paid_date', 'due_date']).copy()
        if not paid.empty:
            paid['delay'] = (pd.to_datetime(paid['paid_date']) - pd.to_datetime(paid['due_date'])).dt.days
            avg_delay = float(paid['delay'].mean())

    # Open pipeline value for projected LTV
    deals_df = get_data(f"""
        SELECT d.value, d.win_probability, fs.name AS stage_name
        FROM deals d
        LEFT JOIN funnel_stages fs ON d.stage_id = fs.id
        WHERE d.account_id = {int(account_id)}
    """)
    open_pipeline = 0.0
    if not deals_df.empty:
        open_deals = deals_df[~deals_df['stage_name'].isin(['Closed Won', 'Closed Lost'])]
        for _, d in open_deals.iterrows():
            prob = (d['win_probability'] or 50.0) / 100.0
            open_pipeline += float(d['value'] or 0.0) * prob
    projected_ltv = realized_ltv + open_pipeline

    # Project sentiment
    sent_df = get_data(f"""
        SELECT AVG(pn.sentiment_score) as avg_sent
        FROM project_notes pn
        JOIN projects p ON pn.project_id = p.id
        WHERE p.account_id = {int(account_id)}
    """)
    avg_sentiment = float(sent_df.iloc[0]['avg_sent']) if not sent_df.empty and pd.notna(sent_df.iloc[0]['avg_sent']) else 0.0

    churn_prob = 12.0 + (open_tickets * 6.0) + (urgent_tickets * 8.0) + (overdue_count * 12.0)
    if avg_delay > 10:
        churn_prob += min(20.0, avg_delay * 0.6)
    if avg_sentiment < -0.1:
        churn_prob += abs(avg_sentiment) * 20.0
    elif avg_sentiment > 0.2:
        churn_prob -= 6.0
    churn_prob = round(max(2.0, min(95.0, churn_prob)), 1)

    health_score = round(max(5.0, min(100.0, 100.0 - churn_prob)), 1)
    status = "Green (80-100)" if health_score >= 80 else "Yellow (50-79)" if health_score >= 50 else "Red (0-49)"

    if churn_prob > 45:
        insight = f"{row['name']}: Elevated churn risk ({churn_prob}%) driven by {open_tickets} open ticket(s) and {overdue_count} overdue order(s)."
    else:
        insight = f"{row['name']} ({industry}, {employees} employees) has a {conversion_score}% demographic conversion likelihood and healthy engagement."

    return {
        "account_id": int(account_id),
        "account_name": row['name'],
        "industry": industry,
        "employee_count": int(employees),
        "open_tickets": int(open_tickets),
        "overdue_orders": int(overdue_count),
        "churn_probability_pct": churn_prob,
        "health_score": health_score,
        "health_status": status,
        "realized_ltv": round(realized_ltv, 2),
        "projected_ltv": round(projected_ltv, 2),
        "conversion_score": conversion_score,
        "avg_sentiment": round(avg_sentiment, 2),
        "actionable_insight": insight
    }

def process_note_sentiment(text: str):
    if not text:
        return 0.0
    scores = analyzer.polarity_scores(text)
    return scores['compound']

def calculate_lead_score(account_id: int, utm_source: str, notes: str = "") -> float:
    base = calculate_account_health(account_id).get('conversion_score', 50.0)
    src = (utm_source or "").lower()
    if src in ['direct', 'google']:
        base += 15.0
    elif src in ['linkedin', 'partner']:
        base += 10.0
    elif src in ['email', 'referral']:
        base += 8.0
    if notes:
        sent = process_note_sentiment(notes)
        base += sent * 8.0
    return round(max(0.0, min(100.0, base)), 1)

def calculate_ticket_urgency(priority: str, subject: str, notes: str = "") -> float:
    p = (priority or "").lower()
    if p == 'urgent':
        base = 92.0
    elif p == 'high':
        base = 76.0
    elif p == 'medium':
        base = 52.0
    else:
        base = 26.0

    text = f"{subject or ''} {notes or ''}"
    sentiment = process_note_sentiment(text)
    if sentiment < -0.6:
        base += 20.0
    elif sentiment < -0.3:
        base += 12.0
    elif sentiment > 0.3:
        base -= 6.0
    return round(max(0.0, min(100.0, base)), 1)

def calculate_deal_probability(account_id: int, response_time: float, value: float, notes: str = "", stage_name: str = "") -> float:
    health_data = calculate_account_health(account_id)
    health = health_data.get('health_score', 50.0)
    conv = health_data.get('conversion_score', 50.0)
    prob = (health * 0.45) + (conv * 0.35)

    rt = response_time or 0.0
    if rt <= 15.0:
        prob += 18.0
    elif rt <= 30.0:
        prob += 12.0
    elif rt <= 60.0:
        prob += 5.0
    elif rt > 90.0:
        prob -= 12.0

    if value and value > 35000:
        prob -= 10.0
    elif value and value < 15000:
        prob += 4.0

    if notes:
        prob += process_note_sentiment(notes) * 8.0

    if stage_name == 'Closed Won':
        return 100.0
    if stage_name == 'Closed Lost':
        return 0.0
    if stage_name in ['Proposal', 'Legal Review']:
        prob += 8.0

    return round(max(5.0, min(98.0, prob)), 1)

def calculate_project_health(account_id: int, status: str, budget: float, notes: str = "", avg_note_sentiment: Optional[float] = None) -> float:
    account_health = calculate_account_health(account_id).get('health_score', 65.0)
    score = account_health * 0.6 + 30.0

    st = (status or "").lower()
    if st == 'completed':
        score += 12.0
    elif st == 'at risk':
        score -= 25.0
    elif st == 'on hold':
        score -= 10.0
    elif st == 'not started':
        score -= 4.0

    if avg_note_sentiment is not None:
        score += avg_note_sentiment * 18.0
    elif notes:
        score += process_note_sentiment(notes) * 15.0

    if budget and budget > 80000:
        score -= 4.0

    return round(max(5.0, min(100.0, score)), 1)

def calculate_order_score(account_id: int, amount: float, status: str, gross_margin_pct: float, due_date=None, paid_date=None) -> float:
    account_health = calculate_account_health(account_id).get('health_score', 65.0)
    score = account_health * 0.45

    # Margin contribution (0–35 pts)
    margin = gross_margin_pct or 0.0
    score += max(0.0, min(35.0, margin * 0.48))

    # Payment status contribution
    st = (status or "").lower()
    if st == 'paid':
        score += 20.0
        if due_date and paid_date:
            try:
                delay = (pd.to_datetime(paid_date) - pd.to_datetime(due_date)).days
                if delay <= 0:
                    score += 8.0
                elif delay > 20:
                    score -= 12.0
                elif delay > 7:
                    score -= 6.0
            except Exception:
                pass
    elif st == 'pending':
        score += 8.0
    elif st == 'overdue':
        score -= 20.0

    return round(max(5.0, min(100.0, score)), 1)


def _month_keys(months: int = 6):
    months = max(3, min(24, int(months or 6)))
    now = pd.Timestamp.now().to_period("M")
    periods = [now - i for i in range(months - 1, -1, -1)]
    return [(str(p), p.strftime("%b %y")) for p in periods]


def _delta_info(values, lower_is_better: bool = False):
    clean = [v for v in values if v is not None]
    if len(clean) < 2:
        curr = clean[-1] if clean else 0.0
        return {"current": round(float(curr), 1), "previous": None, "delta": 0.0, "direction": "flat", "sentiment": "neutral"}
    curr = float(values[-1] if values[-1] is not None else clean[-1])
    prev = float(values[-2] if values[-2] is not None else clean[-2])
    delta = round(curr - prev, 1)
    direction = "up" if delta > 0.05 else "down" if delta < -0.05 else "flat"
    if direction == "flat":
        sentiment = "neutral"
    elif (direction == "up" and not lower_is_better) or (direction == "down" and lower_is_better):
        sentiment = "good"
    else:
        sentiment = "bad"
    return {"current": round(curr, 1), "previous": round(prev, 1), "delta": delta, "direction": direction, "sentiment": sentiment}


def calculate_trends(months: int = 6):
    buckets = _month_keys(months)
    keys = [b[0] for b in buckets]
    labels = [b[1] for b in buckets]

    # Leads trend
    leads_df = get_data("SELECT created_at, lead_score FROM marketing_leads WHERE created_at IS NOT NULL")
    lead_counts, lead_avg_scores = [], []
    if not leads_df.empty:
        leads_df["ym"] = pd.to_datetime(leads_df["created_at"], errors="coerce").dt.to_period("M").astype(str)
        grp = leads_df.groupby("ym")
        for k in keys:
            if k in grp.groups:
                sub = grp.get_group(k)
                lead_counts.append(int(len(sub)))
                lead_avg_scores.append(round(float(sub["lead_score"].mean()), 1))
            else:
                lead_counts.append(0)
                lead_avg_scores.append(None)
    else:
        lead_counts = [0] * len(keys)
        lead_avg_scores = [None] * len(keys)

    # Deals trend
    deals_df = get_data("""
        SELECT d.created_at, d.closed_at, d.value, d.win_probability, fs.name AS stage_name
        FROM deals d
        LEFT JOIN funnel_stages fs ON d.stage_id = fs.id
    """)
    deal_counts, deal_values, deal_avg_prob, deal_won_values = [], [], [], []
    if not deals_df.empty:
        deals_df["ym"] = pd.to_datetime(deals_df["created_at"], errors="coerce").dt.to_period("M").astype(str)
        deals_df["closed_ym"] = pd.to_datetime(deals_df["closed_at"], errors="coerce").dt.to_period("M").astype(str)
        for k in keys:
            sub = deals_df[deals_df["ym"] == k]
            deal_counts.append(int(len(sub)))
            deal_values.append(round(float(sub["value"].sum()), 2) if not sub.empty else 0.0)
            deal_avg_prob.append(round(float(sub["win_probability"].mean()), 1) if not sub.empty else None)
            won = deals_df[(deals_df["closed_ym"] == k) & (deals_df["stage_name"] == "Closed Won")]
            deal_won_values.append(round(float(won["value"].sum()), 2) if not won.empty else 0.0)
    else:
        deal_counts = [0] * len(keys)
        deal_values = [0.0] * len(keys)
        deal_avg_prob = [None] * len(keys)
        deal_won_values = [0.0] * len(keys)

    # Tickets trend
    tkt_df = get_data("SELECT created_at, urgency_score, status FROM tickets WHERE created_at IS NOT NULL")
    tkt_counts, tkt_open_counts, tkt_avg_urgency = [], [], []
    if not tkt_df.empty:
        tkt_df["ym"] = pd.to_datetime(tkt_df["created_at"], errors="coerce").dt.to_period("M").astype(str)
        for k in keys:
            sub = tkt_df[tkt_df["ym"] == k]
            tkt_counts.append(int(len(sub)))
            tkt_open_counts.append(int((sub["status"] == "Open").sum()))
            tkt_avg_urgency.append(round(float(sub["urgency_score"].mean()), 1) if not sub.empty else None)
    else:
        tkt_counts = [0] * len(keys)
        tkt_open_counts = [0] * len(keys)
        tkt_avg_urgency = [None] * len(keys)

    # Orders / Invoices trend (bucketed by due_date)
    inv_df = get_data("SELECT due_date, amount, status, gross_margin_pct, order_score FROM invoices WHERE due_date IS NOT NULL")
    ord_values, ord_paid_values, ord_avg_scores, ord_avg_margins, ord_counts = [], [], [], [], []
    if not inv_df.empty:
        inv_df["ym"] = pd.to_datetime(inv_df["due_date"], errors="coerce").dt.to_period("M").astype(str)
        for k in keys:
            sub = inv_df[inv_df["ym"] == k]
            ord_counts.append(int(len(sub)))
            ord_values.append(round(float(sub["amount"].sum()), 2) if not sub.empty else 0.0)
            paid = sub[sub["status"] == "Paid"]
            ord_paid_values.append(round(float(paid["amount"].sum()), 2) if not paid.empty else 0.0)
            ord_avg_scores.append(round(float(sub["order_score"].mean()), 1) if not sub.empty else None)
            ord_avg_margins.append(round(float(sub["gross_margin_pct"].mean()), 1) if not sub.empty else None)
    else:
        ord_counts = [0] * len(keys)
        ord_values = [0.0] * len(keys)
        ord_paid_values = [0.0] * len(keys)
        ord_avg_scores = [None] * len(keys)
        ord_avg_margins = [None] * len(keys)

    # Project sentiment trend (proxy for project health over time)
    pn_df = get_data("SELECT created_at, sentiment_score FROM project_notes WHERE created_at IS NOT NULL")
    proj_sentiment_idx = []
    if not pn_df.empty:
        pn_df["ym"] = pd.to_datetime(pn_df["created_at"], errors="coerce").dt.to_period("M").astype(str)
        for k in keys:
            sub = pn_df[pn_df["ym"] == k]
            if not sub.empty:
                # Map compound sentiment [-1, 1] -> health-style index [0, 100]
                avg_s = float(sub["sentiment_score"].mean())
                proj_sentiment_idx.append(round(max(0.0, min(100.0, (avg_s + 1.0) * 50.0)), 1))
            else:
                proj_sentiment_idx.append(None)
    else:
        proj_sentiment_idx = [None] * len(keys)

    return {
        "months": len(keys),
        "keys": keys,
        "labels": labels,
        "series": {
            "leads": {
                "counts": lead_counts,
                "avg_scores": lead_avg_scores,
                "delta_score": _delta_info(lead_avg_scores, lower_is_better=False),
                "delta_count": _delta_info(lead_counts, lower_is_better=False),
            },
            "deals": {
                "counts": deal_counts,
                "values": deal_values,
                "won_values": deal_won_values,
                "avg_scores": deal_avg_prob,
                "delta_score": _delta_info(deal_avg_prob, lower_is_better=False),
                "delta_value": _delta_info(deal_values, lower_is_better=False),
            },
            "tickets": {
                "counts": tkt_counts,
                "open_counts": tkt_open_counts,
                "avg_scores": tkt_avg_urgency,
                "delta_score": _delta_info(tkt_avg_urgency, lower_is_better=True),
                "delta_count": _delta_info(tkt_counts, lower_is_better=True),
            },
            "projects": {
                "avg_scores": proj_sentiment_idx,
                "delta_score": _delta_info(proj_sentiment_idx, lower_is_better=False),
            },
            "orders": {
                "counts": ord_counts,
                "values": ord_values,
                "paid_values": ord_paid_values,
                "avg_scores": ord_avg_scores,
                "avg_margins": ord_avg_margins,
                "delta_score": _delta_info(ord_avg_scores, lower_is_better=False),
                "delta_value": _delta_info(ord_values, lower_is_better=False),
            },
        },
    }


def calculate_all_account_health_rows():
    """Bulk-compute health metrics for all accounts for exception management."""
    accs = get_data("SELECT id, name, industry, employee_count FROM accounts")
    if accs.empty:
        return []

    tkt = get_data("SELECT account_id, status, priority FROM tickets")
    inv = get_data("SELECT account_id, amount, status, due_date, paid_date FROM invoices")
    pn = get_data("""
        SELECT p.account_id, AVG(pn.sentiment_score) AS avg_sent
        FROM project_notes pn
        JOIN projects p ON pn.project_id = p.id
        GROUP BY p.account_id
    """)

    open_tkt_map, urgent_tkt_map = {}, {}
    if not tkt.empty:
        open_df = tkt[tkt["status"] == "Open"]
        open_tkt_map = open_df.groupby("account_id").size().to_dict()
        urgent_tkt_map = open_df[open_df["priority"].isin(["High", "Urgent"])].groupby("account_id").size().to_dict()

    overdue_map, delay_map, ltv_map = {}, {}, {}
    if not inv.empty:
        overdue_map = inv[inv["status"] == "Overdue"].groupby("account_id").size().to_dict()
        ltv_map = inv[inv["status"] == "Paid"].groupby("account_id")["amount"].sum().to_dict()
        paid = inv.dropna(subset=["paid_date", "due_date"]).copy()
        if not paid.empty:
            paid["delay"] = (pd.to_datetime(paid["paid_date"]) - pd.to_datetime(paid["due_date"])).dt.days
            delay_map = paid.groupby("account_id")["delay"].mean().to_dict()

    sent_map = dict(zip(pn["account_id"], pn["avg_sent"])) if not pn.empty else {}

    rows = []
    for _, r in accs.iterrows():
        aid = int(r["id"])
        open_t = int(open_tkt_map.get(aid, 0))
        urg_t = int(urgent_tkt_map.get(aid, 0))
        ovd = int(overdue_map.get(aid, 0))
        avg_d = float(delay_map.get(aid, 0.0))
        avg_s = float(sent_map.get(aid, 0.0)) if pd.notna(sent_map.get(aid, 0.0)) else 0.0

        churn = 12.0 + (open_t * 6.0) + (urg_t * 8.0) + (ovd * 12.0)
        if avg_d > 10:
            churn += min(20.0, avg_d * 0.6)
        if avg_s < -0.1:
            churn += abs(avg_s) * 20.0
        elif avg_s > 0.2:
            churn -= 6.0
        churn = round(max(2.0, min(95.0, churn)), 1)
        health = round(max(5.0, min(100.0, 100.0 - churn)), 1)
        conv = calculate_conversion_from_demographics(r["industry"], r["employee_count"])

        reasons = []
        if ovd > 0:
            reasons.append(f"{ovd} overdue order(s)")
        if urg_t > 0:
            reasons.append(f"{urg_t} urgent/high ticket(s)")
        elif open_t > 0:
            reasons.append(f"{open_t} open ticket(s)")
        if avg_s < -0.2:
            reasons.append("negative project sentiment")
        if avg_d > 10:
            reasons.append(f"{int(round(avg_d))}d avg pay delay")

        rows.append({
            "account_id": aid,
            "account_name": r["name"],
            "industry": r["industry"],
            "employee_count": int(r["employee_count"] or 0),
            "health_score": health,
            "churn_probability_pct": churn,
            "conversion_score": conv,
            "open_tickets": open_t,
            "urgent_tickets": urg_t,
            "overdue_orders": ovd,
            "realized_ltv": round(float(ltv_map.get(aid, 0.0)), 2),
            "avg_sentiment": round(avg_s, 2),
            "exception_reason": ", ".join(reasons) if reasons else "Healthy",
            "is_exception": health < 60.0 or churn >= 45.0,
        })
    return rows


def calculate_exceptions_summary():
    acc_rows = calculate_all_account_health_rows()
    at_risk_accounts = [a for a in acc_rows if a["is_exception"]]

    inv_df = get_data("SELECT id, status, order_score FROM invoices")
    overdue_orders = int(((inv_df["status"] == "Overdue") | (inv_df["order_score"] < 50)).sum()) if not inv_df.empty else 0

    tkt_df = get_data("SELECT id, status, priority, urgency_score FROM tickets")
    critical_tickets = int(((tkt_df["status"] == "Open") & ((tkt_df["urgency_score"] >= 75) | (tkt_df["priority"].isin(["High", "Urgent"])))).sum()) if not tkt_df.empty else 0

    deals_df = get_data("""
        SELECT d.id, d.win_probability, d.response_time_minutes, fs.name AS stage_name
        FROM deals d LEFT JOIN funnel_stages fs ON d.stage_id = fs.id
    """)
    if not deals_df.empty:
        open_d = deals_df[~deals_df["stage_name"].isin(["Closed Won", "Closed Lost"])]
        at_risk_deals = int(((open_d["win_probability"] < 50) | (open_d["response_time_minutes"] > 60)).sum())
    else:
        at_risk_deals = 0

    proj_df = get_data("SELECT id, status, health_score FROM projects")
    at_risk_projects = int(((proj_df["status"] == "At Risk") | (proj_df["health_score"] < 55)).sum()) if not proj_df.empty else 0

    lead_df = get_data("SELECT id, lead_score FROM marketing_leads")
    low_leads = int((lead_df["lead_score"] < 60).sum()) if not lead_df.empty else 0

    return {
        "at_risk_accounts": len(at_risk_accounts),
        "overdue_orders": overdue_orders,
        "critical_tickets": critical_tickets,
        "at_risk_deals": at_risk_deals,
        "at_risk_projects": at_risk_projects,
        "low_score_leads": low_leads,
        "total_exceptions": len(at_risk_accounts) + overdue_orders + critical_tickets + at_risk_deals + at_risk_projects + low_leads,
    }
