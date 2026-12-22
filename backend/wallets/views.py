from datetime import datetime, date
from decimal import Decimal, InvalidOperation
import csv
import logging
import uuid
from django.db.models import F, Sum, Count, DecimalField, Q
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.db import transaction as db_transaction
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import generics, viewsets, status
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import CursorPagination
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework_simplejwt.authentication import JWTAuthentication
from .models import Transaction, UserTransactionTag, Wallet, TransactionCategory, RecurringTransaction, RecurringTransactionExecution, BudgetRule, BudgetMonthOverride, UserProfile, SavingsGoal, ImportCategoryRule, CURRENCY_CHOICES
from .serializers import (
    TagSerializer, TransactionSerializer, WalletSerializer, CategorySerializer,
    CSVParseSerializer, CSVExecuteSerializer, ReceiptScanSerializer, scan_media_type,
    SCAN_PDF_MEDIA_TYPE,
    UserDashboardSerializer, WalletDashboardSerializer,
    RecurringTransactionSerializer, RecurringTransactionExecutionSerializer,
    BudgetRuleSerializer, BudgetOverrideSerializer, BudgetSummarySerializer,
    UserProfileSerializer, WalletTransferSerializer, WalletTransferPatchSerializer,
    SavingsGoalSerializer, ImportCategoryRuleSerializer, ApplyRuleSerializer,
)
from rest_framework.views import APIView
from rest_framework.response import Response
from .services import apply_rule, learning_context, GenericCSVImportService, DashboardService, get_rate, SavingsGoalService, suggest_keyword, match_text, keyword_pattern
from .ai import QuotaExceededError, ai_service, categorize_signatures, _parse_json_map
from . import insights
import base64
import json

logger = logging.getLogger(__name__)


# --- Query-parameter helpers ---------------------------------------------
# Query params arrive as arbitrary client-controlled strings. Parsing them
# inline (int(x), Decimal(x), or handing the raw string to the ORM) turns a
# typo in the URL into an unhandled exception -> HTTP 500. These helpers raise
# DRF's ValidationError instead, which the exception handler renders as a 400
# with a field-keyed message.


def _param_int(params, name, minimum=None, maximum=None):
    """Return query param `name` as an int, or None if absent/blank."""
    raw = params.get(name)
    if raw is None or raw == '':
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise ValidationError({name: f"Must be an integer (got '{raw}')."})
    if minimum is not None and value < minimum:
        raise ValidationError({name: f"Must be >= {minimum} (got {value})."})
    if maximum is not None and value > maximum:
        raise ValidationError({name: f"Must be <= {maximum} (got {value})."})
    return value


def _param_bool(params, name):
    """Parse a true/false query param. Absent means False; junk is a 400."""
    raw = params.get(name)
    if raw is None or raw == '':
        return False
    value = raw.strip().lower()
    if value in ('1', 'true', 'yes'):
        return True
    if value in ('0', 'false', 'no'):
        return False
    raise ValidationError({name: "Must be true or false."})


def _param_date(params, name):
    """Return query param `name` as a date parsed from YYYY-MM-DD, or None."""
    raw = params.get(name)
    if raw is None or raw == '':
        return None
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except (TypeError, ValueError):
        raise ValidationError({name: f"Must be a date in YYYY-MM-DD format (got '{raw}')."})


def _param_decimal(params, name):
    """Return query param `name` as a Decimal, or None if absent/blank."""
    raw = params.get(name)
    if raw is None or raw == '':
        return None
    try:
        value = Decimal(raw)
    except (TypeError, ValueError, InvalidOperation):
        raise ValidationError({name: f"Must be a number (got '{raw}')."})
    # Decimal() happily parses "nan"/"inf"; neither is a usable ORM bound.
    if not value.is_finite():
        raise ValidationError({name: f"Must be a finite number (got '{raw}')."})
    return value


def _param_uuid(params, name):
    """Return query param `name` as a UUID, or None if absent/blank.

    Handing a non-UUID string to `filter(category__id=...)` raises Django's own
    ValidationError, which DRF does not map — so it escapes as a 500.
    """
    raw = params.get(name)
    if raw is None or raw == '':
        return None
    try:
        return uuid.UUID(str(raw))
    except (TypeError, ValueError, AttributeError):
        raise ValidationError({name: f"Must be a valid UUID (got '{raw}')."})


def _csv_safe(value):
    """Neutralize spreadsheet formula injection in a CSV text cell.

    A cell whose first character is one of = + @ (or a - not followed by a
    digit, so genuine negative numbers survive) is executed as a formula by
    Excel / Sheets / LibreOffice on open. Prefixing with an apostrophe forces
    the spreadsheet to treat the value as literal text.

    Only for text columns — numeric columns must stay numeric.
    """
    text = "" if value is None else str(value)
    if not text:
        return text
    first = text[0]
    if first in ("=", "+", "@"):
        return "'" + text
    if first == "-" and not text[1:2].isdigit():
        return "'" + text
    return text


class WalletDetail(generics.RetrieveUpdateDestroyAPIView):
    """
    API endpoint for retrieving, updating, or deleting a specific wallet.

    Endpoints:
        GET /wallets/{wallet_id}/ - Retrieve wallet details
        PUT /wallets/{wallet_id}/ - Replace entire wallet
        PATCH /wallets/{wallet_id}/ - Partially update wallet
        DELETE /wallets/{wallet_id}/ - Archive wallet (soft delete; transactions preserved)

    Security: Uses IsAuthenticated permission to ensure only logged-in users can access.
    Also verifies that the requested wallet belongs to the authenticated user using
    get_object() - this prevents users from accessing other users' wallets.
    """
    queryset = Wallet.objects.all()
    serializer_class = WalletSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_object(self):
        """
        Override to filter wallet by both ID and the authenticated user.

        This ensures users can only retrieve/update/delete their own wallets.
        Returns 404 if wallet doesn't exist or doesn't belong to the user.
        """
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        return wallet

    def perform_update(self, serializer):
        """
        Called after validation but before saving during PUT/PATCH requests.

        We re-verify wallet ownership here as an extra security measure.

        Note: no `wallet=` kwarg is passed to save() — Wallet has no `wallet`
        field, and the object being updated is already the one resolved (and
        ownership-checked) by get_object().
        """
        wallet_id = self.kwargs['wallet_id']
        get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        serializer.save()

    def perform_destroy(self, instance):
        """
        Called when DELETE request is processed. Soft-deletes the wallet by
        setting is_archived=True, preserving the wallet and its transactions
        for historical/reporting purposes instead of hard-cascading deletes.
        """
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        wallet.is_archived = True
        wallet.save()


class WalletTransactionList(generics.ListCreateAPIView):
    """
    API endpoint for listing transactions in a wallet or creating new transactions.

    Endpoints:
        GET /wallets/{wallet_id}/transactions/ - List transactions (with optional month/year filter)
        POST /wallets/{wallet_id}/transactions/ - Create new transaction

    Query Parameters (for GET), two mutually exclusive modes:
        month: Month number (1-12), defaults to current month
        year:  Year number, defaults to current year
      -- or --
        date_from: Inclusive lower bound, YYYY-MM-DD
        date_to:   Inclusive upper bound, YYYY-MM-DD

    If either date_from or date_to is supplied, the explicit range wins and
    month/year are ignored. Invalid values return 400, not 500.

    Work-list flags (true/false), which also switch off the month default:
        awaiting_refund: only rows with money still expected back
        uncategorized:   only rows with no category (transfers left out)

    Examples:
        GET /wallets/1/transactions/?month=11&year=2025
        GET /wallets/1/transactions/?date_from=2025-11-01&date_to=2026-01-31

    The endpoint automatically filters transactions to:
    1. Only show transactions from the specified wallet
    2. Only show transactions where the requesting user owns the wallet (security)
    3. Only show transactions inside the requested period

    The response is intentionally unpaginated: callers compute income/expense
    totals client-side over the full result set.
    """
    serializer_class = TransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """
        Returns transactions filtered by wallet ownership and date range.

        Filters:
        1. wallet: Only transactions from the specified wallet
        2. user: Only transactions from wallets owned by the authenticated user
        3. date range: either an explicit date_from/date_to window, or the
           month/year pair (defaulting to the current month).

        select_related/prefetch_related are needed because TransactionSerializer
        nests `category` and `tags` on every row.
        """
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        queryset = (
            Transaction.objects.filter(wallet=wallet)
            .select_related('category', 'transfer_peer__wallet')
            .prefetch_related('tags')
        )

        params = self.request.query_params
        date_from = _param_date(params, 'date_from')
        date_to = _param_date(params, 'date_to')

        # Work lists for the catch-up screen. Either flag drops the default
        # current-month window, so the list covers all dates unless a range
        # is also given.
        awaiting_refund = _param_bool(params, 'awaiting_refund')
        uncategorized = _param_bool(params, 'uncategorized')
        if awaiting_refund:
            queryset = queryset.filter(refund_received__lt=F('refund_expected'))
        if uncategorized:
            # Transfers carry no category by design, so they are not "to fix".
            queryset = queryset.filter(category__isnull=True, transfer_ref__isnull=True)

        # Explicit range mode takes precedence over month/year.
        if date_from or date_to or awaiting_refund or uncategorized:
            if date_from and date_to and date_from > date_to:
                raise ValidationError({'date_from': "Must be on or before date_to."})
            if date_from:
                queryset = queryset.filter(date__date__gte=date_from)
            if date_to:
                queryset = queryset.filter(date__date__lte=date_to)
            return queryset

        month = _param_int(params, 'month', minimum=1, maximum=12)
        year = _param_int(params, 'year', minimum=1, maximum=9999)

        now = timezone.now()
        if month is None:
            month = now.month
        if year is None:
            year = now.year

        # Filter by month and year using Django's date lookup expressions
        queryset = queryset.filter(date__month=month, date__year=year)
        return queryset

    def perform_create(self, serializer):
        """
        Called when creating a new transaction.

        Automatically sets:
        - wallet: The wallet from the URL parameter
        - created_by: The authenticated user

        This prevents users from creating transactions in other users' wallets
        or spoofing the creator.
        """
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        serializer.save(wallet=wallet, created_by=self.request.user)

    def get_serializer_context(self):
        """
        Adds the wallet object to the serializer's context.

        The TransactionSerializer's validate() method uses this context to
        check that the transaction currency matches the wallet currency.
        """
        context = super().get_serializer_context()
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        context.update({"wallet": wallet})
        return context


class WalletTransactionDetail(generics.RetrieveUpdateDestroyAPIView):
    """
    API endpoint for retrieving, updating, or deleting a specific transaction.

    Endpoints:
        GET /wallets/{wallet_id}/transactions/{pk}/ - Retrieve transaction
        PUT /wallets/{wallet_id}/transactions/{pk}/ - Replace transaction
        PATCH /wallets/{wallet_id}/transactions/{pk}/ - Partially update transaction
        DELETE /wallets/{wallet_id}/transactions/{pk}/ - Delete transaction

    Security: The get_queryset() method ensures that:
    1. The wallet belongs to the authenticated user
    2. The transaction belongs to that wallet

    This prevents users from accessing transactions from other users' wallets.
    """
    serializer_class = TransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """
        Returns transactions filtered to only include those from the user's wallet.

        This ensures users can only view/edit/delete their own transactions.
        """
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        return Transaction.objects.filter(wallet=wallet)


class WalletList(generics.ListCreateAPIView):
    """
    API endpoint for listing all wallets or creating a new wallet.

    Endpoints:
        GET /wallets/ - List user's wallets
        POST /wallets/ - Create new wallet

    Security: Filters wallets to only show those owned by the authenticated user.
    When creating a wallet, automatically sets the owner to the authenticated user.
    """
    serializer_class = WalletSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """
        Returns only wallets owned by the authenticated user, annotated with
        `calculated_balance` so WalletSerializer.get_balance can read it
        without issuing one aggregate query per wallet.
        """
        return Wallet.objects.filter(user=self.request.user, is_archived=False).annotate(
            calculated_balance=F('initial_value') + Coalesce(
                Sum('transactions__amount'),
                Decimal('0'),
                output_field=DecimalField(max_digits=12, decimal_places=2),
            )
        )

    def perform_create(self, serializer):
        """
        Creates wallet with the authenticated user as the owner.
        """
        serializer.save(user=self.request.user)


class TransactionDetail(generics.RetrieveUpdateDestroyAPIView):
    """
    API endpoint for retrieving, updating, or deleting a transaction by ID.

    Endpoints:
        GET /transactions/{id}/ - Retrieve transaction
        PUT /transactions/{id}/ - Replace transaction
        PATCH /transactions/{id}/ - Partially update transaction
        DELETE /transactions/{id}/ - Delete transaction

    Security: Filters transactions to only those from wallets owned by the
    authenticated user.
    """
    serializer_class = TransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """
        Returns transactions from wallets owned by the authenticated user.
        """
        user_wallets = Wallet.objects.filter(user=self.request.user)
        return Transaction.objects.filter(wallet__in=user_wallets)

    def get_serializer_context(self):
        """
        Adds the wallet object to the serializer's context for validation.
        """
        context = super().get_serializer_context()
        transaction = self.get_object()
        context.update({"wallet": transaction.wallet})
        return context


class TransactionCreate(generics.CreateAPIView):
    """
    API endpoint for creating a new transaction.

    Endpoint:
        POST /transactions/ - Create new transaction

    The request must include the wallet ID to associate the transaction with.
    Security: Verifies that the wallet belongs to the authenticated user.
    """
    serializer_class = TransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def perform_create(self, serializer):
        """
        Creates transaction and verifies wallet ownership.
        """
        wallet_id = self.request.data.get('wallet')
        if not wallet_id:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"wallet": "This field is required."})

        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        serializer.save(wallet=wallet, created_by=self.request.user)

    def get_serializer_context(self):
        """
        Adds the wallet object to the serializer's context for validation.
        """
        context = super().get_serializer_context()
        wallet_id = self.request.data.get('wallet')
        if wallet_id:
            try:
                wallet = Wallet.objects.get(id=wallet_id, user=self.request.user)
                context.update({"wallet": wallet})
            except Wallet.DoesNotExist:
                pass
        return context

class UserCategoryList(generics.ListCreateAPIView):
    """
    List all user's categories or create a new one.

    GET /api/wallets/categories/ - List all categories
    POST /api/wallets/categories/ - Create new category

    DRF EDUCATIONAL NOTE - generics.ListCreateAPIView
    =================================================
    This class combines:
    - ListModelMixin: Provides list() method for GET requests
    - CreateModelMixin: Provides create() method for POST requests
    - GenericAPIView: Base class with queryset/serializer handling

    Why not ViewSet?
    ================
    ViewSet combines all CRUD operations into one class with automatic routing.
    We use separate APIViews because:
    1. More explicit URL patterns in urls.py
    2. Easier to understand for learning DRF
    3. Fine-grained control over each endpoint
    4. Better for simple CRUD without complex routing

    Use ViewSet when:
    - You need all CRUD operations with consistent patterns
    - Using routers for automatic URL generation
    - Building larger APIs with many resources

    Query Parameters:
    - include_hidden=true: Also return is_visible=False categories
    """
    serializer_class = CategorySerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """
        DRF EDUCATIONAL NOTE - Permission Classes vs Queryset Filtering
        ===============================================================
        Permission classes (IsAuthenticated) control ACCESS to the endpoint.
        Queryset filtering controls WHAT DATA the user can see.

        Both are needed for proper security:
        1. IsAuthenticated: Reject unauthenticated requests (401)
        2. Queryset filter: Only return user's own data (data isolation)

        Without queryset filtering, an authenticated user could see
        everyone's data - a major security flaw!
        """
        include_hidden = self.request.query_params.get('include_hidden', 'false').lower() == 'true'

        queryset = TransactionCategory.objects.filter(
            user=self.request.user,
            is_archived=False
        ).annotate(transaction_count=Count('transactions'))

        if not include_hidden:
            queryset = queryset.filter(is_visible=True)

        return queryset

    def perform_create(self, serializer):
        """
        DRF EDUCATIONAL NOTE - perform_create() Hook
        ============================================
        This method is called after validation but before saving.
        It's the ideal place to:
        - Set the user from the request (avoiding client manipulation)
        - Add computed fields
        - Perform side effects (logging, notifications)

        The serializer.save() call triggers the serializer's create() method
        and passes any kwargs as additional data.
        """
        serializer.save(user=self.request.user)


class UserTagList(generics.ListCreateAPIView):
    """
    List all user's tags or create a new one.

    GET /api/wallets/tags/ - List all tags
    POST /api/wallets/tags/ - Create new tag

    DRF EDUCATIONAL NOTE - Authentication Classes
    =============================================
    authentication_classes = [JWTAuthentication] specifies HOW we
    authenticate users. Options include:

    - SessionAuthentication: Uses Django sessions (cookies)
    - BasicAuthentication: HTTP Basic Auth (username:password in header)
    - TokenAuthentication: DRF's built-in token auth
    - JWTAuthentication: JSON Web Tokens (stateless, scalable)

    We use JWT because:
    1. Stateless: No server-side session storage needed
    2. Scalable: Works across multiple servers without session sync
    3. Mobile-friendly: No cookies required
    4. Contains user info in the token itself (after verification)

    Query Parameters:
    - include_hidden=true: Also return is_visible=False tags
    """
    serializer_class = TagSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """Return tags for authenticated user only."""
        include_hidden = self.request.query_params.get('include_hidden', 'false').lower() == 'true'

        queryset = UserTransactionTag.objects.filter(
            user=self.request.user
        ).annotate(transaction_count=Count('transactions'))

        if not include_hidden:
            queryset = queryset.filter(is_visible=True)

        return queryset

    def perform_create(self, serializer):
        """Set user automatically."""
        serializer.save(user=self.request.user)



class UserTagDetail(generics.RetrieveUpdateDestroyAPIView):
    """
    Retrieve, update, or delete a tag.

    GET /api/tags/{id}/ - Get tag details
    PUT /api/tags/{id}/ - Update tag
    DELETE /api/tags/{id}/ - Delete tag
    """
    serializer_class = TagSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """Return only user's tags, annotated with transaction_count."""
        return UserTransactionTag.objects.filter(
            user=self.request.user
        ).annotate(transaction_count=Count('transactions'))


class UserCategoryDetail(generics.RetrieveUpdateDestroyAPIView):
    """
    Retrieve, update, or delete a category.

    GET /api/wallets/categories/{id}/ - Get category details
    PUT /api/wallets/categories/{id}/ - Update category (full replace)
    PATCH /api/wallets/categories/{id}/ - Partial update
    DELETE /api/wallets/categories/{id}/ - Archive category (soft delete)
    """
    serializer_class = CategorySerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        """Return only user's own categories, annotated with transaction_count."""
        return TransactionCategory.objects.filter(
            user=self.request.user
        ).annotate(transaction_count=Count('transactions'))

    def perform_destroy(self, instance):
        """
        DRF EDUCATIONAL NOTE - Soft Delete Pattern
        ==========================================
        Instead of actually deleting, we set is_archived=True.

        Benefits:
        - Preserves historical data for reporting
        - Transactions keep their category reference
        - Can be "undeleted" if needed
        - Audit trail maintained
        """
        instance.is_archived = True
        instance.save()


class CSVParseView(APIView):
    """
    Parse a CSV file and return column information for mapping.

    POST /api/wallets/{wallet_id}/import/parse/

    This is Step 1 of CSV import - analyzes the CSV and returns:
    - Column names
    - Sample rows
    - Unique values per column (for filter dropdowns)
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)

        serializer = CSVParseSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        csv_file = serializer.validated_data['file']
        service = GenericCSVImportService(request.user, wallet, csv_file)

        try:
            result = service.parse()
            return Response(result)
        except Exception as e:
            return Response(
                {"success": False, "error": str(e)},
                status=status.HTTP_400_BAD_REQUEST
            )


class CSVExecuteView(APIView):
    """
    Execute CSV import with the provided column mapping and configuration.

    POST /api/wallets/{wallet_id}/import/execute/

    This is Step 2 of CSV import - imports transactions using the mapping
    provided by the user after reviewing the parse results.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)

        # Parse JSON fields from FormData (they come as strings)
        # Create a regular dict from request.data
        data = {
            'file': request.data.get('file')
        }

        # Plain (non-JSON) scalar field. Omit when blank so the serializer
        # default ('auto') applies instead of failing the choice validation.
        if request.data.get('date_format'):
            data['date_format'] = request.data['date_format']
        if request.data.get('date_from'):
            data['date_from'] = request.data['date_from']
        if request.data.get('date_to'):
            data['date_to'] = request.data['date_to']

        ai_categories = None
        rules = None
        try:
            # Parse JSON strings to Python objects
            if 'column_mapping' in request.data:
                data['column_mapping'] = json.loads(request.data['column_mapping'])
            if 'amount_config' in request.data:
                data['amount_config'] = json.loads(request.data['amount_config'])
            if 'filters' in request.data:
                data['filters'] = json.loads(request.data['filters'])
            if 'ai_categories' in request.data:
                ai_categories = json.loads(request.data['ai_categories'])
            if 'rules' in request.data:
                rules = json.loads(request.data['rules'])
        except json.JSONDecodeError as e:
            return Response(
                {"error": f"Invalid JSON in request: {str(e)}"},
                status=status.HTTP_400_BAD_REQUEST
            )

        serializer = CSVExecuteSerializer(data=data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        csv_file = serializer.validated_data['file']
        column_mapping = serializer.validated_data['column_mapping']
        amount_config = serializer.validated_data['amount_config']
        filters = serializer.validated_data.get('filters', [])
        date_format = serializer.validated_data.get('date_format', 'auto')
        date_from = serializer.validated_data.get('date_from')
        date_to = serializer.validated_data.get('date_to')

        # Only pass a dict through (None => legacy auto-create behavior).
        if not isinstance(ai_categories, dict):
            ai_categories = None
        if not isinstance(rules, list):
            rules = None

        service = GenericCSVImportService(request.user, wallet, csv_file)
        try:
            result = service.execute(
                column_mapping, amount_config, filters,
                ai_categories=ai_categories, rules=rules,
                date_format=date_format,
                date_from=date_from, date_to=date_to,
            )
        except Exception:
            # A malformed CSV (bad encoding, unparseable date, missing column,
            # ...) is a client-data problem, not a server fault. Match the
            # parse endpoint and report it as 400 rather than a 500.
            #
            # The traceback goes to the log, not to the client: str(e) on an
            # arbitrary exception can leak file paths, SQL, or model internals.
            logger.exception("CSV import execute failed")
            return Response(
                {
                    "success": False,
                    "error": "Could not import this CSV file. Check the file and "
                             "your column mapping, then try again.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if result.get('success'):
            return Response(result)
        else:
            return Response(result, status=status.HTTP_400_BAD_REQUEST)


class CSVCategorizeView(APIView):
    """POST /api/wallets/{wallet_id}/import/categorize/ — AI category suggestions per unique row.

    Same request shape as execute (file + column_mapping + amount_config + filters),
    but instead of importing, returns one AI-suggested category per UNIQUE description
    of the rows that need categorizing. The frontend shows these for review/override,
    then echoes the (possibly edited) map back to execute as `ai_categories`.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)

        data = {"file": request.data.get("file")}
        try:
            for field in ("column_mapping", "amount_config", "filters"):
                if field in request.data:
                    data[field] = json.loads(request.data[field])
        except json.JSONDecodeError as e:
            return Response({"error": f"Invalid JSON in request: {str(e)}"},
                            status=status.HTTP_400_BAD_REQUEST)

        serializer = CSVExecuteSerializer(data=data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        service = GenericCSVImportService(
            request.user, wallet, serializer.validated_data["file"]
        )
        try:
            uniques = service.collect_signatures(
                serializer.validated_data["column_mapping"],
                serializer.validated_data["amount_config"],
                serializer.validated_data.get("filters", []),
            )
        except Exception as e:
            return Response({"success": False, "error": str(e)},
                            status=status.HTTP_400_BAD_REQUEST)

        categories = TransactionCategory.objects.filter(
            user=request.user, is_archived=False, is_visible=True
        )
        by_name = {c.name.lower(): c for c in categories}
        names = [c.name for c in categories]

        # Apply the user's learned rules first: these skip the LLM entirely,
        # so known merchants and old categories are free, instant, and
        # consistent. Only unknown groups go to the model.
        resolved = {}   # key -> (category, keyword, source)
        to_llm = []
        for u in uniques:
            if u["kind"] == "source_category":
                category = service.match_source_category(u["signature"])
                if category is not None:
                    resolved[u["key"]] = (category, u["signature"], "rule")
                    continue
                examples = "; ".join(u["examples"][:5])
                text = f'Category "{u["signature"]}" from another app'
                if examples:
                    text += f" (examples: {examples})"
                to_llm.append((u["key"], text))
                continue
            match = service.match_rule(u["signature"])
            if match is not None:
                keyword, category = match
                resolved[u["key"]] = (category, keyword, "rule")
            else:
                to_llm.append((u["key"], u["signature"]))

        mapping, warning, quota_exceeded, ai_unavailable = categorize_signatures(
            request.user, to_llm, names, context=learning_context(request.user)
        )
        for key, name in mapping.items():
            cat = by_name.get(name.lower())
            if cat:
                resolved[key] = (cat, None, "ai")

        suggestions = []
        for u in uniques:
            cat, keyword, source = resolved.get(u["key"], (None, None, None))
            if keyword is None:
                keyword = (
                    u["signature"] if u["kind"] == "source_category"
                    else suggest_keyword(u["keyword_text"])
                )
            suggestions.append({
                "key": u["key"],
                "signature": u["signature"],
                "count": u["count"],
                "kind": u["kind"],
                "examples": u["examples"],
                "category_id": str(cat.id) if cat else None,
                "category_name": cat.name if cat else None,
                "keyword": keyword,
                "source": source,
            })

        return Response({
            "suggestions": suggestions,
            "usage_warning": warning,
            "quota_exceeded": quota_exceeded,
            "ai_unavailable": ai_unavailable,
        })


# --- Receipt / statement scan -------------------------------------------
# Row and token caps for the scan endpoint. A PDF statement page can hold far
# more transactions than one screenshot, so PDFs get a higher row cap and more
# output tokens than images.
_SCAN_IMAGE_ROW_CAP = 50
_SCAN_PDF_ROW_CAP = 300
_SCAN_IMAGE_MAX_TOKENS = 4000
_SCAN_PDF_MAX_TOKENS = 16000

_SCAN_CURRENCIES = {c[0] for c in CURRENCY_CHOICES}


def _scan_system_prompt(category_names, row_cap):
    """System prompt that pins the fixed JSON shape and the reading rules."""
    today = timezone.now().strftime("%Y-%m-%d")
    categories = ", ".join(category_names) if category_names else "(none)"
    return (
        "You read receipt photos, banking-app screenshots, and bank statement "
        "pages and extract the transactions in them. "
        f"Today's date is {today}.\n"
        "Reply with ONLY a JSON object of this exact shape and nothing else:\n"
        '{"rows": [{"date": "YYYY-MM-DD", "amount": "-12.34", "note": "short '
        'description", "currency": "pln", "category": "", "confidence": "high"}]}\n'
        "Rules:\n"
        "- Dates are day-first (DD/MM/YYYY). \"Today\" and \"Yesterday\" resolve "
        f"against today's date above. Always output each date as YYYY-MM-DD.\n"
        "- Amounts may use a decimal comma; output them with a decimal point. "
        "Expenses are negative, income is positive.\n"
        "- note is a short description of the transaction (merchant or payee).\n"
        "- currency is a three-letter lowercase code (usd, eur, gbp, pln).\n"
        "- category must be ONE name chosen verbatim from this list, or an empty "
        f'string "" if none clearly fit: {categories}\n'
        '- confidence is "high" or "low"; use "low" when the image is unclear or '
        "the amount or date is a guess.\n"
        "- Ignore account balances, running totals, and account numbers — extract "
        "only individual transactions.\n"
        f"- Return at most {row_cap} rows. If there are no transactions, return "
        '{"rows": []}.'
    )


def _scan_amount(value):
    """Parse a model-supplied amount into a signed 2-decimal Decimal, or None."""
    if value is None:
        return None
    text = str(value).strip().replace(" ", "")
    if not text:
        return None
    # A lone comma is a decimal separator; with a dot present it is a thousands
    # separator and is dropped.
    if "," in text and "." not in text:
        text = text.replace(",", ".")
    else:
        text = text.replace(",", "")
    try:
        amount = Decimal(text)
    except (InvalidOperation, ValueError):
        return None
    if not amount.is_finite() or amount == 0:
        return None
    return amount.quantize(Decimal("0.01"))


def _scan_date(value):
    """Return an ISO date string if value is a valid YYYY-MM-DD date, else None."""
    text = str(value or "").strip()
    try:
        return datetime.strptime(text, "%Y-%m-%d").date().isoformat()
    except (ValueError, TypeError):
        return None


def _scan_text_rules(user):
    """The user's text ImportCategoryRules, longest keyword first (most specific wins).

    Reuses the same whole-word matching the CSV import uses, so a merchant
    taught once categorizes scanned rows the same way it categorizes imports.
    """
    rules = []
    for r in ImportCategoryRule.objects.filter(
        user=user, match_on=ImportCategoryRule.MATCH_TEXT
    ).select_related("category"):
        keyword = match_text(r.keyword)
        if keyword:
            rules.append((keyword, r.category, keyword_pattern(keyword)))
    rules.sort(key=lambda rule: len(rule[0]), reverse=True)
    return rules


def _scan_match_rule(rules, note):
    """Return the category of the most specific text rule found in note, or None."""
    haystack = match_text(note)
    for _keyword, category, pattern in rules:
        if pattern.search(haystack):
            return category
    return None


def _resolve_scan_rows(user, wallet, content, categories, row_cap):
    """Turn the model's JSON reply into reviewed suggestion rows.

    Category per row: (a) a learned text rule matching the note wins; (b) else
    the model's category name if it matches one of the user's visible
    categories (case-insensitive); (c) else uncategorized. No category is ever
    created here. Each row is flagged for a currency other than the wallet's
    and for the model's own low-confidence signal.
    """
    data = _parse_json_map(content)
    raw_rows = data.get("rows") if isinstance(data, dict) else None
    if not isinstance(raw_rows, list):
        return []

    by_name = {c.name.lower(): c for c in categories}
    text_rules = _scan_text_rules(user)

    rows = []
    for raw in raw_rows[:row_cap]:
        if not isinstance(raw, dict):
            continue
        amount = _scan_amount(raw.get("amount"))
        if amount is None:
            continue
        note = str(raw.get("note") or "").strip()[:100]
        currency = str(raw.get("currency") or "").strip().lower()
        if currency not in _SCAN_CURRENCIES:
            currency = wallet.currency
        confidence = "low" if str(raw.get("confidence") or "").strip().lower() == "low" else "high"

        category = _scan_match_rule(text_rules, note)
        if category is None:
            category = by_name.get(str(raw.get("category") or "").strip().lower())

        rows.append({
            "date": _scan_date(raw.get("date")),
            "amount": str(amount),
            "note": note,
            "currency": currency,
            "category_id": str(category.id) if category else None,
            "category_name": category.name if category else None,
            "confidence": confidence,
            "flags": {
                "currency_mismatch": currency != wallet.currency,
                "low_confidence": confidence == "low",
            },
        })
    return rows


class WalletScanView(APIView):
    """POST /api/wallets/{wallet_id}/scan/ — read a receipt, screenshot or PDF.

    Accepts exactly one multipart file: an image (JPEG/PNG/WebP/GIF) or a PDF
    bank statement. Claude reads it and returns a list of suggested transaction
    rows for the user to confirm; one file can hold many transactions. Each row
    has a date, signed amount (positive = income, negative = expense), note,
    currency, a category suggestion and flags.

    The file is base64-encoded in memory, sent to Claude as an image or document
    block, and dropped — it is never written to the database or persisted,
    because screenshots and statements show account numbers and balances. This
    endpoint only reads: it creates no Transaction or ImportCategoryRule rows.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)

        serializer = ReceiptScanSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        upload = serializer.validated_data["file"]
        media_type = scan_media_type(upload)
        data = base64.standard_b64encode(upload.read()).decode("ascii")

        if media_type == SCAN_PDF_MEDIA_TYPE:
            source_block = {
                "type": "document",
                "source": {"type": "base64", "media_type": media_type, "data": data},
            }
            row_cap, max_tokens = _SCAN_PDF_ROW_CAP, _SCAN_PDF_MAX_TOKENS
        else:
            source_block = {
                "type": "image",
                "source": {"type": "base64", "media_type": media_type, "data": data},
            }
            row_cap, max_tokens = _SCAN_IMAGE_ROW_CAP, _SCAN_IMAGE_MAX_TOKENS

        categories = list(
            TransactionCategory.objects.filter(
                user=request.user, is_archived=False, is_visible=True
            )
        )
        messages = [
            {"role": "system", "content": _scan_system_prompt([c.name for c in categories], row_cap)},
            {
                "role": "user",
                "content": [
                    source_block,
                    {"type": "text", "text": "Extract the transactions in this file."},
                ],
            },
        ]

        # QuotaExceededError -> HTTP 429 via the global handler, same as chat.
        # Any other provider failure (credentials, network, outage) -> 503.
        try:
            response, warning = ai_service.complete(
                request.user, "receipt_scan", messages, max_tokens=max_tokens
            )
        except QuotaExceededError:
            raise
        except Exception:
            logger.exception("AI receipt scan failed")
            return Response(
                {"detail": "The AI service is unavailable right now.", "code": "ai_unavailable"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        rows = _resolve_scan_rows(request.user, wallet, response.content, categories, row_cap)
        return Response({"rows": rows, "usage_warning": warning})


class CSVExportView(APIView):
    """GET /api/wallets/{wallet_id}/export/ — download transactions as CSV.

    Optional filters (all independent, all combinable):
        month=M          restrict to calendar month M (1-12)
        year=Y           restrict to year Y
        date_from=YYYY-MM-DD / date_to=YYYY-MM-DD   inclusive range bounds

    Invalid values return 400 rather than a 500 from the ORM.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)
        qs = (
            Transaction.objects.filter(wallet=wallet)
            .select_related("category")
            .prefetch_related("tags")
            .order_by("-date")
        )

        params = request.query_params
        month = _param_int(params, "month", minimum=1, maximum=12)
        year = _param_int(params, "year", minimum=1, maximum=9999)
        date_from = _param_date(params, "date_from")
        date_to = _param_date(params, "date_to")

        if date_from and date_to and date_from > date_to:
            raise ValidationError({"date_from": "Must be on or before date_to."})

        # month and year apply independently — ?year=2026 alone exports the
        # whole year, ?month=6 alone exports every June.
        if month is not None:
            qs = qs.filter(date__month=month)
        if year is not None:
            qs = qs.filter(date__year=year)
        if date_from:
            qs = qs.filter(date__date__gte=date_from)
        if date_to:
            qs = qs.filter(date__date__lte=date_to)

        response = HttpResponse(content_type="text/csv")
        safe_name = "".join(c for c in wallet.name if c.isalnum() or c in ("-", "_")) or "wallet"
        response["Content-Disposition"] = f'attachment; filename="{safe_name}_transactions.csv"'

        writer = csv.writer(response)
        writer.writerow(["date", "amount", "currency", "note", "category", "tags"])
        for t in qs:
            writer.writerow([
                t.date.isoformat(),
                t.amount,                       # numeric — must NOT be escaped
                t.currency,
                _csv_safe(t.note),
                _csv_safe(t.category.name if t.category else ""),
                _csv_safe(";".join(tag.name for tag in t.tags.all())),
            ])
        return response


class UserDashboard(APIView):
    """
    Aggregated financial snapshot across all of the user's wallets.

    GET /api/dashboard/

    Returns: summary totals, per-wallet summaries, spending by category
    (this month), and a 6-month income/expense trend.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request):
        base_currency = request.query_params.get("base_currency", "").lower() or None
        if base_currency and base_currency not in {"usd", "eur", "gbp", "pln"}:
            base_currency = None
        data = DashboardService(request.user).user_summary(base_currency=base_currency)
        return Response(UserDashboardSerializer(data).data)


class WalletMetrics(APIView):
    """
    Deep-dive metrics for a single wallet.

    GET /api/wallets/{wallet_id}/metrics/

    Returns: lifetime stats, this-month income/expense/net, category
    breakdown over all transactions, and the 10 most recent transactions.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)
        data = DashboardService(request.user).wallet_summary(wallet)
        return Response(
            WalletDashboardSerializer(data, context={'request': request}).data
        )


class UserRecurringTransactionList(generics.ListAPIView):
    serializer_class = RecurringTransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        return RecurringTransaction.objects.filter(
            wallet__user=self.request.user
        ).select_related("wallet", "category", "created_by").prefetch_related("tags")


class WalletRecurringTransactionList(generics.ListCreateAPIView):
    serializer_class = RecurringTransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(
            Wallet, id=self.kwargs["wallet_id"], user=self.request.user
        )

    def get_queryset(self):
        return RecurringTransaction.objects.filter(wallet=self._get_wallet())

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["wallet"] = self._get_wallet()
        return ctx

    def perform_create(self, serializer):
        wallet = self._get_wallet()
        serializer.save(
            wallet=wallet,
            created_by=self.request.user,
            currency=wallet.currency,
        )


class WalletRecurringTransactionDetail(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = RecurringTransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(
            Wallet, id=self.kwargs["wallet_id"], user=self.request.user
        )

    def get_queryset(self):
        return RecurringTransaction.objects.filter(wallet=self._get_wallet())

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["wallet"] = self._get_wallet()
        return ctx


class RecurringTransactionExecutionList(generics.ListAPIView):
    serializer_class = RecurringTransactionExecutionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        wallet = get_object_or_404(
            Wallet, id=self.kwargs["wallet_id"], user=self.request.user
        )
        recurring = get_object_or_404(
            RecurringTransaction, id=self.kwargs["pk"], wallet=wallet
        )
        return RecurringTransactionExecution.objects.filter(
            recurring_transaction=recurring
        )

class TransactionCursorPagination(CursorPagination):
    page_size = 25
    ordering = ('-date', '-id')


class WalletTransactionSearch(generics.ListAPIView):
    serializer_class = TransactionSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]
    pagination_class = TransactionCursorPagination

    def get_queryset(self):
        wallet_id = self.kwargs['wallet_id']
        wallet = get_object_or_404(Wallet, id=wallet_id, user=self.request.user)
        queryset = Transaction.objects.filter(wallet=wallet).select_related('category').prefetch_related('tags')

        p = self.request.query_params

        if search := p.get('search'):
            queryset = queryset.filter(note__icontains=search)

        if category := _param_uuid(p, 'category'):
            queryset = queryset.filter(category__id=category)

        if tag := _param_uuid(p, 'tag'):
            queryset = queryset.filter(tags__id=tag).distinct()

        # Parsed rather than handed to the ORM raw, so bad input is a 400.
        date_from = _param_date(p, 'date_from')
        date_to = _param_date(p, 'date_to')
        min_amount = _param_decimal(p, 'min_amount')
        max_amount = _param_decimal(p, 'max_amount')

        if date_from and date_to and date_from > date_to:
            raise ValidationError({'date_from': "Must be on or before date_to."})
        if min_amount is not None and max_amount is not None and min_amount > max_amount:
            raise ValidationError({'min_amount': "Must be less than or equal to max_amount."})

        if date_from:
            queryset = queryset.filter(date__date__gte=date_from)

        if date_to:
            queryset = queryset.filter(date__date__lte=date_to)

        if min_amount is not None:
            queryset = queryset.filter(amount__gte=min_amount)

        if max_amount is not None:
            queryset = queryset.filter(amount__lte=max_amount)

        return queryset


class BudgetRuleList(generics.ListCreateAPIView):
    serializer_class = BudgetRuleSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(Wallet, id=self.kwargs["wallet_id"], user=self.request.user)

    def get_queryset(self):
        return BudgetRule.objects.filter(wallet=self._get_wallet()).select_related("category")

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["wallet"] = self._get_wallet()
        return ctx

    def perform_create(self, serializer):
        serializer.save(wallet=self._get_wallet())


class BudgetRuleDetail(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = BudgetRuleSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(Wallet, id=self.kwargs["wallet_id"], user=self.request.user)

    def get_queryset(self):
        return BudgetRule.objects.filter(wallet=self._get_wallet()).select_related("category")

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["wallet"] = self._get_wallet()
        return ctx


class BudgetOverrideList(generics.ListCreateAPIView):
    serializer_class = BudgetOverrideSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(Wallet, id=self.kwargs["wallet_id"], user=self.request.user)

    def get_queryset(self):
        return BudgetMonthOverride.objects.filter(wallet=self._get_wallet()).select_related("category")

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["wallet"] = self._get_wallet()
        return ctx

    def create(self, request, *args, **kwargs):
        wallet = self._get_wallet()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        vd = serializer.validated_data
        category_id = vd["category_id"]
        category = TransactionCategory.objects.get(id=category_id, user=wallet.user)

        obj, created = BudgetMonthOverride.objects.update_or_create(
            wallet=wallet,
            category=category,
            year=vd["year"],
            month=vd["month"],
            defaults={"amount": vd["amount"]},
        )
        out = BudgetOverrideSerializer(obj, context=self.get_serializer_context())
        return Response(out.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class BudgetOverrideDetail(generics.DestroyAPIView):
    serializer_class = BudgetOverrideSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def _get_wallet(self):
        return get_object_or_404(Wallet, id=self.kwargs["wallet_id"], user=self.request.user)

    def get_queryset(self):
        return BudgetMonthOverride.objects.filter(wallet=self._get_wallet())


class BudgetSummaryView(APIView):
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request, wallet_id):
        wallet = get_object_or_404(Wallet, id=wallet_id, user=request.user)

        try:
            month = int(request.query_params.get("month", datetime.now().month))
            year = int(request.query_params.get("year", datetime.now().year))
            month_start = date(year, month, 1)
        except ValueError:
            return Response(
                {"error": "Invalid month or year."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        rules = BudgetRule.objects.filter(
            wallet=wallet,
            start_date__lte=month_start,
        ).filter(
            Q(end_date__isnull=True) | Q(end_date__gte=month_start)
        ).select_related("category")

        overrides = {
            o.category_id: o
            for o in BudgetMonthOverride.objects.filter(wallet=wallet, year=year, month=month)
        }

        spending = {
            row["category_id"]: abs(row["total"])
            for row in Transaction.objects.filter(
                wallet=wallet,
                date__month=month,
                date__year=year,
                amount__lt=0,
            ).values("category_id").annotate(total=Sum("amount"))
        }

        items = []
        for rule in rules:
            if rule.category_id is None:
                continue
            override = overrides.get(rule.category_id)
            limit = override.amount if override else rule.amount
            spent = spending.get(rule.category_id, Decimal("0"))
            remaining = limit - spent
            items.append({
                "category": rule.category,
                "limit": limit,
                "spent": spent,
                "remaining": remaining,
                "is_over_budget": remaining < 0,
                "is_override": override is not None,
                "rule_id": rule.id,
                "override_id": override.id if override else None,
            })

        serializer = BudgetSummarySerializer(items, many=True)
        return Response(serializer.data)


class ExchangeRateView(APIView):
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request):
        base = request.query_params.get("base", "").lower()
        quote = request.query_params.get("quote", "").lower()
        date_str = request.query_params.get("date", str(date.today()))

        valid = {"usd", "eur", "gbp", "pln"}
        if base not in valid or quote not in valid:
            return Response(
                {"error": "Invalid currency. Must be one of: usd, eur, gbp, pln"},
                status=400,
            )

        try:
            rate_date = date.fromisoformat(date_str)
        except ValueError:
            return Response({"error": "Invalid date format. Use YYYY-MM-DD."}, status=400)

        try:
            rate = get_rate(base, quote, rate_date)
        except Exception:
            return Response({"error": "Failed to fetch exchange rate."}, status=503)

        return Response({"rate": str(rate), "date": str(rate_date)})


class UserProfileView(APIView):
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request):
        try:
            profile = UserProfile.objects.get(user=request.user)
            return Response({"preferred_currency": profile.preferred_currency})
        except UserProfile.DoesNotExist:
            return Response({"preferred_currency": None})

    def patch(self, request):
        serializer = UserProfileSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile, _ = UserProfile.objects.get_or_create(user=request.user)
        if "preferred_currency" in serializer.validated_data:
            profile.preferred_currency = serializer.validated_data["preferred_currency"]
        profile.save()
        return Response({"preferred_currency": profile.preferred_currency})


class WalletTransferView(APIView):
    """
    POST   /api/wallets/transfers/            — create a transfer
    PATCH  /api/wallets/transfers/{ref}/      — edit both legs
    DELETE /api/wallets/transfers/{ref}/      — delete both legs
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request):
        serializer = WalletTransferSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        debit, credit = serializer.save()
        debit_data = TransactionSerializer(
            Transaction.objects.select_related('transfer_peer__wallet').get(pk=debit.pk),
            context={'request': request},
        ).data
        credit_data = TransactionSerializer(
            Transaction.objects.select_related('transfer_peer__wallet').get(pk=credit.pk),
            context={'request': request},
        ).data
        return Response(
            {'transfer_ref': str(debit.transfer_ref), 'debit': debit_data, 'credit': credit_data},
            status=status.HTTP_201_CREATED,
        )

    def _get_pair(self, transfer_ref, user):
        legs = list(
            Transaction.objects.filter(
                transfer_ref=transfer_ref,
                wallet__user=user,
            ).select_related('wallet', 'transfer_peer__wallet')
        )
        if len(legs) != 2:
            return None, None
        debit = next((t for t in legs if t.amount < 0), None)
        credit = next((t for t in legs if t.amount > 0), None)
        return debit, credit

    def patch(self, request, transfer_ref):
        debit, credit = self._get_pair(transfer_ref, request.user)
        if debit is None:
            return Response(status=status.HTTP_404_NOT_FOUND)

        # Validate before touching anything: previously the raw request values
        # were assigned straight onto the model, so a bad date string or a
        # negative/zero amount either blew up with a 500 or silently corrupted
        # the pair's debit/credit signs.
        patch = WalletTransferPatchSerializer(data=request.data)
        patch.is_valid(raise_exception=True)
        data = patch.validated_data

        note = data.get('note', debit.note)
        date = data.get('date', debit.date)
        from_amount = data.get('from_amount')
        to_amount = data.get('to_amount')

        with db_transaction.atomic():
            debit.note = note
            debit.date = date
            if from_amount is not None:
                debit.amount = -from_amount
            debit.save()
            credit.note = note
            credit.date = date
            if to_amount is not None:
                credit.amount = to_amount
            credit.save()

        debit_data = TransactionSerializer(
            Transaction.objects.select_related('transfer_peer__wallet').get(pk=debit.pk),
            context={'request': request},
        ).data
        credit_data = TransactionSerializer(
            Transaction.objects.select_related('transfer_peer__wallet').get(pk=credit.pk),
            context={'request': request},
        ).data
        return Response({'transfer_ref': str(transfer_ref), 'debit': debit_data, 'credit': credit_data})

    def delete(self, request, transfer_ref):
        count, _ = Transaction.objects.filter(
            transfer_ref=transfer_ref,
            wallet__user=request.user,
        ).delete()
        if count == 0:
            return Response(status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)


class SavingsGoalViewSet(viewsets.ModelViewSet):
    serializer_class = SavingsGoalSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]
    lookup_field = "pk"

    def get_queryset(self):
        """Filter goals by wallet; ensure wallet belongs to user."""
        wallet_id = self.kwargs.get("wallet_pk")
        return SavingsGoal.objects.filter(
            wallet__id=wallet_id, wallet__user=self.request.user
        )

    def perform_create(self, serializer):
        """Set the wallet from the URL."""
        wallet_id = self.kwargs.get("wallet_pk")
        try:
            wallet = Wallet.objects.get(id=wallet_id, user=self.request.user)
        except Wallet.DoesNotExist:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Wallet not found or access denied.")
        serializer.save(wallet=wallet)

    def get_serializer_context(self):
        """Pass wallet to serializer context."""
        context = super().get_serializer_context()
        wallet_id = self.kwargs.get("wallet_pk")
        try:
            context["wallet"] = Wallet.objects.get(
                id=wallet_id, user=self.request.user
            )
        except Wallet.DoesNotExist:
            pass
        return context

    @action(
        detail=False,
        methods=["get"],
        permission_classes=[IsAuthenticated],
        url_path="summary",
    )
    def summary(self, request, wallet_pk=None):
        """Get monthly savings summary for a wallet."""
        from datetime import date

        try:
            month = int(request.query_params.get("month", 0))
            year = int(request.query_params.get("year", 0))
        except (ValueError, TypeError):
            return Response(
                {"error": "month and year must be integers"},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not month or not year:
            today = date.today()
            month = today.month
            year = today.year

        try:
            wallet = Wallet.objects.get(id=wallet_pk, user=request.user)
        except Wallet.DoesNotExist:
            return Response(
                {"error": "Wallet not found"}, status=status.HTTP_404_NOT_FOUND
            )

        summary_data = SavingsGoalService.get_monthly_summary(wallet, year, month)
        goals_qs = summary_data.pop("goals")
        goals_serialized = SavingsGoalSerializer(
            goals_qs, many=True, context=self.get_serializer_context()
        ).data

        response_data = {
            **summary_data,
            "goals": goals_serialized,
        }
        return Response(response_data, status=status.HTTP_200_OK)


from rest_framework.permissions import AllowAny


class HealthView(APIView):
    """Unauthenticated liveness probe for monitoring / systemd health checks."""
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"status": "ok"})


class AIQuotaView(APIView):
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get(self, request):
        return Response(ai_service.get_quota_status(request.user))


class AIChatView(APIView):
    """POST /api/ai/chat/  The money assistant.

    Body: {"messages": [{"role": "user"|"assistant", "content": "..."}, ...],
           "wallet_id": "<uuid>" (optional: limit the data to one wallet)}
    Returns {"reply": "...", "usage_warning": {...} | null}.
    The browser keeps the chat history and sends it with each question.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request):
        chat, error = insights.validate_chat(request.data.get("messages"))
        if error:
            return Response({"detail": error}, status=status.HTTP_400_BAD_REQUEST)

        wallet = None
        wallet_id = request.data.get("wallet_id")
        if wallet_id:
            try:
                wallet = Wallet.objects.get(id=uuid.UUID(str(wallet_id)), user=request.user)
            except (ValueError, Wallet.DoesNotExist):
                return Response({"detail": "Wallet not found."}, status=status.HTTP_404_NOT_FOUND)

        context = insights.build_context(request.user, wallet=wallet)
        messages = insights.build_messages(context, chat)
        # QuotaExceededError -> HTTP 429 via the global exception handler.
        try:
            response, warning = ai_service.complete(request.user, "chat", messages)
        except QuotaExceededError:
            raise
        except Exception:
            logger.exception("AI chat failed")
            return Response(
                {"detail": "The AI service is unavailable right now.", "code": "ai_unavailable"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        reply = (response.content or "").strip()
        if not reply:
            reply = "I could not answer that. Try asking in another way."
        return Response({"reply": reply, "usage_warning": warning})


class CategorizeView(APIView):
    """POST /api/wallets/categorize/  {"note": "..."} -> best-matching user category."""
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request):
        note = (request.data.get("note") or "").strip()
        if not note:
            return Response({"detail": "note is required"}, status=400)

        categories = list(
            TransactionCategory.objects.filter(
                user=request.user, is_archived=False, is_visible=True
            )
        )
        names = [c.name for c in categories]
        system = (
            "You categorize personal-finance transactions. Given a short note, "
            "reply with EXACTLY ONE category name chosen verbatim from this list, "
            "or 'Uncategorized' if none fit. Reply with only the category name.\n"
            f"Categories: {', '.join(names) if names else '(none)'}"
        )
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": note},
        ]
        # QuotaExceededError -> HTTP 429 via the global handler from B3a.
        # Any other provider failure (credentials, network, outage) -> 503.
        try:
            response, warning = ai_service.complete(request.user, "auto_categorize", messages)
        except QuotaExceededError:
            raise
        except Exception:
            logger.exception("AI category suggestion failed")
            return Response(
                {"detail": "The AI service is unavailable right now.", "code": "ai_unavailable"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        guess = (response.content or "").strip().strip('".')
        match = next((c for c in categories if c.name.lower() == guess.lower()), None)
        suggestion = {"id": str(match.id), "name": match.name} if match else None
        return Response({"suggestion": suggestion, "usage_warning": warning})


class ImportCategoryRuleList(generics.ListCreateAPIView):
    """GET/POST /api/wallets/import-rules/ — the user's learned CSV categorization rules."""
    serializer_class = ImportCategoryRuleSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        return ImportCategoryRule.objects.filter(
            user=self.request.user
        ).select_related("category")


class ImportCategoryRuleDetail(generics.RetrieveUpdateDestroyAPIView):
    """GET/PATCH/DELETE /api/wallets/import-rules/{id}/ — view, change or forget a rule."""
    serializer_class = ImportCategoryRuleSerializer
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def get_queryset(self):
        return ImportCategoryRule.objects.filter(user=self.request.user).select_related("category")


class ApplyRuleView(APIView):
    """POST /api/wallets/import-rules/apply/ — spread a category to similar transactions.

    Body: {category_id, keyword | note, include_categorized=false,
    dry_run=false, remember=true}. Without a keyword, one is guessed from
    note (the same guess the import review step makes). With dry_run, nothing
    changes and the response says how many transactions would change.
    Response: {keyword, matched, updated, samples, rule_id}.
    """
    permission_classes = [IsAuthenticated]
    authentication_classes = [JWTAuthentication]

    def post(self, request):
        serializer = ApplyRuleSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        keyword = (data.get("keyword") or "").strip() or suggest_keyword(data.get("note") or "")
        result = apply_rule(
            request.user,
            keyword,
            data["category_id"],
            include_categorized=data["include_categorized"],
            dry_run=data["dry_run"],
            remember=data["remember"],
        )
        return Response(result)
