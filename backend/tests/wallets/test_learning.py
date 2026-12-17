"""The categorization learning loop.

Covers: signatures without constant columns, keywords from the note, whole-word
rule matching, one review group per old category in another app's export,
old-category rules, "apply to similar" on existing transactions, rule edits,
and the history the AI prompt receives.
"""
import io
import json
from decimal import Decimal
from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from wallets.ai import LLMResponse
from wallets.models import ImportCategoryRule, Transaction, TransactionCategory, Wallet
from wallets.services import GenericCSVImportService, learning_context

# Shaped like the export of the user's previous budgeting app: every row has
# the app's own (Polish) category, and Wallet/Currency/Author never change.
HISTORY_CSV = (
    "Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author\n"
    "2024-01-01T10:00:00+00:00,PJ,Expense,Zakupy,-45.20,PLN,biedronka,,Patryk J\n"
    "2024-01-02T10:00:00+00:00,PJ,Expense,Zakupy,-12.00,PLN,lidl,,Patryk J\n"
    "2024-01-03T10:00:00+00:00,PJ,Expense,Transport,-200.00,PLN,,paliwo,Patryk J\n"
    "2024-01-04T10:00:00+00:00,PJ,Expense,Transport,-15.00,PLN,parking centrum,parking,Patryk J\n"
    "2024-01-05T10:00:00+00:00,PJ,Expense,Groceries,-30.00,PLN,zabka,,Patryk J\n"
    "2024-01-06T10:00:00+00:00,PJ,Income,Pensja,9000.00,PLN,firma,,Patryk J\n"
)
HISTORY_MAPPING = {
    "date": "Date",
    "amount": "Amount",
    "note": ["Note"],
    "category": "Category name",
    "tags": "Labels",
}

BANK_CSV = (
    "Date,Amount,Account,Description\n"
    "2024-01-01,-45.20,Main,BIEDRONKA 1234 WARSZAWA\n"
    "2024-01-02,-9.99,Main,DOMESTOS SKLEP\n"
    "2024-01-03,-120.00,Main,DOM MEBLE KRAKOW\n"
)
BANK_MAPPING = {"date": "Date", "amount": "Amount", "note": ["Description"]}


def auth_client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


def upload(content):
    f = io.BytesIO(content.encode())
    f.name = "import.csv"
    return f


def mock_provider(content='{"0": "Uncategorized"}'):
    provider = MagicMock()
    provider.complete.return_value = LLMResponse(content=content, input_tokens=30, output_tokens=6)
    return provider


class Base(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="learn", password="p")
        self.wallet = Wallet.objects.create(user=self.user, name="W", currency="pln", initial_value=0)
        self.groc, _ = TransactionCategory.objects.get_or_create(user=self.user, name="Groceries")
        self.transport, _ = TransactionCategory.objects.get_or_create(
            user=self.user, name="Transportation"
        )
        self.home, _ = TransactionCategory.objects.get_or_create(user=self.user, name="Home")

    def service(self, csv):
        return GenericCSVImportService(self.user, self.wallet, io.BytesIO(csv.encode()))


class TestSignatures(Base):
    def test_constant_columns_are_left_out(self):
        svc = self.service(HISTORY_CSV)
        svc.columns, svc.rows = svc._parse_csv()
        sig = svc.build_signature(svc.rows[0][1], HISTORY_MAPPING)
        self.assertEqual(sig, "Expense | Zakupy | biedronka")
        for noise in ("PJ", "PLN", "Patryk"):
            self.assertNotIn(noise, sig)

    def test_all_columns_constant_falls_back_to_every_column(self):
        csv = "Date,Amount,Shop\n2024-01-01,-1.00,BIEDRONKA\n2024-01-02,-2.00,BIEDRONKA\n"
        groups = self.service(csv).collect_signatures(
            {"date": "Date", "amount": "Amount"}, {"mode": "signed"}
        )
        self.assertEqual([(g["signature"], g["count"]) for g in groups], [("BIEDRONKA", 2)])

    def test_keyword_text_comes_from_the_note(self):
        groups = self.service(BANK_CSV).collect_signatures(BANK_MAPPING, {"mode": "signed"})
        texts = {g["keyword_text"] for g in groups}
        self.assertIn("BIEDRONKA 1234 WARSZAWA", texts)


class TestWholeWordMatching(Base):
    def test_keyword_does_not_match_inside_a_longer_word(self):
        ImportCategoryRule.objects.create(user=self.user, keyword="dom", category=self.home)
        self.service(BANK_CSV).execute(BANK_MAPPING, {"mode": "signed"}, ai_categories={})
        self.assertEqual(
            Transaction.objects.get(category=self.home).note, "DOM MEBLE KRAKOW"
        )
        self.assertIsNone(Transaction.objects.get(note="DOMESTOS SKLEP").category)

    def test_polish_letters_count_as_word_characters(self):
        csv = "Date,Amount,Description\n2024-01-01,-5.00,ŻABKA\n2024-01-02,-5.00,ABKA\n"
        ImportCategoryRule.objects.create(user=self.user, keyword="abka", category=self.groc)
        self.service(csv).execute(
            {"date": "Date", "amount": "Amount", "note": ["Description"]},
            {"mode": "signed"},
            ai_categories={},
        )
        self.assertEqual(Transaction.objects.get(category=self.groc).note, "ABKA")


class TestOldCategoryGroups(Base):
    def test_one_group_per_unknown_old_category(self):
        groups = self.service(HISTORY_CSV).collect_signatures(HISTORY_MAPPING, {"mode": "signed"})
        by_sig = {g["signature"]: g for g in groups}
        # "Groceries" matches an existing category, so its row needs no group.
        self.assertEqual(set(by_sig), {"Zakupy", "Transport", "Pensja"})
        self.assertTrue(all(g["kind"] == "source_category" for g in groups))
        self.assertEqual(by_sig["Zakupy"]["count"], 2)
        self.assertEqual(by_sig["Zakupy"]["key"], "category:zakupy")
        self.assertEqual(sorted(by_sig["Zakupy"]["examples"]), ["biedronka", "lidl"])

    def test_execute_applies_and_saves_an_old_category_rule(self):
        res = self.service(HISTORY_CSV).execute(
            HISTORY_MAPPING, {"mode": "signed"},
            ai_categories={},
            rules=[{"keyword": "Zakupy", "category_id": str(self.groc.id),
                    "match_on": "source_category"}],
        )
        self.assertTrue(res["success"], res)
        self.assertEqual(
            sorted(t.note for t in Transaction.objects.filter(category=self.groc)),
            ["biedronka", "lidl", "zabka"],
        )
        rule = ImportCategoryRule.objects.get(user=self.user)
        self.assertEqual((rule.keyword, rule.match_on), ("zakupy", "source_category"))

    def test_saved_old_category_rule_applies_on_the_next_import(self):
        ImportCategoryRule.objects.create(
            user=self.user, keyword="transport", match_on="source_category",
            category=self.transport,
        )
        self.service(HISTORY_CSV).execute(HISTORY_MAPPING, {"mode": "signed"}, ai_categories={})
        self.assertEqual(Transaction.objects.filter(category=self.transport).count(), 2)

    def test_merchant_rule_beats_old_category_rule(self):
        ImportCategoryRule.objects.create(
            user=self.user, keyword="transport", match_on="source_category",
            category=self.transport,
        )
        parking, _ = TransactionCategory.objects.get_or_create(user=self.user, name="Parking")
        ImportCategoryRule.objects.create(user=self.user, keyword="parking", category=parking)
        self.service(HISTORY_CSV).execute(HISTORY_MAPPING, {"mode": "signed"}, ai_categories={})
        self.assertEqual(Transaction.objects.get(category=parking).note, "parking centrum")
        self.assertEqual(Transaction.objects.filter(category=self.transport).count(), 1)

    def test_review_choice_by_group_key_without_a_rule(self):
        self.service(HISTORY_CSV).execute(
            HISTORY_MAPPING, {"mode": "signed"},
            ai_categories={"category:pensja": str(self.groc.id)},
        )
        self.assertEqual(
            Transaction.objects.get(amount=Decimal("9000.00")).category, self.groc
        )

    def test_text_and_old_category_rules_with_same_keyword_coexist(self):
        ImportCategoryRule.objects.create(user=self.user, keyword="dom", category=self.home)
        ImportCategoryRule.objects.create(
            user=self.user, keyword="dom", match_on="source_category", category=self.groc
        )
        self.assertEqual(ImportCategoryRule.objects.filter(user=self.user).count(), 2)


@override_settings(
    AI_DEFAULT_PROVIDER="openai",
    AI_DEFAULT_MONTHLY_TOKENS=1_000_000,
    AI_MODELS={"auto_categorize": "gpt-4o-mini"},
    OPENAI_API_KEY="test-key",
)
class TestReviewEndpoint(Base):
    def setUp(self):
        super().setUp()
        self.client = auth_client(self.user)
        self.url = f"/api/wallets/{self.wallet.id}/import/categorize/"

    def post(self, provider, csv=HISTORY_CSV, mapping=HISTORY_MAPPING):
        with patch("wallets.ai.get_provider", return_value=provider):
            return self.client.post(self.url, {
                "file": upload(csv),
                "column_mapping": json.dumps(mapping),
                "amount_config": '{"mode": "signed"}',
                "filters": "[]",
            }, format="multipart")

    def test_old_categories_reach_the_ai_once_each(self):
        provider = mock_provider('{"0": "Groceries", "1": "Transportation", "2": "Uncategorized"}')
        res = self.post(provider)
        self.assertEqual(res.status_code, 200, res.data)
        by_sig = {s["signature"]: s for s in res.data["suggestions"]}
        self.assertEqual(by_sig["Zakupy"]["kind"], "source_category")
        self.assertEqual(by_sig["Zakupy"]["keyword"], "Zakupy")
        self.assertEqual(by_sig["Zakupy"]["category_name"], "Groceries")
        self.assertEqual(provider.complete.call_count, 1)
        sent = json.dumps(provider.complete.call_args, default=str)
        self.assertIn('Category \\"Zakupy\\" from another app', sent)

    def test_saved_old_category_rule_skips_the_ai(self):
        for name, cat in (("zakupy", self.groc), ("transport", self.transport),
                          ("pensja", self.home)):
            ImportCategoryRule.objects.create(
                user=self.user, keyword=name, match_on="source_category", category=cat
            )
        provider = mock_provider()
        res = self.post(provider)
        self.assertEqual(provider.complete.call_count, 0)
        self.assertTrue(all(s["source"] == "rule" for s in res.data["suggestions"]))

    def test_prompt_includes_rules_and_past_choices(self):
        ImportCategoryRule.objects.create(user=self.user, keyword="orlen", category=self.transport)
        Transaction.objects.create(
            note="biedronka", amount=Decimal("-5"), currency="pln", wallet=self.wallet,
            created_by=self.user, category=self.groc,
        )
        provider = mock_provider('{"0": "Uncategorized", "1": "Uncategorized", "2": "Uncategorized"}')
        self.post(provider, csv=BANK_CSV, mapping=BANK_MAPPING)
        sent = json.dumps(provider.complete.call_args, default=str)
        self.assertIn('text contains \\"orlen\\" -> Transportation', sent)
        self.assertIn('\\"biedronka\\" -> Groceries', sent)

    def test_suggested_keyword_names_the_merchant(self):
        res = self.post(mock_provider(), csv=BANK_CSV, mapping=BANK_MAPPING)
        keywords = {s["keyword"] for s in res.data["suggestions"]}
        self.assertIn("BIEDRONKA", keywords)


class TestLearningContext(Base):
    def test_hidden_and_archived_categories_are_left_out(self):
        hidden, _ = TransactionCategory.objects.get_or_create(
            user=self.user, name="Secret", defaults={"is_visible": False}
        )
        hidden.is_visible = False
        hidden.save()
        ImportCategoryRule.objects.create(user=self.user, keyword="x", category=hidden)
        ImportCategoryRule.objects.create(user=self.user, keyword="lidl", category=self.groc)
        lines = learning_context(self.user)
        self.assertEqual(lines, ['- text contains "lidl" -> Groceries'])

    def test_placeholder_notes_are_not_examples(self):
        Transaction.objects.create(
            note="Imported transaction", amount=Decimal("-5"), currency="pln",
            wallet=self.wallet, created_by=self.user, category=self.groc,
        )
        self.assertEqual(learning_context(self.user), [])


class TestApplyToSimilar(Base):
    url = "/api/wallets/import-rules/apply/"

    def setUp(self):
        super().setUp()
        self.client = auth_client(self.user)
        for note, cat in (
            ("BIEDRONKA 1234 WARSZAWA", None),
            ("Biedronka Kraków", None),
            ("biedronka online", "home"),
            ("BIEDRONKAX", None),
            ("ORLEN 55", None),
        ):
            Transaction.objects.create(
                note=note, amount=Decimal("-10"), currency="pln", wallet=self.wallet,
                created_by=self.user, category=self.home if cat else None,
            )

    def test_dry_run_counts_and_changes_nothing(self):
        res = self.client.post(self.url, {
            "category_id": str(self.groc.id), "keyword": "Biedronka", "dry_run": True,
        }, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["keyword"], "biedronka")
        self.assertEqual(res.data["matched"], 2)  # uncategorized, whole word only
        self.assertEqual(res.data["updated"], 0)
        self.assertFalse(Transaction.objects.filter(category=self.groc).exists())
        self.assertFalse(ImportCategoryRule.objects.exists())

    def test_apply_changes_uncategorized_and_remembers(self):
        res = self.client.post(self.url, {
            "category_id": str(self.groc.id), "keyword": "biedronka",
        }, format="json")
        self.assertEqual(res.data["updated"], 2)
        self.assertEqual(Transaction.objects.get(note="biedronka online").category, self.home)
        rule = ImportCategoryRule.objects.get(user=self.user)
        self.assertEqual((rule.keyword, rule.category, str(rule.id)),
                         ("biedronka", self.groc, res.data["rule_id"]))

    def test_include_categorized_overwrites_earlier_choices(self):
        res = self.client.post(self.url, {
            "category_id": str(self.groc.id), "keyword": "biedronka",
            "include_categorized": True, "remember": False,
        }, format="json")
        self.assertEqual(res.data["updated"], 3)
        self.assertFalse(ImportCategoryRule.objects.exists())

    def test_keyword_is_guessed_from_the_note(self):
        res = self.client.post(self.url, {
            "category_id": str(self.transport.id), "note": "ORLEN 55", "dry_run": True,
        }, format="json")
        self.assertEqual((res.data["keyword"], res.data["matched"]), ("orlen", 1))

    def test_archived_wallets_and_other_users_are_untouched(self):
        archived = Wallet.objects.create(
            user=self.user, name="Old", currency="pln", initial_value=0, is_archived=True
        )
        other = User.objects.create_user(username="other", password="p")
        other_wallet = Wallet.objects.create(user=other, name="O", currency="pln", initial_value=0)
        for wallet, owner in ((archived, self.user), (other_wallet, other)):
            Transaction.objects.create(
                note="biedronka", amount=Decimal("-1"), currency="pln", wallet=wallet,
                created_by=owner,
            )
        res = self.client.post(self.url, {
            "category_id": str(self.groc.id), "keyword": "biedronka",
        }, format="json")
        self.assertEqual(res.data["updated"], 2)

    def test_another_users_category_is_refused(self):
        other = User.objects.create_user(username="other2", password="p")
        theirs = TransactionCategory.objects.filter(user=other).first()
        res = self.client.post(self.url, {
            "category_id": str(theirs.id), "keyword": "biedronka",
        }, format="json")
        self.assertEqual(res.status_code, 400)

    def test_needs_keyword_or_note(self):
        res = self.client.post(self.url, {"category_id": str(self.groc.id)}, format="json")
        self.assertEqual(res.status_code, 400)


class TestRuleEdits(Base):
    def setUp(self):
        super().setUp()
        self.client = auth_client(self.user)
        self.rule = ImportCategoryRule.objects.create(
            user=self.user, keyword="lidl", category=self.home
        )

    def test_patch_changes_the_category(self):
        res = self.client.patch(
            f"/api/wallets/import-rules/{self.rule.id}/",
            {"category_id": str(self.groc.id)}, format="json",
        )
        self.assertEqual(res.status_code, 200, res.data)
        self.rule.refresh_from_db()
        self.assertEqual(self.rule.category, self.groc)
        self.assertEqual(res.data["match_on"], "text")

    def test_patch_refuses_a_duplicate_keyword(self):
        ImportCategoryRule.objects.create(user=self.user, keyword="aldi", category=self.groc)
        res = self.client.patch(
            f"/api/wallets/import-rules/{self.rule.id}/", {"keyword": "ALDI"}, format="json",
        )
        self.assertEqual(res.status_code, 400)

    def test_create_with_match_on(self):
        res = self.client.post("/api/wallets/import-rules/", {
            "keyword": "Zakupy", "category_id": str(self.groc.id), "match_on": "source_category",
        }, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["keyword"], "zakupy")
        self.assertEqual(res.data["match_on"], "source_category")


@override_settings(
    AI_DEFAULT_PROVIDER="openai",
    AI_DEFAULT_MONTHLY_TOKENS=1_000_000,
    AI_MODELS={"auto_categorize": "gpt-4o-mini"},
    OPENAI_API_KEY="test-key",
)
class TestAIUnavailable(Base):
    """A failing AI provider must not break the import review or the note suggestion."""

    def setUp(self):
        super().setUp()
        self.client = auth_client(self.user)

    def failing_provider(self):
        provider = MagicMock()
        provider.complete.side_effect = RuntimeError("connection refused")
        return provider

    def test_review_step_reports_unavailable_and_keeps_rule_matches(self):
        ImportCategoryRule.objects.create(
            user=self.user, keyword="zakupy", match_on="source_category", category=self.groc
        )
        with patch("wallets.ai.get_provider", return_value=self.failing_provider()), \
                self.assertLogs("wallets.ai", level="ERROR"):
            res = self.client.post(f"/api/wallets/{self.wallet.id}/import/categorize/", {
                "file": upload(HISTORY_CSV),
                "column_mapping": json.dumps(HISTORY_MAPPING),
                "amount_config": '{"mode": "signed"}',
                "filters": "[]",
            }, format="multipart")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data["ai_unavailable"])
        by_sig = {s["signature"]: s for s in res.data["suggestions"]}
        self.assertEqual(by_sig["Zakupy"]["source"], "rule")
        self.assertIsNone(by_sig["Transport"]["category_id"])

    def test_note_suggestion_returns_503(self):
        with patch("wallets.ai.get_provider", return_value=self.failing_provider()), \
                self.assertLogs("wallets.views", level="ERROR"):
            res = self.client.post("/api/wallets/categorize/", {"note": "biedronka"}, format="json")
        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.data["code"], "ai_unavailable")
