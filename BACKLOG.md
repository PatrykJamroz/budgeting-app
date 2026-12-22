# Backlog

This is the single list of open work for the app. It replaces `ROADMAP.md`, `PRODUCTION_CHECKLIST.md` and the old planning notes. How the app works today is in `CLAUDE.md`. How to deploy and restore is in `RUNBOOK.md`.

Context: one user, self-hosted on the home mini PC, reached over the LAN. If an item only matters when the app faces the internet, it is marked "public only".

Each item has a priority (1 is highest) and a size (S, M, L).

## Next up

### 1. AI screenshot, photo and PDF import (priority 1, size L)

The user adds screenshots of a banking app, photos of receipts, or a PDF bank statement (some banks only offer PDF export, not CSV). Claude reads them, the app fills the transaction rows, and the user confirms. Batch is supported. This replaces the older "AI Receipt Scan" item.

Design:
- Scan endpoint `POST /api/wallets/{id}/scan/` takes one file — an image or a PDF — and returns a list of rows, because one screenshot or statement page can hold many transactions. Each row has date, signed amount, note, currency, category suggestion and flags.
- PDFs go to Claude as a native `document` content block (base64, up to 100 pages), not rendered to images first — Claude reads the text and table layout directly. A multi-page statement may return far more rows than a screenshot, so the row cap and `max_tokens` for this feature are higher than for images.
- The browser sends one request per file, three at a time. Progress and failures are then per file, and no request gets near the 300 s timeout.
- The browser shrinks each photo to a JPEG of at most 1568 px on the long edge before upload. That is about 300 to 500 KB, and Claude resizes larger images anyway. PDFs upload as-is (no client-side resizing).
- The reply uses structured output (a reply that must match a fixed JSON shape), not regex parsing. The `AnthropicAdapter` in `backend/wallets/ai.py` must accept message content as a list of blocks so it can carry images and PDF documents.
- The prompt gets today's date, so "Yesterday" resolves. It says that dates are day-first, that amounts can use decimal commas, that expenses are negative, and that balances and account numbers must be ignored.
- Category: if a learned `ImportCategoryRule` matches, the server uses it. If not, the server uses the model's category, but only when it is one of the user's visible categories. The server also flags each row that has another currency than the wallet.
- Model: add a `receipt_scan` entry to `AI_MODELS`. Start with Haiku and compare with Sonnet on real screenshots. The `receipt_scan` feature name already exists in `FEATURE_CHOICES`.
- Cost: about 2,000 input tokens per image. The default quota of 500,000 tokens a month covers about 200 images. If that is too low, raise the quota.
- Review UI: a "Scan" button next to "Import CSV" on the wallet page. Input by file picker, drag and drop, paste, or phone camera (a file input with `capture` works over plain http on the LAN). Accepts images and `.pdf`. Results show as an editable table with a select box, date, note, amount, category and a thumbnail of the source (a generic PDF icon when the source is a PDF, not a page render). Low-confidence and wrong-currency rows are highlighted. A single receipt or statement uses the same table.
- Save: `POST /api/wallets/{id}/transactions/bulk/` creates all selected rows in one database transaction with the `TransactionSerializer` rules. It returns errors per row. It also saves category corrections as rules, like the CSV import.
- Duplicates: if the wallet has the same date and amount, flag the row as a possible duplicate and leave it unselected. Do the same for an earlier row in the batch. Screenshots often overlap. Bank text on screen rarely equals the stored note, so the CSV rule (date, amount and note) does not fit here.
- Privacy: do not store the images or PDFs. They stay in memory, go to Anthropic and are dropped, because screenshots and statements show account numbers and balances.

Phases:
1. Scan endpoint and tests that mock the AI, like the existing tests. Image and PDF input both land here since they share the same endpoint and output shape.
2. Bulk save endpoint.
3. Scan dialog.
4. Duplicates, rule learning, polish, and updates to `CLAUDE.md`.

To tune the prompt we need about ten real screenshots (Revolut and PKO BP app screens, plus a few receipts and a PDF statement or two) with account details blurred. Before phase 1, make sure that the machine running the backend has Anthropic credentials (`ant auth login` or `ANTHROPIC_API_KEY`) for local scan tests.

Open decisions: whether to store images later, and whether a single receipt needs a prefilled `TransactionDialog` instead of the table (current plan: no).

### 2. Import the gap since the history file (priority 1, size S, chore)

The history import covers 2022-01 to 2026-08-08. The months since then must come in through the bank CSV imports (Revolut and PKO BP). The wallet starting value is not confirmed yet. Both come from the 2026-12-17 review. No one reviewed them after that date.

### 3. Date-range limit on import (priority 1, size S)

The user sometimes has one file — a CSV export or a bank PDF statement — that covers more history than they want to bring in right now, and wants to explicitly say "only import from this date" or "only this range," rather than hand-deselecting rows.

- CSV: add `date_from` / `date_to` to `CSVExecuteSerializer` (`backend/wallets/serializers.py`) and the execute view (`backend/wallets/views.py`), separate from the existing raw-string `filters` (`FilterRuleSerializer`), which only does equals/contains on unparsed CSV columns and runs before the date is parsed. The range check belongs in `GenericCSVImportService._import_row` (`backend/wallets/services.py`) after the row's date is parsed, since that is the first point a comparable `date` object exists — rows outside the range are counted like the existing `skipped_filtered` stat, not treated as errors. The parse/preview step should also report how many rows fall outside a selected range, before execute runs.
- AI scan (item 1): the scan endpoint accepts an optional `date_from`/`date_to` too. Both prompt Claude with the range (so it does not spend output on rows outside it, useful on a long multi-page PDF statement) and filter the structured rows again after the reply, since a model instruction is not a guarantee.
- Frontend: an optional "Only import between ___ and ___" range on the CSV import wizard's mapping/execute step, and on the scan dialog (item 1). Defaults to off (full file).

### 4. AI budget recommendations (priority 2, size M)

After 2 to 3 months of history, suggest budget limits, for example "You spend about 280 a month on dining. Set that as your budget?"
- Backend: `GET /api/wallets/{id}/budgets/recommendations/` computes the 3-month average per category and asks Claude for a one-line reason each.
- Frontend: dismissible cards at the bottom of `BudgetPanel` with a one-click "Set this limit".
- Files: `wallets/views.py`, `wallets/urls.py`, `wallets/ai.py`, `frontend/components/BudgetPanel.tsx`, `frontend/api/budgets.ts`.

### 5. AI financial tips and a deeper assistant (priority 3, size M)

The money assistant chat exists (see `CLAUDE.md`, "Money Assistant"). It sends a fixed summary and has no tools. Open items:
- Proactive tips as dismissible cards on the dashboard.
- Tools for questions the summary cannot answer, for example one transaction search or a period older than 12 months.
- Streaming, if answers feel slow.

### 6. Bank CSV presets (priority 3, size S)

Auto-fill the column mapping for PKO, mBank, ING and Santander. Revolut and PKO BP already import well after the parser changes of 2026-07.

## Later

### Auth and account management (priority 3, size M)

Login with username or email, email verification, password reset, and account deletion. `POST /api/register/` does not exist. Users are made with `createsuperuser`.
- Backend: a custom authentication backend (`backend/auth_backends.py`), `POST /api/register/`, `POST /api/password-reset/` and `.../confirm/`, `DELETE /api/account/`.
- Frontend: register page, "Forgot password" flow, account deletion in settings.

### Feature flags (priority 2, size S)

A `FeatureFlag(name, is_enabled, description)` model managed in Django admin, `GET /api/feature-flags/`, and a `useFeatureFlag('name')` hook in the frontend.

### Production readiness (public only, priority 5, size L)

If the app leaves the home LAN, these items apply. Already done for the home deployment: the app reads secrets, `DEBUG`, `ALLOWED_HOSTS` and CORS from `.env`. The frontend has no API address built in. Gunicorn runs under systemd. Database backups run every night.

Open items:
- HTTPS everywhere, HSTS, and `SECURE_SSL_REDIRECT`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE` (see the Tailscale or Caddy note in `RUNBOOK.md`).
- Tokens now live in `localStorage`, which XSS (script injection) can read. Move them to httpOnly, secure cookies. This changes both backend and frontend.
- Move from SQLite to PostgreSQL. This is one `DATABASE_URL` change plus the backup commands, which only handle SQLite.
- Rate limiting on `/api/token/` and later on `/api/register/`.
- Content Security Policy headers, `python manage.py check --deploy`, `pip-audit` and `npm audit`.
- Reverse proxy (Nginx) and static files that Django does not serve itself.
- Limits on amounts, and permission tests (a user cannot read another user's wallet).
- Sentry for errors, structured logs, uptime monitoring, failed-login alerts.
- GDPR: add privacy policy and terms pages, an export endpoint `GET /api/account/export/` that returns all user data, and account deletion. If third-party analytics are added, add cookie consent.
- Optional audit log of transaction creation and deletion.

## UI polish (deferred)

The user will run `/design` after the business logic settles. These findings are from the 2026-12-17 review. No one reviewed them after that date:
- Dates show as US M/D/YYYY.
- The dashboard monthly trend skips empty months.
- A failed dashboard load shows "No wallets".
- `frontend/__tests__` has no test runner installed.

## Ideas

- Weekly email digest for over-budget alerts (the in-app alert exists, the digest was never built).
- Open Banking sync (Plaid or similar).
- A wallet that holds several currencies natively, beyond exchange rates.
- Shared wallets for several users.
- Native app or PWA.

## Built (reference only)

For behavior and API details, read `CLAUDE.md`. For history, read `git log`.

- Signed amounts, user-scoped categories and tags with icons, colors and visibility, default categories on signup.
- Generic CSV import with strict date formats, duplicate snapshot, AI categorization, learned rules, history-export support. CSV export and a full CSV dump (`export_all`).
- Dashboards: main dashboard, per-wallet metrics, currency symbols, preferred display currency with Frankfurter exchange rates.
- Recurring transactions, wallet-to-wallet transfers, savings goals, per-category monthly budgets with over-budget alerts.
- Search, filters, infinite scroll, custom date ranges.
- One wallet page to log and review: a quick entry line on a day that stays after each save, a day-grouped list, a calendar, money expected back and entries without a category. A phone Quick add screen. Expected refunds on transactions.
- LLM layer with Claude as the default provider, per-user monthly token quota, usage log, and AI category suggestion in the transaction dialog.
- Money assistant: an "Ask AI" chat panel on the dashboard and wallet pages.
- Self-host: `.env` settings, health endpoint, auto-deploy from `main` every 5 minutes, nightly backups copied to the Mac, soft-delete for wallets.
