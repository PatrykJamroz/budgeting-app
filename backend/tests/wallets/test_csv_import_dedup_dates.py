"""Import regressions for duplicate detection, date-format handling and
case-insensitive category matching.

Duplicates are measured against a snapshot taken BEFORE the import loop, so a
statement containing the same purchase several times imports every occurrence
while a re-run of the same file still imports nothing.
"""

import io

from django.contrib.auth.models import User
from django.test import TestCase

from wallets.models import Transaction, TransactionCategory, Wallet
from wallets.services import GenericCSVImportService


class CSVImportDedupAndDateFormatTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="tmp", password="p")
        self.wallet = Wallet.objects.create(
            user=self.user, name="W", currency="pln", initial_value=0
        )

    def _svc(self, csv):
        return GenericCSVImportService(self.user, self.wallet, io.BytesIO(csv.encode()))

    def test_identical_rows_within_one_csv_all_import(self):
        csv = (
            "Date,Amount,Note\n"
            "2024-01-01,-5.00,COFFEE\n"
            "2024-01-01,-5.00,COFFEE\n"
            "2024-01-01,-5.00,COFFEE\n"
        )
        res = self._svc(csv).execute(
            {"amount": "Amount", "date": "Date", "note": "Note"}, {"mode": "signed"}
        )
        self.assertEqual(res["stats"]["imported"], 3)
        self.assertEqual(res["stats"]["skipped_duplicates"], 0)

        # Re-running the same file skips all of them.
        res2 = self._svc(csv).execute(
            {"amount": "Amount", "date": "Date", "note": "Note"}, {"mode": "signed"}
        )
        self.assertEqual(res2["stats"]["imported"], 0)
        self.assertEqual(res2["stats"]["skipped_duplicates"], 3)
        self.assertEqual(Transaction.objects.count(), 3)

    def test_empty_note_rows_dedup_on_rerun(self):
        csv = "Date,Amount\n2024-01-01,-5.00\n"
        self._svc(csv).execute({"amount": "Amount", "date": "Date"}, {"mode": "signed"})
        res2 = self._svc(csv).execute({"amount": "Amount", "date": "Date"}, {"mode": "signed"})
        self.assertEqual(res2["stats"]["skipped_duplicates"], 1)

    def test_auto_defaults_to_dmy(self):
        csv = "Date,Amount\n01/02/2024,-5.00\n"
        self._svc(csv).execute({"amount": "Amount", "date": "Date"}, {"mode": "signed"})
        t = Transaction.objects.get()
        self.assertEqual((t.date.month, t.date.day), (2, 1))

    def test_auto_detects_mdy_from_day_over_12(self):
        csv = "Date,Amount\n01/02/2024,-5.00\n01/25/2024,-6.00\n"
        self._svc(csv).execute({"amount": "Amount", "date": "Date"}, {"mode": "signed"})
        first = Transaction.objects.get(amount=-5)
        self.assertEqual((first.date.month, first.date.day), (1, 2))

    def test_explicit_format_overrides_detection(self):
        csv = "Date,Amount\n01/02/2024,-5.00\n01/25/2024,-6.00\n"
        res = self._svc(csv).execute(
            {"amount": "Amount", "date": "Date"}, {"mode": "signed"}, date_format="DMY"
        )
        first = Transaction.objects.get(amount=-5)
        self.assertEqual((first.date.month, first.date.day), (2, 1))
        # Parsing is strict to the chosen order: 01/25/2024 is not a valid DMY
        # date, so it errors rather than being silently re-read as MDY.
        self.assertEqual(res["stats"]["imported"], 1)
        self.assertEqual(res["stats"]["errors"], 1)
        self.assertIn("Unrecognized date format", res["errors"][0]["error"])

    def test_two_digit_year_uses_chosen_order_not_year_first(self):
        # "15.01.24" is a valid date under YMD, DMY and MDY. Under DMY it must
        # be 15 January 2024 — never 2015-01-24.
        csv = "Date,Amount\n15.01.24,-5.00\n"
        self._svc(csv).execute(
            {"amount": "Amount", "date": "Date"}, {"mode": "signed"}, date_format="DMY"
        )
        t = Transaction.objects.get()
        self.assertEqual((t.date.year, t.date.month, t.date.day), (2024, 1, 15))

    def test_iso_dates_parse_under_any_chosen_order(self):
        csv = "Date,Amount\n2024-01-15,-5.00\n"
        self._svc(csv).execute(
            {"amount": "Amount", "date": "Date"}, {"mode": "signed"}, date_format="MDY"
        )
        t = Transaction.objects.get()
        self.assertEqual((t.date.year, t.date.month, t.date.day), (2024, 1, 15))

    def test_parse_reports_detection(self):
        csv = "Date,Amount,Note\n15/01/2024,-5.00,x\n"
        res = self._svc(csv).parse()
        self.assertEqual(res["date_format"], "DMY")
        self.assertFalse(res["date_format_ambiguous"])
        self.assertEqual(res["date_formats"]["Date"], {"format": "DMY", "ambiguous": False})

        res2 = self._svc("Date,Amount\n01/02/2024,-5.00\n").parse()
        self.assertTrue(res2["date_format_ambiguous"])

        res3 = self._svc("Date,Amount\n2024-01-15,-5.00\n").parse()
        self.assertEqual(res3["date_format"], "YMD")
        self.assertFalse(res3["date_format_ambiguous"])

    def test_category_matching_is_case_insensitive(self):
        TransactionCategory.objects.get_or_create(user=self.user, name="Groceries")
        csv = "Date,Amount,Cat\n2024-01-01,-5.00,groceries\n2024-01-02,-6.00,GROCERIES\n"
        res = self._svc(csv).execute(
            {"amount": "Amount", "date": "Date", "category": "Cat"}, {"mode": "signed"}
        )
        self.assertEqual(res["created_categories"], [])
        self.assertEqual(
            TransactionCategory.objects.filter(user=self.user, name__iexact="groceries").count(), 1
        )
        self.assertEqual(Transaction.objects.filter(category__name="Groceries").count(), 2)

    def test_various_date_shapes_still_parse(self):
        for value, expected in [
            ("2024-01-15", (1, 15)),
            ("2024-01-15 10:30:00", (1, 15)),
            ("15.01.2024", (1, 15)),
            ("15-01-2024", (1, 15)),
            ("15/01/2024", (1, 15)),
            ("2024-01-15T10:30:00Z", (1, 15)),
        ]:
            svc = self._svc("Date,Amount\nx,1\n")
            dt = svc._parse_date(value)
            self.assertEqual((dt.month, dt.day), expected, value)


# Export from the previous budgeting app: UTC timestamps with an explicit
# offset, amounts with 8 decimals (currency conversions), one wallet.
HISTORY_EXPORT = (
    'Date,Wallet,Type,"Category name",Amount,Currency,Note,Labels,Author\n'
    '2025-04-30T22:22:12+00:00,PJ,Expense,"Prezenty i dontacje ",-100.00000000,PLN,,,"Patryk J"\n'
    '2025-01-10T23:30:00+00:00,PJ,Expense,Dom,-11.20000000,PLN,,,"Patryk J"\n'
    '2025-06-10T12:00:00+00:00,PJ,Income,Wypłata,13955.13134888,PLN,,,"Patryk J"\n'
    '2025-06-11T12:00:00+00:00,PJ,Expense,Inne,-254.53098000,PLN,,,"Patryk J"\n'
)
HISTORY_MAPPING = {"amount": "Amount", "date": "Date", "note": ["Note"], "category": "Category name"}


class HistoryExportImportTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="hist", password="p")
        self.wallet = Wallet.objects.create(
            user=self.user, name="PJ", currency="pln", initial_value=0
        )

    def _execute(self):
        return GenericCSVImportService(
            self.user, self.wallet, io.BytesIO(HISTORY_EXPORT.encode())
        ).execute(HISTORY_MAPPING, {"mode": "signed"})

    def test_offset_timestamps_keep_the_local_day(self):
        self._execute()
        days = sorted(t.date.isoformat()[:10] for t in Transaction.objects.all())
        # 22:22 UTC on 30 April is 00:22 on 1 May in Warsaw (summer time);
        # 23:30 UTC on 10 January is 00:30 on 11 January (winter time).
        self.assertIn("2025-05-01", days)
        self.assertIn("2025-01-11", days)
        self.assertNotIn("2025-04-30", days)

    def test_long_decimals_are_rounded_and_dedup_on_rerun(self):
        first = self._execute()
        self.assertEqual(first["stats"]["imported"], 4)
        amounts = sorted(str(t.amount) for t in Transaction.objects.all())
        self.assertIn("13955.13", amounts)
        self.assertIn("-254.53", amounts)

        second = self._execute()
        self.assertEqual(second["stats"]["imported"], 0)
        self.assertEqual(second["stats"]["skipped_duplicates"], 4)
        self.assertEqual(Transaction.objects.count(), 4)
