"""AI money assistant: a chat that answers questions about the user's wallets.

The model gets no tools. Instead, `build_context()` writes a compact plain-text
summary of the user's money (monthly totals, categories, frequent places,
budgets, goals, money expected back), and the chat sends it as the system
prompt with every question. A summary of a few thousand tokens covers years of
history, so one request answers most questions ("where does my money go",
"how do I save more", "compare this month to last").

Transfers between the user's own wallets (`transfer_ref` set) are left out of
income and spending, because they move money without earning or spending it.
"""

import datetime
from collections import defaultdict
from decimal import Decimal

from dateutil.relativedelta import relativedelta
from django.db.models import Count, F, Q, Sum
from django.db.models.functions import TruncMonth
from django.utils import timezone

from .models import (
    BudgetMonthOverride,
    BudgetRule,
    SavingsGoal,
    Transaction,
    Wallet,
)

HISTORY_MONTHS = 12      # months of monthly totals and category history
TOP_CATEGORIES = 15      # spending categories listed per wallet
TOP_PLACES = 15          # frequent notes (merchants) over the last 90 days
MAX_MESSAGES = 20        # chat turns kept per request (user + assistant)
MAX_MESSAGE_CHARS = 2000


def _fmt(value) -> str:
    """1234.5 -> '1,234.50' (no currency, the wallet line names it)."""
    return f"{Decimal(value or 0):,.2f}"


def _month_key(d) -> str:
    return d.strftime("%Y-%m")


def build_context(user, wallet: Wallet | None = None, today: datetime.date | None = None) -> str:
    """Plain-text summary of the user's finances for the model.

    With `wallet`, only that wallet is described. Without it, every
    non-archived wallet is.
    """
    today = today or timezone.localdate()
    if wallet is not None:
        wallets = [wallet]
    else:
        wallets = list(Wallet.objects.filter(user=user, is_archived=False).order_by("name"))

    lines = [f"Today is {today.isoformat()} ({today.strftime('%A')})."]
    if not wallets:
        lines.append("The user has no wallets yet.")
        return "\n".join(lines)

    for w in wallets:
        lines.append("")
        lines.extend(_wallet_section(w, today))
    return "\n".join(lines)


def _wallet_section(wallet: Wallet, today: datetime.date) -> list[str]:
    cur = wallet.currency.upper()
    txns = Transaction.objects.filter(wallet=wallet)
    real = txns.filter(transfer_ref__isnull=True)  # leave own-wallet transfers out

    total = txns.aggregate(s=Sum("amount"))["s"] or Decimal("0")
    balance = wallet.initial_value + total
    count = txns.count()
    first = txns.order_by("date").values_list("date", flat=True).first()
    last = txns.order_by("-date").values_list("date", flat=True).first()

    out = [f"## Wallet \"{wallet.name}\" ({cur})"]
    out.append(f"Balance now: {_fmt(balance)} {cur}. Transactions: {count}.")
    if first and last:
        out.append(
            f"History from {first.date().isoformat()} to {last.date().isoformat()}."
        )
    if count == 0:
        out.append("No transactions yet.")
        return out

    month_start = today.replace(day=1)
    since = month_start - relativedelta(months=HISTORY_MONTHS - 1)

    # Monthly income, spending and net, oldest first. Empty months are listed
    # too, so the model does not mistake a gap for a missing month of data.
    monthly = {
        _month_key(row["m"]): row
        for row in real.filter(date__date__gte=since)
        .annotate(m=TruncMonth("date"))
        .values("m")
        .annotate(
            income=Sum("amount", filter=Q(amount__gt=0)),
            spent=Sum("amount", filter=Q(amount__lt=0)),
        )
    }
    out.append("")
    out.append(f"Monthly totals, last {HISTORY_MONTHS} months (income / spending / net):")
    m = since
    while m <= month_start:
        row = monthly.get(_month_key(m), {})
        inc = row.get("income") or Decimal("0")
        sp = -(row.get("spent") or Decimal("0"))
        note = " (month in progress)" if m == month_start else ""
        out.append(f"- {_month_key(m)}: {_fmt(inc)} / {_fmt(sp)} / {_fmt(inc - sp)}{note}")
        m += relativedelta(months=1)

    # Spending per category: this month, last month, and the monthly average
    # of the last complete months.
    prev_start = month_start - relativedelta(months=1)
    avg_months = 6
    avg_since = month_start - relativedelta(months=avg_months)
    per_cat: dict[str, dict] = defaultdict(lambda: {"this": Decimal(0), "prev": Decimal(0), "avg": Decimal(0)})
    for row in (
        real.filter(amount__lt=0, date__date__gte=avg_since)
        .annotate(m=TruncMonth("date"), cat=F("category__name"))
        .values("m", "cat")
        .annotate(s=Sum("amount"))
    ):
        name = row["cat"] or "Uncategorized"
        spent = -row["s"]
        mdate = row["m"].date() if isinstance(row["m"], datetime.datetime) else row["m"]
        if mdate == month_start:
            per_cat[name]["this"] += spent
        else:
            per_cat[name]["avg"] += spent / avg_months
            if mdate == prev_start:
                per_cat[name]["prev"] += spent
    if per_cat:
        ranked = sorted(per_cat.items(), key=lambda kv: kv[1]["avg"] + kv[1]["this"], reverse=True)
        out.append("")
        out.append(
            f"Spending by category (this month so far / last month / "
            f"monthly average of the {avg_months} months before this one):"
        )
        for name, v in ranked[:TOP_CATEGORIES]:
            out.append(f"- {name}: {_fmt(v['this'])} / {_fmt(v['prev'])} / {_fmt(v['avg'])}")
        if len(ranked) > TOP_CATEGORIES:
            out.append(f"- ({len(ranked) - TOP_CATEGORIES} smaller categories not listed)")

    income_cats = (
        real.filter(amount__gt=0, date__date__gte=avg_since)
        .values("category__name")
        .annotate(s=Sum("amount"))
        .order_by("-s")[:5]
    )
    if income_cats:
        out.append("")
        out.append(f"Income sources, last {avg_months} months plus this month (total):")
        for row in income_cats:
            out.append(f"- {row['category__name'] or 'Uncategorized'}: {_fmt(row['s'])}")

    # Frequent places: the note is where the user writes the merchant.
    places = (
        real.filter(amount__lt=0, date__date__gte=today - datetime.timedelta(days=90))
        .values("note", "category__name")
        .annotate(n=Count("id"), s=Sum("amount"))
        .order_by("s")[:TOP_PLACES]
    )
    if places:
        out.append("")
        out.append("Biggest spending by note, last 90 days (note [category]: times, total):")
        for row in places:
            out.append(
                f"- {row['note']} [{row['category__name'] or 'Uncategorized'}]: "
                f"{row['n']}x, {_fmt(-row['s'])}"
            )

    biggest = real.filter(amount__lt=0, date__date__gte=prev_start).order_by("amount")[:5]
    if biggest:
        out.append("")
        out.append("Largest single expenses since last month began:")
        for t in biggest.select_related("category"):
            cat = t.category.name if t.category else "Uncategorized"
            out.append(f"- {t.date.date().isoformat()} {t.note} [{cat}]: {_fmt(-t.amount)}")

    out.extend(_budget_lines(wallet, real, month_start))
    out.extend(_goal_lines(wallet, today, cur))

    refunds = txns.filter(refund_received__lt=F("refund_expected")).aggregate(
        n=Count("id"), s=Sum(F("refund_expected") - F("refund_received"))
    )
    if refunds["n"]:
        out.append("")
        out.append(
            f"Money expected back (not received yet): {_fmt(refunds['s'])} {cur} "
            f"across {refunds['n']} transactions."
        )

    uncategorized = real.filter(category__isnull=True).count()
    if uncategorized:
        out.append(f"Transactions without a category: {uncategorized}.")
    return out


def _budget_lines(wallet: Wallet, real, month_start: datetime.date) -> list[str]:
    rules = (
        BudgetRule.objects.filter(wallet=wallet, start_date__lte=month_start, category__isnull=False)
        .filter(Q(end_date__isnull=True) | Q(end_date__gte=month_start))
        .select_related("category")
    )
    if not rules:
        return []
    overrides = {
        o.category_id: o.amount
        for o in BudgetMonthOverride.objects.filter(
            wallet=wallet, year=month_start.year, month=month_start.month
        )
    }
    spent = {
        row["category_id"]: -row["s"]
        for row in real.filter(
            amount__lt=0, date__year=month_start.year, date__month=month_start.month
        ).values("category_id").annotate(s=Sum("amount"))
    }
    out = ["", "Monthly budgets this month (spent / limit):"]
    for r in rules:
        limit = overrides.get(r.category_id, r.amount)
        s = spent.get(r.category_id, Decimal(0))
        flag = " OVER" if s > limit else ""
        out.append(f"- {r.category.name}: {_fmt(s)} / {_fmt(limit)}{flag}")
    return out


def _goal_lines(wallet: Wallet, today: datetime.date, cur: str) -> list[str]:
    goals = SavingsGoal.objects.filter(wallet=wallet, status="active")
    if not goals:
        return []
    out = ["", "Active savings goals (forecasts, no money is set aside):"]
    for g in goals:
        months = max(
            1, (g.target_date.year - today.year) * 12 + g.target_date.month - today.month
        )
        out.append(
            f"- {g.name}: {_fmt(g.target_amount)} {cur} by {g.target_date.isoformat()} "
            f"(about {_fmt(g.target_amount / months)} a month)"
        )
    return out


SYSTEM_PROMPT = """You are the money assistant inside the user's personal budgeting app. \
You answer questions about their wallets, spending and saving, using only the data below.

Rules:
- Base every number on the data. If the data cannot answer, say what is missing. Never invent transactions.
- Amounts: positive is income, negative is spending; the data already shows spending as positive totals.
- Name concrete categories, places and amounts. For saving advice, give two to four specific, realistic \
steps with the monthly amount each could save, based on their real spending.
- The app has no bank sync. The user logs entries by hand (entry line, phone Quick add) or imports bank CSV \
files. If data looks missing or uncategorized, suggest those, not a sync.
- The current month is not finished: do not compare it to full months without saying so.
- Keep answers short: at most about 150 words unless the user asks for detail. Use plain sentences and \
short "- " lists. No tables, no headings, no bold.
- Answer in the language the user writes in.

The user's data:
"""


def build_messages(context: str, chat: list[dict]) -> list[dict]:
    return [{"role": "system", "content": SYSTEM_PROMPT + context}] + [
        {"role": m["role"], "content": m["content"]} for m in chat
    ]


def validate_chat(raw) -> tuple[list[dict] | None, str | None]:
    """Check the chat history the browser sends. Returns (messages, error)."""
    if not isinstance(raw, list) or not raw:
        return None, "messages must be a non-empty list."
    chat = raw[-MAX_MESSAGES:]
    # Trimming can leave an assistant turn first; the API needs a user turn first.
    while chat and isinstance(chat[0], dict) and chat[0].get("role") == "assistant":
        chat = chat[1:]
    cleaned = []
    for i, m in enumerate(chat):
        if not isinstance(m, dict):
            return None, "Each message must be an object."
        role, content = m.get("role"), m.get("content")
        if role not in ("user", "assistant"):
            return None, "role must be 'user' or 'assistant'."
        if not isinstance(content, str) or not content.strip():
            return None, "content must be a non-empty string."
        if len(content) > MAX_MESSAGE_CHARS * (4 if role == "assistant" else 1):
            return None, f"A message is longer than {MAX_MESSAGE_CHARS} characters."
        expected = "user" if i % 2 == 0 else "assistant"
        if role != expected:
            return None, "Messages must alternate, starting and ending with the user."
        cleaned.append({"role": role, "content": content.strip()})
    if not cleaned or cleaned[-1]["role"] != "user":
        return None, "The last message must come from the user."
    return cleaned, None
