from datetime import date
from decimal import Decimal

from django.db import migrations

# Claude Sonnet 5.5, USD per million tokens. The money assistant chat uses it
# (wallets/insights.py).
PROVIDER = "anthropic"
MODEL = "claude-sonnet-5-5"
VALID_FROM = date(2026, 12, 1)


def seed(apps, schema_editor):
    ModelPricing = apps.get_model("wallets", "ModelPricing")
    ModelPricing.objects.get_or_create(
        provider=PROVIDER,
        model=MODEL,
        valid_from=VALID_FROM,
        defaults={"input_cost": Decimal("2.00"), "output_cost": Decimal("10.00")},
    )


def unseed(apps, schema_editor):
    ModelPricing = apps.get_model("wallets", "ModelPricing")
    ModelPricing.objects.filter(provider=PROVIDER, model=MODEL, valid_from=VALID_FROM).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("wallets", "0007_transaction_refund"),
    ]

    operations = [migrations.RunPython(seed, unseed)]
