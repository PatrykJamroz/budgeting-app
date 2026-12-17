"""Balancing a wallet: the user changes the initial value so the balance
matches the bank. The frontend computes the new initial value; the API must
accept any value, negative included, and the balance must follow it."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from wallets.models import Transaction, Wallet


class TestWalletBalancing(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="u", password="x")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.wallet = Wallet.objects.create(
            user=self.user, name="Main", currency="pln", initial_value=Decimal("0"))
        for amount in ("5000.00", "-1200.50"):
            Transaction.objects.create(
                wallet=self.wallet, amount=Decimal(amount), currency="pln",
                date=timezone.now(), note="t", created_by=self.user)

    def balance(self):
        return Decimal(str(self.client.get(f"/api/wallets/{self.wallet.id}/").data["balance"]))

    def test_balance_follows_initial_value(self):
        self.assertEqual(self.balance(), Decimal("3799.50"))
        # Bank shows 1000.00: initial value = 1000.00 - 3799.50.
        response = self.client.patch(
            f"/api/wallets/{self.wallet.id}/", {"initial_value": "-2799.50"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.balance(), Decimal("1000.00"))

    def test_balancing_keeps_transactions(self):
        self.client.patch(
            f"/api/wallets/{self.wallet.id}/", {"initial_value": "250.25"}, format="json")
        self.assertEqual(Transaction.objects.filter(wallet=self.wallet).count(), 2)
        self.assertEqual(self.balance(), Decimal("4049.75"))
