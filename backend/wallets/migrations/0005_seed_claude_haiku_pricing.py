from datetime import date
from decimal import Decimal

from django.db import migrations

# Claude Haiku 5.5, USD per million tokens, for prompts of 100K tokens or fewer
# (every categorization prompt is far below that).
PROVIDER = "anthropic"
MODEL = "claude-haiku-5-5"
VALID_FROM = date(2026, 12, 1)


def seed(apps, schema_editor):
    ModelPricing = apps.get_model("wallets", "ModelPricing")
    ModelPricing.objects.get_or_create(
        provider=PROVIDER,
        model=MODEL,
        valid_from=VALID_FROM,
        defaults={"input_cost": Decimal("0.10"), "output_cost": Decimal("0.50")},
    )


def unseed(apps, schema_editor):
    ModelPricing = apps.get_model("wallets", "ModelPricing")
    ModelPricing.objects.filter(provider=PROVIDER, model=MODEL, valid_from=VALID_FROM).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("wallets", "0004_transaction_created_at_transaction_updated_at_and_more"),
    ]

    operations = [migrations.RunPython(seed, unseed)]
