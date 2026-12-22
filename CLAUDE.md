# Budgeting App

Personal budgeting app with a Django REST Framework backend and Next.js 15 frontend. SQLite in dev. JWT auth throughout.

## Architecture

```
budgeting-app/
├── backend/      Django 5.1 + DRF, Python 3.13, SQLite
└── frontend/     Next.js 15, TypeScript, Tailwind, shadcn/ui, i18next (English + Polish, see frontend/CLAUDE.md)
```

## Dev Setup

Two terminals required — backend and frontend run independently.

**Backend** (Terminal 1):
```bash
cd backend
source venv/bin/activate
python manage.py runserver 8100     # http://localhost:8100
```

**Frontend** (Terminal 2):
```bash
cd frontend
npm run dev                          # http://localhost:3100 (port set in package.json)
```

After migrations or model changes:
```bash
cd backend && source venv/bin/activate
python manage.py makemigrations
python manage.py migrate
```

URLs:
- Frontend: http://localhost:3100
- API: http://localhost:8100/api/wallets/
- Admin: http://localhost:8100/admin

Ports chosen (8100 backend / 3100 frontend) to avoid colliding with other local projects on 8000/3000. Backend port is a runserver arg; frontend port is baked into the `dev`/`start` scripts. Override either via `.env` (`NEXT_PUBLIC_API_URL`, `CORS_ALLOWED_ORIGINS`).

## Data Model

```
User
 ├── Wallet (many)           — balance is computed (initial_value + sum of transactions)
 │    └── Transaction (many) — positive = income, negative = expense
 ├── TransactionCategory (many) — per-user, not per-wallet
 └── UserTransactionTag (many)  — per-user, not per-wallet
```

All primary keys are UUIDs.

### Amount Convention

**Positive = income, negative = expense.** This is enforced everywhere — in models, serializers, and frontend display. Never use a separate `transaction_type` field.

### Categories & Tags

- User-scoped (shared across wallets), NOT wallet-scoped
- Default categories are auto-copied to each new user via Django signal in `wallets/signals.py`
- Category "delete" is a soft delete (`is_archived=True`); tags are hard deleted
- Both support `is_visible` toggle: hidden items are excluded from dropdowns but remain on existing transactions

### Wallet Balance

Balance is **never stored**. It is computed on every serialization:
```python
balance = initial_value + sum(transaction.amount for all transactions)
```

### Wallet Deletion

`DELETE /api/wallets/{wallet_id}/` is a soft delete — sets `is_archived=True`, transactions are preserved. The wallet list excludes archived wallets; the wallet detail endpoint still returns them (so a direct link to an archived wallet keeps working).

### Catch-up entry and expected refunds

The wallet page (`/wallet/{id}`) is where the user logs and reviews. Its entry line is the fast way to log many days: one line per transaction, `<amount> <category> <note> #tags !` (parser in `frontend/lib/quickEntry.ts`; category by typed prefix, else the user's learned text rules, same whole-word matching as import). The date stays after each save. The page opens on the day after the wallet's `last_transaction_date` (newest transaction up to now, on the wallet serializer). The old `/wallet/{id}/catch-up` URL redirects to the wallet page. On phones the entry line is hidden. A round + button opens Quick add (`frontend/components/QuickAddSheet.tsx`): day chips, a keypad, the most used notes of the last 90 days as place chips, categories ordered by use, the same text rules, and a banner with Undo after each save.

A transaction can carry money the user expects back: `refund_expected` and `refund_received` (decimals, default 0). It is open while `refund_received < refund_expected`; "not coming" closes it by setting `refund_expected = refund_received`. Money that comes back is logged as its own income transaction (same category), and the original's `refund_received` goes up.

Wallets are the user's own choice. Do not tie them to banks or add per-bank reconciliation.

### Savings Goals

- Per-wallet financial planning targets (e.g., "Wedding €500 by May 25")
- System calculates required monthly savings rate across all active goals
- Status: active, completed, missed (missed if target_date < today)
- No allocation mechanics — goals are forecasts, not fund reservations

## API Overview

All endpoints require JWT auth (`Authorization: Bearer <token>`). Access tokens live 60 min, refresh tokens 30 days, with rotation on (`SIMPLE_JWT` in `backend/config/settings.py`).

```
GET/POST   /api/wallets/
GET/PATCH/DELETE  /api/wallets/{wallet_id}/            (DELETE = archive, see below)
GET/POST   /api/wallets/{wallet_id}/transactions/?month=M&year=Y   (or date_from=&date_to=, unpaginated; awaiting_refund=true / uncategorized=true drop the month default)
GET/PATCH/DELETE  /api/wallets/{wallet_id}/transactions/{id}/
GET/PATCH/DELETE  /api/transactions/{id}/
GET        /api/wallets/{wallet_id}/export/            (CSV download; optional month=, year=, date_from=, date_to=)
GET/POST   /api/wallets/categories/
GET/PATCH/DELETE  /api/wallets/categories/{id}/
GET/POST   /api/wallets/tags/
GET/PATCH/DELETE  /api/wallets/tags/{id}/
GET/POST   /api/wallets/{wallet_id}/goals/
GET/PATCH/DELETE  /api/wallets/{wallet_id}/goals/{goal_id}/
GET        /api/wallets/{wallet_id}/goals/summary/?month=M&year=Y
POST       /api/wallets/{wallet_id}/import/parse/
POST       /api/wallets/{wallet_id}/import/categorize/   (AI category suggestions, optional)
POST       /api/wallets/{wallet_id}/import/execute/
GET/POST   /api/wallets/import-rules/                    (learned rules: keyword or old category → category)
GET/PATCH/DELETE  /api/wallets/import-rules/{id}/
POST       /api/wallets/import-rules/apply/              ("apply to similar": recategorize existing txns + remember)
POST       /api/ai/chat/         (money assistant: {messages, wallet_id?} -> {reply, usage_warning})
GET        /api/ai/quota/
POST       /api/token/           (login)
POST       /api/token/refresh/
# POST     /api/register/         ⚠️ NOT IMPLEMENTED — planned (Auth batch). Create users via `createsuperuser`.
```

## CSV Import

Two-step flow (plus an optional AI step):
1. **Parse** (`/import/parse/`) — upload CSV, get columns + sample rows + unique values + date-format detection (`date_format`, `date_format_ambiguous`, and per-column `date_formats: {col: {format, ambiguous}}`)
2. **Categorize** (`/import/categorize/`, optional) — AI suggests a category per **unique** row description for rows that lack a matching mapped category. Returns `{suggestions: [{key, signature, count, category_id, category_name}], usage_warning, quota_exceeded}`.
3. **Execute** (`/import/execute/`) — supply column mapping + amount config + optional filters + optional `date_format` + optional `date_from`/`date_to`. Optionally include `ai_categories` ({normalized_signature: category_id}) to apply the reviewed AI suggestions.

Business logic lives in `backend/wallets/services.py` (`GenericCSVImportService`).

**Duplicate detection:** same wallet + date + amount + note, compared against a **snapshot taken before the import loop**. Rows created by the current import are not in the snapshot, so a file legitimately containing N identical rows imports all N; re-running the same file still skips everything. Rows with no mapped note are stored (and deduped) as `"Imported transaction"`.

**Date formats:** execute accepts `date_format` = `auto` (default) | `DMY` | `MDY` | `YMD`. `auto` pre-scans the entire mapped date column: any value with a day-position >12 settles the order for the whole file, a 4-digit leading component means year-first, and a file that proves nothing (or contradicts itself) falls back to `DMY` (EU user). Parsing is then **strict** to the resolved order — a day-first file never silently re-reads a row as month-first. The only always-accepted exception is an unambiguous 4-digit year-first date (`2024-01-15`), since a leading 4-digit year cannot be a day or month. Two-digit years (`15.01.24`) follow the resolved order. Rows fitting neither raise a normal per-row import error. A timestamp with an explicit offset (`2025-04-30T22:22:12+00:00`, the old app's export) is converted to `LOCAL_TIME_ZONE` (setting, default `Europe/Warsaw`) before its day is taken, so an entry made just after midnight keeps its local day. Amounts are rounded to 2 decimals when read, so exports with 8 decimals still dedup on a re-run.

**Date range:** execute accepts optional `date_from` / `date_to` (ISO date strings, inclusive, either or both). The bound is checked against each row's PARSED date (after `date_format` resolution), not the raw CSV string, so it works the same regardless of the file's date order. Rows outside the range are skipped — not an error, not counted as a duplicate — and counted in `stats.skipped_date_range`. This is separate from the `filters` list (which matches raw unparsed column values).

**Category matching on import** is case-insensitive (`name__iexact`), so a CSV saying "groceries" reuses the existing "Groceries" instead of creating a near-duplicate.

**AI provider:** Claude through the `anthropic` SDK (`AnthropicAdapter` in `wallets/ai.py`). Credentials come from `ant auth login` or `ANTHROPIC_API_KEY`. Model and effort are settings (`AI_MODEL`, default `claude-haiku-5-5`; `AI_EFFORT`, default `low`). `AI_PROVIDER=openai` switches back to OpenAI.

**AI auto-categorization:** constrained to the user's existing visible categories (never invents new ones). Each row's signature is built from all descriptive columns **except the mapped date and amount** (so identical merchants dedup regardless of date/amount). Batched via `wallets.ai.categorize_signatures()`; quota exhaustion mid-import is non-fatal (remaining rows left uncategorized). When `ai_categories` is passed, execute does **not** auto-create categories from the mapped column (unmatched mapped values fall through to the AI suggestion); the legacy path (no `ai_categories`) still auto-creates.

**Signatures and groups:** a row's signature joins its columns with ` | `, leaving out the mapped date and amount and any column with one value in every row (wallet, currency, author). Review groups come in two kinds. `source_category`: the file has its own category column (another app's export) and the value matches no existing category, so all rows with that value form one group (`key` = `category:<value>`, with a few `examples` from the note/tags). `text`: every other row, grouped by identical signature. A full history export therefore needs one decision per old category, not per row.

**Learned category rules (`ImportCategoryRule`):** a user-taught mapping with `match_on` = `text` (keyword found in the row text as **whole words**, case-insensitive, after `|` and repeated whitespace fold to one space; "dom" does not match "domestos"; longest keyword wins) or `source_category` (keyword equals the file's own category value). Rules apply **before** the LLM is called, so a merchant or old category taught once is free and instant on every later import. Suggested keywords come from the mapped note and tags columns (`services.suggest_keyword()`, at most 3 leading words). Execute's `rules` param (list of `{keyword, category_id, match_on}`) upserts them. Resolution order in AI mode: matching mapped value → (old-category rows) text rule → this import's choice for the group → old-category rule; (other rows) exact-signature `ai_categories` override → text rule → Uncategorized. The AI prompt also gets `services.learning_context()`: the user's rules and most frequent note → category pairs, so suggestions follow the user's habits. Outside import, `POST /api/wallets/import-rules/apply/` (`{category_id, keyword | note, include_categorized, dry_run, remember}`) gives a category to existing transactions whose note matches, by default only uncategorized ones, and saves the keyword as a rule; the frontend offers it after an edit changes a transaction's category. Rules are listed and edited in Settings → Rules.

## Money Assistant

"Ask AI" in the top bar of the dashboard and the wallet page opens a chat panel (`frontend/components/AIAssistant.tsx`). `POST /api/ai/chat/` gets the chat history from the browser (kept in `sessionStorage`, up to 20 turns) and sends Claude a plain-text summary of the user's money as the system prompt: 12 months of totals, spending per category, frequent notes of the last 90 days, the largest expenses, budgets, goals, money expected back (`wallets/insights.py`, `build_context()`). The wallet page limits the summary to that wallet. Transfers between own wallets are not counted as income or spending. No tools and no streaming: one request per question. Settings: `AI_CHAT_MODEL` (default `claude-sonnet-5-5`, with server-side refusal fallback on) and `AI_CHAT_EFFORT` (default `medium`). Usage counts toward the monthly token quota as feature `chat`.

## Data Storage & Backups

The SQLite DB lives outside the repo at `~/.budgeting-app/db.sqlite3`, set via `DATABASE_URL` in `backend/.env` (default falls back to `backend/db.sqlite3` if unset). Two management commands, both write under `~/.budgeting-app/`:
- `python manage.py backup_db` — sqlite3 online-backup copy to `~/.budgeting-app/backups/`, prunes anything older than 30 days (keeps at least 5)
- `python manage.py export_all` — human-readable per-entity CSV dump to `~/.budgeting-app/exports/`

On the home PC, cron runs `backup_db` nightly. A launchd agent on the Mac (`scripts/pull-pc-backups.sh`, installed via `scripts/install-pull-backups-agent.sh`) copies the backups to `~/.budgeting-app/pc-backups/` every morning, checks the newest one and notifies on failure. Full self-host setup/restore steps: see `RUNBOOK.md`.

## Currencies

Supported: `usd`, `eur`, `gbp`, `pln`. A transaction's currency must match its wallet's currency (enforced in `TransactionSerializer.validate()`).

## Backlog

All open work (next features, later items, UI polish, ideas) is in `BACKLOG.md`. Add new ideas there, not in other files.
