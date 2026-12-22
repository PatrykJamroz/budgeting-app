export type Currency = 'usd' | 'eur' | 'gbp' | 'pln';

export interface User {
    id: number;
    username: string;
}

export interface Wallet {
    id: string;
    name: string;
    user: number;
    initial_value: number;
    currency: Currency;
    balance: number;
    /** YYYY-MM-DD of the newest transaction up to today, or null. */
    last_transaction_date: string | null;
}

export interface Category {
    id: string;
    name: string;
    icon: string;           // Lucide icon name, e.g., 'shopping-cart'
    color: string;          // Hex color, e.g., '#F97316'
    is_visible: boolean;    // Visibility toggle
    is_archived: boolean;
    // Only computed on the category list/detail endpoints, which annotate it.
    // null when the category comes back nested (inside a transaction, budget
    // rule, import rule) or straight out of a POST response.
    transaction_count: number | null;
}

export interface Tag {
    id: string;
    name: string;
    icon: string;           // Lucide icon name
    color: string;          // Hex color
    is_visible: boolean;    // Visibility toggle
    // See Category.transaction_count — annotation-only, null when nested or
    // returned from a POST.
    transaction_count: number | null;
}

export interface Transaction {
    id: string;
    note: string;
    amount: number;  // Positive for income, negative for expenses
    currency: Currency;
    date: string;
    category: Category | null;
    tags: Tag[];
    transfer_ref: string | null;
    peer_wallet: { id: string; name: string; currency: Currency } | null;
    /** Money expected back (a return, a shared bill). Decimal string from the API. */
    refund_expected: string;
    /** Money already back. Open while refund_received < refund_expected. */
    refund_received: string;
}

// Form data types for creating/updating
export interface TransactionFormData {
    note: string;
    amount: number;  // Positive for income, negative for expenses
    currency: Currency;
    date: string;
    category: string | null;
    tag_ids: string[];
}

export interface WalletFormData {
    name: string;
    initial_value: number;
    currency: Currency;
}

export interface CategoryFormData {
    name: string;
    icon?: string;
    color?: string;
    is_visible?: boolean;
}

export interface TagFormData {
    name: string;
    icon?: string;
    color?: string;
    is_visible?: boolean;
}

// CSV Import types
export interface CSVParseResponse {
    success: boolean;
    columns: string[];
    sample_rows: Record<string, string>[];
    total_rows: number;
    unique_values: Record<string, string[]>;
    date_format: DateFormat;
    date_format_ambiguous: boolean;
    date_formats: Record<string, { format: DateFormat; ambiguous: boolean }>;
    error?: string;
}

export type DateFormat = 'DMY' | 'MDY' | 'YMD';
export type DateFormatOption = 'auto' | DateFormat;

export interface CSVColumnMapping {
    amount: string;
    date: string;
    note?: string[];
    category?: string;
    tags?: string;
    type?: string;
    currency?: string;
}

export type AmountMode = 'signed' | 'type_column' | 'always_expense' | 'always_income';

export interface AmountConfig {
    mode: AmountMode;
    income_value?: string;
    expense_value?: string;
}

export type FilterOperator = 'equals' | 'not_equals' | 'contains' | 'not_contains';

export interface FilterRule {
    column: string;
    operator: FilterOperator;
    value: string;
}

export interface CSVExecuteResponse {
    success: boolean;
    stats: {
        total_rows: number;
        imported: number;
        skipped_filtered: number;
        skipped_date_range: number;
        skipped_duplicates: number;
        errors: number;
    };
    created_categories: string[];
    created_tags: string[];
    errors: Array<{ row: number; error: string }>;
    error?: string;
}

// AI import categorization — one suggestion per UNIQUE transaction description.
export interface ImportCategorySuggestion {
    key: string;            // stable normalized signature; echoed back on execute
    signature: string;      // human-readable joined description
    count: number;          // how many rows share this description
    category_id: string | null;
    category_name: string | null;
    keyword: string;        // editable merchant keyword (rule match text)
    source: "rule" | "ai" | null;  // where the suggestion came from
    // "text": rows grouped by identical description. "source_category": all
    // rows whose own category column (another app's export) has this value.
    kind: "text" | "source_category";
    examples: string[];     // a few notes from the group (source_category only)
}

export type RuleMatchOn = "text" | "source_category";

export interface ImportRule {
    id: string;
    keyword: string;
    match_on: RuleMatchOn;
    category: Category;
    updated_at: string;
}

export interface ApplyRuleResult {
    keyword: string;
    matched: number;
    updated: number;
    samples: string[];
    rule_id: string | null;
}

export interface ImportCategorizeResponse {
    suggestions: ImportCategorySuggestion[];
    usage_warning: { percent_used: number; threshold: number } | null;
    quota_exceeded: boolean;
    ai_unavailable: boolean;  // a model call failed; learned rules still applied
}

// Dashboard / metrics types — numeric fields are strings because DRF
// DecimalField serializes to JSON strings. Coerce with Number() at render.

export interface DashboardSummary {
    total_balance: string;
    total_income_this_month: string;
    total_expenses_this_month: string;
    net_this_month: string;
}

export interface WalletSummary {
    id: string;
    name: string;
    currency: Currency;
    balance: string;
    income_this_month: string;
    expenses_this_month: string;
}

export interface CategorySpending {
    category_id: string | null;
    category_name: string;
    category_icon: string;
    category_color: string;
    total_amount: string;
    transaction_count: number;
    percentage: number;
}

export interface MonthlyTrendPoint {
    month: string;       // "YYYY-MM"
    income: string;
    expenses: string;
    net: string;
}

export interface UserDashboardResponse {
    summary: DashboardSummary;
    wallets: WalletSummary[];
    spending_by_category: CategorySpending[];
    monthly_trend: MonthlyTrendPoint[];
}

export interface WalletMetricsBlock {
    total_transactions: number;
    income_count: number;
    expense_count: number;
    income_this_month: string;
    expenses_this_month: string;
    net_this_month: string;
    average_transaction: string;
    largest_expense: string;
    largest_income: string;
}

export interface WalletMetricsResponse {
    wallet_id: string;
    wallet_name: string;
    currency: Currency;
    balance: string;
    metrics: WalletMetricsBlock;
    category_breakdown: CategorySpending[];
    recent_transactions: Transaction[];
}

export type RecurringFrequency =
    | "daily"
    | "weekly"
    | "biweekly"
    | "monthly"
    | "quarterly"
    | "yearly";

export interface RecurringTransaction {
    id: string;
    wallet: string;
    note: string;
    amount: number;
    currency: Currency;
    category: Category | null;
    tags: Tag[];
    frequency: RecurringFrequency;
    start_date: string;
    end_date: string | null;
    day_of_week: number | null;
    day_of_month: number | null;
    is_active: boolean;
    next_occurrence: string | null;
    last_processed: string | null;
    execution_count: number;
    is_due: boolean;
    created_at: string;
    updated_at: string;
}

export interface RecurringTransactionFormData {
    note: string;
    amount: number;
    currency: Currency;
    category_id: string | null;
    tag_ids: string[];
    frequency: RecurringFrequency;
    start_date: string;
    end_date: string | null;
    day_of_week: number | null;
    day_of_month: number | null;
    is_active: boolean;
}

export interface RecurringExecution {
    id: string;
    scheduled_date: string;
    executed_at: string;
    transaction: Transaction;
}

export interface SearchFilters {
  category: string;
  tag: string;
  date_from: string;
  date_to: string;
  min_amount: string;
  max_amount: string;
}

export interface TransactionSearchResponse {
  next: string | null;
  previous: string | null;
  results: Transaction[];
}

// Budget types
export interface BudgetRule {
    id: string;
    wallet: string;
    category: Category;
    amount: string;        // DRF DecimalField → JSON string
    start_date: string;    // ISO date "YYYY-MM-DD"
    end_date: string | null;
}

export interface BudgetRuleFormData {
    category_id: string;
    amount: string;
    start_date: string;    // "YYYY-MM-DD"
    end_date: string | null;
}

export interface BudgetMonthOverride {
    id: string;
    wallet: string;
    category: Category;
    year: number;
    month: number;
    amount: string;
}

export interface BudgetOverrideFormData {
    category_id: string;
    year: number;
    month: number;
    amount: string;
}

export interface BudgetSummaryItem {
    category: Category;
    limit: string;
    spent: string;
    remaining: string;
    is_over_budget: boolean;
    is_override: boolean;
    rule_id: string;
    override_id: string | null;
}

export interface Transfer {
    transfer_ref: string;
    debit: Transaction;
    credit: Transaction;
}

export interface TransferFormData {
    from_wallet: string;
    to_wallet: string;
    from_amount: number;
    to_amount: number;
    date: string;
    note: string;
}