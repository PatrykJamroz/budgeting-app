import uuid
from decimal import Decimal
from datetime import datetime, date as date_type
from unittest.mock import patch, MagicMock

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from wallets.models import BudgetMonthOverride, BudgetRule, Transaction, TransactionCategory, UserTransactionTag, Wallet


def make_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user).access_token
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {str(token)}")
    return client


class WalletTransactionSearchTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tester", password="pass")
        self.client = make_client(self.user)

        self.wallet = Wallet.objects.create(
            user=self.user, name="Test Wallet", currency="usd", initial_value=Decimal("0")
        )

        self.category = TransactionCategory.objects.create(
            user=self.user, name="Food", icon="utensils", color="#F97316"
        )
        self.tag = UserTransactionTag.objects.create(
            user=self.user, name="Weekly", icon="tag", color="#3B82F6"
        )

        self.url = f"/api/wallets/{self.wallet.id}/transactions/search/"

        self.t1 = Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Grocery shopping", amount=Decimal("-50.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 1, 15)),
            category=self.category,
        )
        self.t1.tags.add(self.tag)

        self.t2 = Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Salary income", amount=Decimal("3000.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 2, 1)),
        )

        self.t3 = Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Restaurant dinner", amount=Decimal("-80.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 3, 10)),
        )

    def _ids(self, response):
        return [t["id"] for t in response.data["results"]]

    # --- auth ---

    def test_requires_authentication(self):
        self.client.credentials()
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 401)

    def test_returns_404_for_other_users_wallet(self):
        other = User.objects.create_user(username="other", password="pass")
        other_wallet = Wallet.objects.create(
            user=other, name="Theirs", currency="usd", initial_value=Decimal("0")
        )
        url = f"/api/wallets/{other_wallet.id}/transactions/search/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, 404)

    # --- no filter ---

    def test_no_filters_returns_all_transactions(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertIn("results", response.data)
        self.assertEqual(len(response.data["results"]), 3)

    # --- search ---

    def test_search_filters_by_note_substring(self):
        response = self.client.get(self.url, {"search": "grocery"})
        self.assertEqual(response.status_code, 200)
        ids = self._ids(response)
        self.assertIn(str(self.t1.id), ids)
        self.assertNotIn(str(self.t2.id), ids)

    def test_search_is_case_insensitive(self):
        response = self.client.get(self.url, {"search": "GROCERY"})
        self.assertEqual(len(response.data["results"]), 1)

    # --- category ---

    def test_filter_by_category_returns_matching_transactions(self):
        response = self.client.get(self.url, {"category": str(self.category.id)})
        ids = self._ids(response)
        self.assertIn(str(self.t1.id), ids)
        self.assertNotIn(str(self.t2.id), ids)
        self.assertNotIn(str(self.t3.id), ids)

    # --- tag ---

    def test_filter_by_tag_returns_matching_transactions(self):
        response = self.client.get(self.url, {"tag": str(self.tag.id)})
        ids = self._ids(response)
        self.assertIn(str(self.t1.id), ids)
        self.assertNotIn(str(self.t2.id), ids)

    def test_filter_by_tag_no_duplicates(self):
        response = self.client.get(self.url, {"tag": str(self.tag.id)})
        ids = self._ids(response)
        self.assertEqual(len(ids), len(set(ids)))

    # --- date range ---

    def test_filter_date_from_excludes_earlier_transactions(self):
        response = self.client.get(self.url, {"date_from": "2024-02-01"})
        ids = self._ids(response)
        self.assertNotIn(str(self.t1.id), ids)
        self.assertIn(str(self.t2.id), ids)
        self.assertIn(str(self.t3.id), ids)

    def test_filter_date_to_excludes_later_transactions(self):
        response = self.client.get(self.url, {"date_to": "2024-02-28"})
        ids = self._ids(response)
        self.assertIn(str(self.t1.id), ids)
        self.assertIn(str(self.t2.id), ids)
        self.assertNotIn(str(self.t3.id), ids)

    def test_filter_date_range_inclusive(self):
        response = self.client.get(self.url, {"date_from": "2024-01-15", "date_to": "2024-01-15"})
        ids = self._ids(response)
        self.assertIn(str(self.t1.id), ids)
        self.assertEqual(len(ids), 1)

    # --- amount range ---

    def test_filter_min_amount_excludes_lower(self):
        response = self.client.get(self.url, {"min_amount": "0"})
        ids = self._ids(response)
        self.assertNotIn(str(self.t1.id), ids)
        self.assertIn(str(self.t2.id), ids)
        self.assertNotIn(str(self.t3.id), ids)

    def test_filter_max_amount_excludes_higher(self):
        response = self.client.get(self.url, {"max_amount": "-60"})
        ids = self._ids(response)
        self.assertNotIn(str(self.t1.id), ids)
        self.assertNotIn(str(self.t2.id), ids)
        self.assertIn(str(self.t3.id), ids)

    # --- pagination ---

    def test_pagination_wraps_results_in_cursor_envelope(self):
        response = self.client.get(self.url)
        self.assertIn("results", response.data)
        self.assertIn("next", response.data)
        self.assertIn("previous", response.data)

    def test_pagination_returns_cursor_when_more_pages_exist(self):
        for i in range(23):
            Transaction.objects.create(
                wallet=self.wallet, created_by=self.user,
                note=f"Filler {i}", amount=Decimal("-1.00"), currency="usd",
                date=timezone.now(),
            )
        response = self.client.get(self.url)
        self.assertEqual(len(response.data["results"]), 25)
        self.assertIsNotNone(response.data["next"])

    def test_pagination_next_is_null_on_last_page(self):
        response = self.client.get(self.url)
        self.assertIsNone(response.data["next"])


class BudgetRuleTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="budget_user", password="pass")
        self.client = make_client(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="Budget Wallet", currency="usd", initial_value=Decimal("0")
        )
        self.category = TransactionCategory.objects.create(
            user=self.user, name="Food", icon="utensils", color="#F97316"
        )
        self.url = f"/api/wallets/{self.wallet.id}/budgets/"

    def test_create_rule(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "300.00",
            "start_date": "2024-01-15",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(BudgetRule.objects.count(), 1)
        rule = BudgetRule.objects.first()
        self.assertEqual(rule.start_date, date_type(2024, 1, 1))  # coerced to first of month

    def test_create_rule_with_end_date(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "200.00",
            "start_date": "2024-01-01",
            "end_date": "2024-06-15",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        rule = BudgetRule.objects.first()
        self.assertEqual(rule.end_date, date_type(2024, 6, 1))  # coerced to first of month

    def test_amount_must_be_positive(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "-50.00",
            "start_date": "2024-01-01",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_amount_zero_rejected(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "0.00",
            "start_date": "2024-01-01",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_end_date_before_start_date_rejected(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "300.00",
            "start_date": "2024-03-01",
            "end_date": "2024-01-01",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_overlapping_open_ended_rule_rejected(self):
        BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "200.00",
            "start_date": "2024-06-01",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_non_overlapping_rule_after_end_date_allowed(self):
        BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"),
            start_date=date_type(2024, 1, 1),
            end_date=date_type(2024, 3, 1),
        )
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "200.00",
            "start_date": "2024-04-01",
        }, format="json")
        self.assertEqual(response.status_code, 201)

    def test_list_rules(self):
        BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)

    def test_delete_rule(self):
        rule = BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        response = self.client.delete(f"{self.url}{rule.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertEqual(BudgetRule.objects.count(), 0)

    def test_update_rule(self):
        rule = BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        response = self.client.patch(f"{self.url}{rule.id}/", {"amount": "400.00"}, format="json")
        self.assertEqual(response.status_code, 200)
        rule.refresh_from_db()
        self.assertEqual(rule.amount, Decimal("400.00"))

    def test_overlapping_bounded_rules_rejected(self):
        BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"),
            start_date=date_type(2024, 1, 1),
            end_date=date_type(2024, 6, 1),
        )
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "amount": "200.00",
            "start_date": "2024-04-01",
            "end_date": "2024-08-01",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_requires_auth(self):
        self.client.credentials()
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 401)

    def test_cross_wallet_isolation(self):
        other_user = User.objects.create_user(username="other_budget", password="pass")
        other_client = make_client(other_user)
        response = other_client.get(self.url)
        self.assertEqual(response.status_code, 404)


class BudgetOverrideTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="override_user", password="pass")
        self.client = make_client(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="Override Wallet", currency="usd", initial_value=Decimal("0")
        )
        self.category = TransactionCategory.objects.create(
            user=self.user, name="Custom Groceries Category", icon="shopping-cart", color="#10B981"
        )
        self.rule = BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        self.url = f"/api/wallets/{self.wallet.id}/budgets/overrides/"

    def test_create_override(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "year": 2024,
            "month": 3,
            "amount": "500.00",
        }, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(BudgetMonthOverride.objects.count(), 1)

    def test_upsert_updates_existing(self):
        BudgetMonthOverride.objects.create(
            wallet=self.wallet, category=self.category,
            year=2024, month=3, amount=Decimal("500.00")
        )
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "year": 2024,
            "month": 3,
            "amount": "600.00",
        }, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(BudgetMonthOverride.objects.count(), 1)
        self.assertEqual(BudgetMonthOverride.objects.first().amount, Decimal("600.00"))

    def test_override_without_rule_rejected(self):
        other_category = TransactionCategory.objects.create(
            user=self.user, name="Custom Travel Category", icon="plane", color="#6366F1"
        )
        response = self.client.post(self.url, {
            "category_id": str(other_category.id),
            "year": 2024,
            "month": 3,
            "amount": "500.00",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_delete_override(self):
        override = BudgetMonthOverride.objects.create(
            wallet=self.wallet, category=self.category,
            year=2024, month=3, amount=Decimal("500.00")
        )
        response = self.client.delete(f"{self.url}{override.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertEqual(BudgetMonthOverride.objects.count(), 0)

    def test_amount_must_be_positive(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "year": 2024,
            "month": 3,
            "amount": "-100.00",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_zero_amount_override_rejected(self):
        response = self.client.post(self.url, {
            "category_id": str(self.category.id),
            "year": 2024,
            "month": 3,
            "amount": "0.00",
        }, format="json")
        self.assertEqual(response.status_code, 400)

    def test_requires_auth(self):
        self.client.credentials()
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 401)

    def test_cross_wallet_isolation(self):
        other_user = User.objects.create_user(username="other_override", password="pass")
        other_client = make_client(other_user)
        response = other_client.get(self.url)
        self.assertEqual(response.status_code, 404)


class BudgetSummaryTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="summary_user", password="pass")
        self.client = make_client(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="Summary Wallet", currency="usd", initial_value=Decimal("0")
        )
        self.category = TransactionCategory.objects.create(
            user=self.user, name="Food", icon="utensils", color="#F97316"
        )
        self.rule = BudgetRule.objects.create(
            wallet=self.wallet, category=self.category,
            amount=Decimal("300.00"), start_date=date_type(2024, 1, 1)
        )
        self.url = f"/api/wallets/{self.wallet.id}/budgets/summary/"

    def _get(self, month=3, year=2024):
        return self.client.get(f"{self.url}?month={month}&year={year}")

    def test_active_rule_appears_in_summary(self):
        response = self._get()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["category"]["id"], str(self.category.id))

    def test_rule_ended_before_month_excluded(self):
        self.rule.end_date = date_type(2024, 2, 1)
        self.rule.save()
        response = self._get(month=3, year=2024)
        self.assertEqual(len(response.data), 0)

    def test_rule_starting_after_month_excluded(self):
        self.rule.start_date = date_type(2024, 4, 1)
        self.rule.save()
        response = self._get(month=3, year=2024)
        self.assertEqual(len(response.data), 0)

    def test_override_takes_precedence_over_rule(self):
        BudgetMonthOverride.objects.create(
            wallet=self.wallet, category=self.category,
            year=2024, month=3, amount=Decimal("500.00")
        )
        response = self._get()
        self.assertEqual(response.data[0]["limit"], "500.00")
        self.assertTrue(response.data[0]["is_override"])
        self.assertIsNotNone(response.data[0]["override_id"])

    def test_rule_without_override_not_flagged(self):
        response = self._get()
        self.assertFalse(response.data[0]["is_override"])
        self.assertIsNone(response.data[0]["override_id"])

    def test_spending_computed_from_negative_transactions(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Groceries", amount=Decimal("-80.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 3, 10)),
            category=self.category,
        )
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="More groceries", amount=Decimal("-40.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 3, 20)),
            category=self.category,
        )
        response = self._get()
        self.assertEqual(response.data[0]["spent"], "120.00")
        self.assertEqual(response.data[0]["remaining"], "180.00")
        self.assertFalse(response.data[0]["is_over_budget"])

    def test_income_excluded_from_spending(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Refund", amount=Decimal("50.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 3, 5)),
            category=self.category,
        )
        response = self._get()
        self.assertEqual(response.data[0]["spent"], "0.00")

    def test_zero_spending_when_no_transactions(self):
        response = self._get()
        self.assertEqual(response.data[0]["spent"], "0.00")
        self.assertEqual(response.data[0]["remaining"], "300.00")

    def test_over_budget_flag(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Overspend", amount=Decimal("-350.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 3, 1)),
            category=self.category,
        )
        response = self._get()
        self.assertTrue(response.data[0]["is_over_budget"])
        self.assertEqual(response.data[0]["remaining"], "-50.00")

    def test_archived_category_rule_still_returned(self):
        self.category.is_archived = True
        self.category.save()
        response = self._get()
        self.assertEqual(len(response.data), 1)

    def test_transactions_outside_month_excluded_from_spending(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user,
            note="Wrong month", amount=Decimal("-100.00"), currency="usd",
            date=timezone.make_aware(datetime(2024, 2, 28)),
            category=self.category,
        )
        response = self._get(month=3, year=2024)
        self.assertEqual(response.data[0]["spent"], "0.00")

    def test_summary_missing_params_uses_defaults(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)

    def test_summary_invalid_month_returns_400(self):
        response = self.client.get(f"{self.url}?month=13&year=2024")
        self.assertEqual(response.status_code, 400)

    def test_requires_auth(self):
        self.client.credentials()
        response = self._get()
        self.assertEqual(response.status_code, 401)

    def test_cross_wallet_isolation(self):
        other_user = User.objects.create_user(username="other_summary", password="pass")
        other_client = make_client(other_user)
        response = other_client.get(f"/api/wallets/{self.wallet.id}/budgets/summary/?month=3&year=2024")
        self.assertEqual(response.status_code, 404)


class UserProfileSignalTest(TestCase):
    def test_profile_created_on_user_registration(self):
        from wallets.models import UserProfile
        user = User.objects.create_user(username="newuser", password="pass")
        self.assertTrue(UserProfile.objects.filter(user=user).exists())

    def test_profile_preferred_currency_is_null_by_default(self):
        from wallets.models import UserProfile
        user = User.objects.create_user(username="newuser2", password="pass")
        profile = UserProfile.objects.get(user=user)
        self.assertIsNone(profile.preferred_currency)


class GetRateTest(TestCase):
    def test_same_currency_returns_one(self):
        from wallets.services import get_rate
        import datetime
        result = get_rate("pln", "pln", datetime.date(2024, 1, 15))
        self.assertEqual(result, Decimal("1"))

    def test_returns_cached_rate_without_network_call(self):
        from wallets.services import get_rate
        from wallets.models import ExchangeRate
        import datetime
        ExchangeRate.objects.create(
            base_currency="pln", quote_currency="eur",
            date=datetime.date(2024, 1, 15), rate=Decimal("0.230000"),
        )
        result = get_rate("pln", "eur", datetime.date(2024, 1, 15))
        self.assertEqual(result, Decimal("0.230000"))

    @patch("wallets.services.requests.get")
    def test_fetches_from_frankfurter_and_caches(self, mock_get):
        from wallets.services import get_rate
        from wallets.models import ExchangeRate
        import datetime
        mock_get.return_value.json.return_value = {
            "date": "2024-01-15",
            "rates": {"EUR": 0.23},
        }
        result = get_rate("pln", "eur", datetime.date(2024, 1, 15))
        self.assertEqual(result, Decimal("0.23"))
        self.assertTrue(
            ExchangeRate.objects.filter(
                base_currency="pln", quote_currency="eur",
                date=datetime.date(2024, 1, 15),
            ).exists()
        )

    @patch("wallets.services.requests.get")
    def test_weekend_stores_both_requested_and_returned_dates(self, mock_get):
        from wallets.services import get_rate
        from wallets.models import ExchangeRate
        import datetime
        # Frankfurter returns Friday 2024-01-12 for Saturday 2024-01-13
        mock_get.return_value.json.return_value = {
            "date": "2024-01-12",
            "rates": {"EUR": 0.23},
        }
        get_rate("pln", "eur", datetime.date(2024, 1, 13))
        self.assertTrue(
            ExchangeRate.objects.filter(
                base_currency="pln", quote_currency="eur",
                date=datetime.date(2024, 1, 12),
            ).exists()
        )
        self.assertTrue(
            ExchangeRate.objects.filter(
                base_currency="pln", quote_currency="eur",
                date=datetime.date(2024, 1, 13),
            ).exists()
        )


class ExchangeRateEndpointTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tester_er", password="pass")
        self.client = make_client(self.user)

    def test_requires_authentication(self):
        from rest_framework.test import APIClient
        response = APIClient().get("/api/exchange-rates/?base=pln&quote=eur&date=2024-01-15")
        self.assertEqual(response.status_code, 401)

    def test_returns_400_for_invalid_base_currency(self):
        response = self.client.get("/api/exchange-rates/?base=xyz&quote=eur&date=2024-01-15")
        self.assertEqual(response.status_code, 400)

    def test_returns_400_for_invalid_quote_currency(self):
        response = self.client.get("/api/exchange-rates/?base=pln&quote=xyz&date=2024-01-15")
        self.assertEqual(response.status_code, 400)

    def test_returns_400_for_invalid_date(self):
        response = self.client.get("/api/exchange-rates/?base=pln&quote=eur&date=not-a-date")
        self.assertEqual(response.status_code, 400)

    @patch("wallets.views.get_rate")
    def test_returns_rate_for_valid_params(self, mock_get_rate):
        mock_get_rate.return_value = Decimal("0.230000")
        response = self.client.get("/api/exchange-rates/?base=pln&quote=eur&date=2024-01-15")
        self.assertEqual(response.status_code, 200)
        self.assertIn("rate", response.data)
        self.assertIn("date", response.data)
        self.assertEqual(response.data["date"], "2024-01-15")

    @patch("wallets.views.get_rate")
    def test_date_defaults_to_today(self, mock_get_rate):
        import datetime
        mock_get_rate.return_value = Decimal("0.23")
        response = self.client.get("/api/exchange-rates/?base=pln&quote=eur")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["date"], str(datetime.date.today()))


class UserProfileEndpointTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tester_profile", password="pass")
        self.client = make_client(self.user)

    def test_get_returns_null_preferred_currency_when_no_profile(self):
        from wallets.models import UserProfile
        UserProfile.objects.filter(user=self.user).delete()
        response = self.client.get("/api/profile/")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["preferred_currency"])

    def test_get_returns_saved_currency(self):
        from wallets.models import UserProfile
        UserProfile.objects.get_or_create(user=self.user, defaults={"preferred_currency": "eur"})
        UserProfile.objects.filter(user=self.user).update(preferred_currency="eur")
        response = self.client.get("/api/profile/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["preferred_currency"], "eur")

    def test_patch_creates_profile_and_sets_currency(self):
        from wallets.models import UserProfile
        UserProfile.objects.filter(user=self.user).delete()
        response = self.client.patch("/api/profile/", {"preferred_currency": "gbp"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["preferred_currency"], "gbp")

    def test_patch_updates_existing_profile(self):
        from wallets.models import UserProfile
        profile, _ = UserProfile.objects.get_or_create(user=self.user)
        profile.preferred_currency = "usd"
        profile.save()
        response = self.client.patch("/api/profile/", {"preferred_currency": "pln"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["preferred_currency"], "pln")

    def test_patch_returns_400_for_invalid_currency(self):
        response = self.client.patch("/api/profile/", {"preferred_currency": "xyz"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_requires_authentication(self):
        from rest_framework.test import APIClient
        response = APIClient().get("/api/profile/")
        self.assertEqual(response.status_code, 401)

    def test_patch_empty_body_does_not_wipe_preferred_currency(self):
        from wallets.models import UserProfile
        profile, _ = UserProfile.objects.get_or_create(user=self.user)
        profile.preferred_currency = "eur"
        profile.save()
        response = self.client.patch("/api/profile/", {}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["preferred_currency"], "eur")


class DashboardBaseCurrencyTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tester_dash", password="pass")
        self.client = make_client(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="PLN Wallet",
            currency="pln", initial_value=Decimal("100"),
        )

    @patch("wallets.services.get_rate")
    def test_dashboard_converts_balance_with_base_currency(self, mock_get_rate):
        mock_get_rate.return_value = Decimal("0.25")
        response = self.client.get("/api/dashboard/?base_currency=usd")
        self.assertEqual(response.status_code, 200)
        # 100 PLN * 0.25 = 25 USD
        self.assertEqual(
            Decimal(str(response.data["summary"]["total_balance"])),
            Decimal("25.00"),
        )

    def test_dashboard_without_base_currency_sums_raw(self):
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            Decimal(str(response.data["summary"]["total_balance"])),
            Decimal("100.00"),
        )

    @patch("wallets.services.get_rate")
    def test_dashboard_ignores_invalid_base_currency(self, mock_get_rate):
        response = self.client.get("/api/dashboard/?base_currency=xyz")
        self.assertEqual(response.status_code, 200)
        # Invalid currency falls through to raw sum
        mock_get_rate.assert_not_called()

    @patch("wallets.services.get_rate")
    def test_dashboard_returns_200_when_get_rate_raises(self, mock_get_rate):
        mock_get_rate.side_effect = Exception("Frankfurter API down")
        response = self.client.get("/api/dashboard/?base_currency=usd")
        self.assertEqual(response.status_code, 200)
        # Falls back to raw unconverted value for the wallet
        self.assertEqual(
            Decimal(str(response.data["summary"]["total_balance"])),
            Decimal("100.00"),
        )

    def test_dashboard_excludes_archived_wallet_from_balance_and_list(self):
        archived = Wallet.objects.create(
            user=self.user, name="Old Wallet",
            currency="pln", initial_value=Decimal("500"),
            is_archived=True,
        )
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)
        # Only the non-archived wallet's balance counts
        self.assertEqual(
            Decimal(str(response.data["summary"]["total_balance"])),
            Decimal("100.00"),
        )
        wallet_ids = [w["id"] for w in response.data["wallets"]]
        self.assertNotIn(str(archived.id), [str(i) for i in wallet_ids])
        self.assertEqual(len(response.data["wallets"]), 1)

    def test_dashboard_keeps_archived_wallet_history_in_trend_and_categories(self):
        archived = Wallet.objects.create(
            user=self.user, name="Old Wallet",
            currency="pln", initial_value=Decimal("0"),
            is_archived=True,
        )
        category, _ = TransactionCategory.objects.get_or_create(
            user=self.user, name="Groceries",
            defaults={"icon": "cart", "color": "#22C55E"},
        )
        Transaction.objects.create(
            wallet=archived, created_by=self.user,
            note="Old spend", amount=Decimal("-50"), currency="pln",
            category=category,
        )
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)
        # Historical spend from the archived wallet still shows up in the
        # category breakdown and monthly trend (deliberate: history isn't
        # rewritten just because a wallet was later archived).
        category_totals = {
            row["category_name"]: row["total_amount"]
            for row in response.data["spending_by_category"]
        }
        self.assertEqual(Decimal(str(category_totals["Groceries"])), Decimal("-50.00"))
        current_month_trend = response.data["monthly_trend"][-1]
        self.assertEqual(Decimal(str(current_month_trend["expenses"])), Decimal("50.00"))


class TransactionSerializerTransferFieldsTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tfuser", password="pass")
        self.client = make_client(self.user)
        self.w1 = Wallet.objects.create(user=self.user, name="Checking", currency="pln", initial_value=Decimal("0"))
        self.w2 = Wallet.objects.create(user=self.user, name="Savings", currency="pln", initial_value=Decimal("0"))

    def test_transfer_ref_and_peer_wallet_in_transaction_list(self):
        import uuid
        ref = uuid.uuid4()
        debit = Transaction.objects.create(
            wallet=self.w1, created_by=self.user,
            note="Transfer", amount=Decimal("-200"), currency="pln",
            transfer_ref=ref,
        )
        credit = Transaction.objects.create(
            wallet=self.w2, created_by=self.user,
            note="Transfer", amount=Decimal("200"), currency="pln",
            transfer_ref=ref,
        )
        debit.transfer_peer = credit
        credit.transfer_peer = debit
        debit.save(update_fields=["transfer_peer"])
        credit.save(update_fields=["transfer_peer"])

        url = f"/api/wallets/{self.w1.id}/transactions/"
        res = self.client.get(url)
        self.assertEqual(res.status_code, 200)
        row = res.data[0]
        self.assertEqual(row["transfer_ref"], str(ref))
        self.assertIsNotNone(row["peer_wallet"])
        self.assertEqual(row["peer_wallet"]["name"], "Savings")


class WalletTransferTest(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="truser", password="pass")
        self.other = User.objects.create_user(username="other", password="pass")
        self.client = make_client(self.user)
        self.w1 = Wallet.objects.create(user=self.user, name="Checking", currency="pln", initial_value=Decimal("1000"))
        self.w2 = Wallet.objects.create(user=self.user, name="Savings", currency="pln", initial_value=Decimal("0"))
        self.w_other = Wallet.objects.create(user=self.other, name="Other", currency="pln", initial_value=Decimal("0"))
        self.create_url = "/api/wallets/transfers/"

    def _create_transfer(self, from_wallet=None, to_wallet=None, from_amount="200.00", to_amount="200.00", note="Test"):
        return self.client.post(self.create_url, {
            "from_wallet": str(from_wallet or self.w1.id),
            "to_wallet": str(to_wallet or self.w2.id),
            "from_amount": from_amount,
            "to_amount": to_amount,
            "date": "2026-05-16T10:00:00Z",
            "note": note,
        }, format="json")

    def test_create_same_currency_transfer(self):
        res = self._create_transfer()
        self.assertEqual(res.status_code, 201)
        self.assertIn("transfer_ref", res.data)
        self.assertEqual(res.data["debit"]["amount"], "-200.00")
        self.assertEqual(res.data["credit"]["amount"], "200.00")
        self.assertEqual(res.data["debit"]["currency"], "pln")
        self.assertEqual(res.data["credit"]["currency"], "pln")
        # both transactions created
        self.assertEqual(Transaction.objects.filter(transfer_ref=res.data["transfer_ref"]).count(), 2)

    def test_debit_peer_wallet_points_to_savings(self):
        res = self._create_transfer()
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["debit"]["peer_wallet"]["name"], "Savings")
        self.assertEqual(res.data["credit"]["peer_wallet"]["name"], "Checking")

    def test_cannot_transfer_to_own_same_wallet(self):
        res = self._create_transfer(from_wallet=self.w1.id, to_wallet=self.w1.id)
        self.assertEqual(res.status_code, 400)

    def test_cannot_transfer_to_other_users_wallet(self):
        res = self._create_transfer(to_wallet=self.w_other.id)
        self.assertEqual(res.status_code, 400)

    def test_from_amount_must_be_positive(self):
        res = self._create_transfer(from_amount="-100")
        self.assertEqual(res.status_code, 400)

    def test_cannot_transfer_from_archived_wallet(self):
        self.w1.is_archived = True
        self.w1.save()
        res = self._create_transfer()
        self.assertEqual(res.status_code, 400)
        self.assertIn("from_wallet", res.data)

    def test_cannot_transfer_to_archived_wallet(self):
        self.w2.is_archived = True
        self.w2.save()
        res = self._create_transfer()
        self.assertEqual(res.status_code, 400)
        self.assertIn("to_wallet", res.data)

    def test_delete_removes_both_legs(self):
        res = self._create_transfer()
        ref = res.data["transfer_ref"]
        del_res = self.client.delete(f"/api/wallets/transfers/{ref}/")
        self.assertEqual(del_res.status_code, 204)
        self.assertEqual(Transaction.objects.filter(transfer_ref=ref).count(), 0)

    def test_patch_updates_both_legs(self):
        res = self._create_transfer(note="Original")
        ref = res.data["transfer_ref"]
        patch_res = self.client.patch(
            f"/api/wallets/transfers/{ref}/",
            {"note": "Updated", "from_amount": "300.00", "to_amount": "300.00"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertEqual(patch_res.data["debit"]["note"], "Updated")
        self.assertEqual(patch_res.data["debit"]["amount"], "-300.00")
        self.assertEqual(patch_res.data["credit"]["amount"], "300.00")

    def test_delete_nonexistent_returns_404(self):
        import uuid
        res = self.client.delete(f"/api/wallets/transfers/{uuid.uuid4()}/")
        self.assertEqual(res.status_code, 404)

    def test_transfers_appear_in_transaction_list(self):
        self._create_transfer()
        res = self.client.get(f"/api/wallets/{self.w1.id}/transactions/?month=5&year=2026")
        self.assertEqual(res.status_code, 200)
        transfer_rows = [t for t in res.data if t["transfer_ref"] is not None]
        self.assertEqual(len(transfer_rows), 1)
        self.assertEqual(transfer_rows[0]["peer_wallet"]["name"], "Savings")


class CatchUpSupportTest(TestCase):
    """Refund tracking, work-list filters and last_transaction_date."""

    def setUp(self):
        self.user = User.objects.create_user(username="catchup", password="pass")
        self.client = make_client(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="Main", currency="pln", initial_value=Decimal("0")
        )
        self.category = TransactionCategory.objects.create(
            user=self.user, name="Returnables", icon="tag", color="#9333EA"
        )
        self.list_url = f"/api/wallets/{self.wallet.id}/transactions/"

        def tx(note, amount, day, **extra):
            return Transaction.objects.create(
                wallet=self.wallet, created_by=self.user, note=note,
                amount=Decimal(amount), currency="pln",
                date=timezone.make_aware(datetime(2024, 1, day)), **extra,
            )

        self.open_refund = tx("Shoes, sent back", "-299.00", 5, category=self.category,
                              refund_expected=Decimal("299"))
        self.partly = tx("Tickets", "-480.00", 6, category=self.category,
                         refund_expected=Decimal("360"), refund_received=Decimal("120"))
        self.closed = tx("Jacket", "-200.00", 7, category=self.category,
                         refund_expected=Decimal("200"), refund_received=Decimal("200"))
        self.no_category = tx("Mystery", "-10.00", 8)

    def _ids(self, response):
        return {row["id"] for row in response.data}

    def test_create_with_expected_refund(self):
        response = self.client.post(self.list_url, {
            "note": "Return", "amount": "-50.00", "currency": "pln",
            "date": "2024-01-09", "refund_expected": "50.00",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(Decimal(response.data["refund_expected"]), Decimal("50"))
        self.assertEqual(Decimal(response.data["refund_received"]), Decimal("0"))

    def test_received_more_than_expected_is_rejected(self):
        url = f"/api/transactions/{self.open_refund.id}/"
        response = self.client.patch(url, {"refund_received": "300.00"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("refund_received", response.data)

    def test_negative_refund_is_rejected(self):
        url = f"/api/transactions/{self.open_refund.id}/"
        response = self.client.patch(url, {"refund_expected": "-1"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_partial_patch_checks_against_stored_value(self):
        url = f"/api/transactions/{self.partly.id}/"
        response = self.client.patch(url, {"refund_received": "360"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.partly.refresh_from_db()
        self.assertEqual(self.partly.refund_received, Decimal("360"))

    def test_awaiting_refund_lists_only_open_ones_across_months(self):
        # The default month window would hide 2024 rows; the flag lifts it.
        response = self.client.get(self.list_url, {"awaiting_refund": "true"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self._ids(response), {str(self.open_refund.id), str(self.partly.id)})

    def test_uncategorized_skips_transfers(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user, note="To savings",
            amount=Decimal("-100"), currency="pln",
            date=timezone.make_aware(datetime(2024, 1, 9)), transfer_ref=uuid.uuid4(),
        )
        response = self.client.get(self.list_url, {"uncategorized": "1"})
        self.assertEqual(self._ids(response), {str(self.no_category.id)})

    def test_flag_combines_with_date_range(self):
        response = self.client.get(self.list_url, {"awaiting_refund": "true", "date_from": "2024-01-06"})
        self.assertEqual(self._ids(response), {str(self.partly.id)})

    def test_bad_flag_is_400(self):
        response = self.client.get(self.list_url, {"awaiting_refund": "maybe"})
        self.assertEqual(response.status_code, 400)

    def test_last_transaction_date_ignores_future_rows(self):
        Transaction.objects.create(
            wallet=self.wallet, created_by=self.user, note="Planned",
            amount=Decimal("-1"), currency="pln",
            date=timezone.now() + timezone.timedelta(days=30),
        )
        response = self.client.get(f"/api/wallets/{self.wallet.id}/")
        self.assertEqual(response.data["last_transaction_date"], "2024-01-08")

    def test_last_transaction_date_is_none_for_empty_wallet(self):
        empty = Wallet.objects.create(user=self.user, name="Empty", currency="pln", initial_value=Decimal("0"))
        response = self.client.get(f"/api/wallets/{empty.id}/")
        self.assertIsNone(response.data["last_transaction_date"])
