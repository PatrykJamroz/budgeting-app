from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from wallets.ai import LLMResponse
from wallets.models import (
    AIUsageLog,
    ImportCategoryRule,
    Transaction,
    TransactionCategory,
    Wallet,
)

# A small, well-formed image reply with two transactions.
IMAGE_REPLY = (
    '{"rows": ['
    '{"date": "2024-01-05", "amount": "-45,20", "note": "Biedronka", '
    '"currency": "pln", "category": "Groceries", "confidence": "high"},'
    '{"date": "2024-01-06", "amount": "5000.00", "note": "ACME salary", '
    '"currency": "pln", "category": "", "confidence": "low"}'
    ']}'
)

# A PDF statement reply with one row.
PDF_REPLY = (
    '{"rows": ['
    '{"date": "2024-02-03", "amount": "-12.00", "note": "Netflix", '
    '"currency": "eur", "category": "Entertainment", "confidence": "high"}'
    ']}'
)


def auth_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user).access_token
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return client


def mock_provider(content):
    provider = MagicMock()
    provider.complete.return_value = LLMResponse(content=content, input_tokens=2000, output_tokens=40)
    return provider


def image_upload(content=b"\x89PNG\r\n\x1a\nfakebytes", name="receipt.png", content_type="image/png"):
    return SimpleUploadedFile(name, content, content_type=content_type)


def pdf_upload(content=b"%PDF-1.4 fake statement", name="statement.pdf", content_type="application/pdf"):
    return SimpleUploadedFile(name, content, content_type=content_type)


@override_settings(
    AI_DEFAULT_PROVIDER="openai",
    AI_DEFAULT_MONTHLY_TOKENS=1_000_000,
    AI_WARN_THRESHOLDS=[80, 95],
    AI_MODELS={"receipt_scan": "gpt-4o-mini"},
    OPENAI_API_KEY="test-key",
)
class TestWalletScan(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="scanner", password="pass")
        self.wallet = Wallet.objects.create(
            user=self.user, name="Main", currency="pln", initial_value=0
        )
        self.groc, _ = TransactionCategory.objects.get_or_create(user=self.user, name="Groceries")
        self.client = auth_client(self.user)
        self.url = f"/api/wallets/{self.wallet.id}/scan/"

    def _scan(self, reply, upload=None):
        provider = mock_provider(reply)
        with patch("wallets.ai.get_provider", return_value=provider):
            res = self.client.post(
                self.url, {"file": upload or image_upload()}, format="multipart"
            )
        return res, provider

    def test_scans_image_into_multiple_rows(self):
        res, _ = self._scan(IMAGE_REPLY)
        self.assertEqual(res.status_code, 200)
        rows = res.data["rows"]
        self.assertEqual(len(rows), 2)
        groceries, salary = rows
        # Decimal comma was normalized, expense stayed negative.
        self.assertEqual(groceries["amount"], "-45.20")
        self.assertEqual(groceries["date"], "2024-01-05")
        self.assertEqual(groceries["currency"], "pln")
        self.assertEqual(groceries["category_name"], "Groceries")
        self.assertEqual(salary["amount"], "5000.00")
        self.assertIsNone(salary["category_id"])

    def test_scans_pdf_as_document_block_with_higher_token_budget(self):
        res, provider = self._scan(PDF_REPLY, upload=pdf_upload())
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["rows"]), 1)
        self.assertEqual(res.data["rows"][0]["note"], "Netflix")
        # The PDF goes to Claude as a native document block, with the higher
        # PDF token budget — not rendered to an image first.
        args, kwargs = provider.complete.call_args
        messages = args[0]
        self.assertEqual(messages[-1]["content"][0]["type"], "document")
        self.assertEqual(messages[-1]["content"][0]["source"]["media_type"], "application/pdf")
        self.assertEqual(kwargs["max_tokens"], 16000)

    def test_image_uses_image_block_and_image_token_budget(self):
        _, provider = self._scan(IMAGE_REPLY)
        args, kwargs = provider.complete.call_args
        messages = args[0]
        self.assertEqual(messages[-1]["content"][0]["type"], "image")
        self.assertEqual(kwargs["max_tokens"], 4000)

    def test_rule_match_wins_over_model_category(self):
        food, _ = TransactionCategory.objects.get_or_create(user=self.user, name="Food")
        # A learned rule: any note containing "biedronka" -> Food. The model
        # suggested "Groceries"; the rule must win.
        ImportCategoryRule.objects.create(user=self.user, keyword="biedronka", category=food)
        res, _ = self._scan(IMAGE_REPLY)
        groceries = res.data["rows"][0]
        self.assertEqual(groceries["category_name"], "Food")
        self.assertEqual(groceries["category_id"], str(food.id))

    def test_model_category_resolves_to_visible_category(self):
        # No rule; the model's "Groceries" matches the user's visible category.
        res, _ = self._scan(IMAGE_REPLY)
        self.assertEqual(res.data["rows"][0]["category_id"], str(self.groc.id))

    def test_unknown_model_category_is_not_created(self):
        before = TransactionCategory.objects.filter(user=self.user).count()
        reply = (
            '{"rows": [{"date": "2024-01-05", "amount": "-9.99", "note": "x", '
            '"currency": "pln", "category": "Nonexistent Category", "confidence": "high"}]}'
        )
        res, _ = self._scan(reply)
        self.assertIsNone(res.data["rows"][0]["category_id"])
        self.assertEqual(TransactionCategory.objects.filter(user=self.user).count(), before)

    def test_hidden_category_is_not_matched(self):
        TransactionCategory.objects.filter(id=self.groc.id).update(is_visible=False)
        res, _ = self._scan(IMAGE_REPLY)
        self.assertIsNone(res.data["rows"][0]["category_id"])

    def test_currency_mismatch_is_flagged(self):
        res, _ = self._scan(PDF_REPLY, upload=pdf_upload())
        row = res.data["rows"][0]
        self.assertEqual(row["currency"], "eur")
        self.assertTrue(row["flags"]["currency_mismatch"])

    def test_low_confidence_is_flagged(self):
        res, _ = self._scan(IMAGE_REPLY)
        self.assertFalse(res.data["rows"][0]["flags"]["low_confidence"])
        self.assertTrue(res.data["rows"][1]["flags"]["low_confidence"])

    def test_scan_creates_no_transactions(self):
        self._scan(IMAGE_REPLY)
        self.assertEqual(Transaction.objects.count(), 0)

    def test_usage_logged_under_receipt_scan_feature(self):
        self._scan(IMAGE_REPLY)
        log = AIUsageLog.objects.get(user=self.user)
        self.assertEqual(log.feature, "receipt_scan")
        self.assertEqual(log.input_tokens, 2000)

    def test_malformed_reply_yields_empty_rows(self):
        res, _ = self._scan("sorry, I could not read that")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["rows"], [])

    def test_rejects_unsupported_file_type(self):
        upload = SimpleUploadedFile("notes.txt", b"hello", content_type="text/plain")
        res = self.client.post(self.url, {"file": upload}, format="multipart")
        self.assertEqual(res.status_code, 400)

    @patch("wallets.serializers.SCAN_MAX_IMAGE_SIZE", 4)
    def test_rejects_oversized_file(self):
        upload = image_upload(content=b"much larger than four bytes")
        res = self.client.post(self.url, {"file": upload}, format="multipart")
        self.assertEqual(res.status_code, 400)

    def test_requires_auth(self):
        res = APIClient().post(self.url, {"file": image_upload()}, format="multipart")
        self.assertEqual(res.status_code, 401)

    def test_other_users_wallet_is_404(self):
        other = User.objects.create_user(username="intruder", password="pass")
        wallet = Wallet.objects.create(user=other, name="Theirs", currency="pln", initial_value=0)
        url = f"/api/wallets/{wallet.id}/scan/"
        with patch("wallets.ai.get_provider", return_value=mock_provider(IMAGE_REPLY)):
            res = self.client.post(url, {"file": image_upload()}, format="multipart")
        self.assertEqual(res.status_code, 404)


@override_settings(
    AI_DEFAULT_PROVIDER="openai",
    AI_DEFAULT_MONTHLY_TOKENS=1000,
    AI_WARN_THRESHOLDS=[80, 95],
    AI_MODELS={"receipt_scan": "gpt-4o-mini"},
    OPENAI_API_KEY="test-key",
)
class TestWalletScanQuota(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="brokescan", password="pass")
        self.wallet = Wallet.objects.create(
            user=self.user, name="Main", currency="pln", initial_value=0
        )
        self.client = auth_client(self.user)
        self.url = f"/api/wallets/{self.wallet.id}/scan/"

    def test_quota_exceeded_returns_429(self):
        AIUsageLog.objects.create(
            user=self.user, provider="openai", model="gpt-4o-mini",
            feature="receipt_scan", input_tokens=1000, output_tokens=0,
        )
        with patch("wallets.ai.get_provider", return_value=mock_provider(IMAGE_REPLY)):
            res = self.client.post(self.url, {"file": image_upload()}, format="multipart")
        self.assertEqual(res.status_code, 429)
        self.assertEqual(res.data["code"], "quota_exceeded")
