from django.urls import path
from .views import (
    WalletList, WalletDetail,
    WalletTransactionList, WalletTransactionDetail,
    WalletTransactionSearch,
    UserCategoryList, UserCategoryDetail,
    UserTagList, UserTagDetail,
    TransactionDetail, TransactionCreate,
    CSVParseView, CSVExecuteView, CSVCategorizeView, CSVExportView,
    WalletScanView,
    WalletMetrics,
    UserRecurringTransactionList,
    WalletRecurringTransactionList, WalletRecurringTransactionDetail,
    RecurringTransactionExecutionList,
    BudgetRuleList, BudgetRuleDetail,
    BudgetOverrideList, BudgetOverrideDetail,
    BudgetSummaryView,
    WalletTransferView,
    SavingsGoalViewSet,
    CategorizeView,
    ImportCategoryRuleList, ImportCategoryRuleDetail, ApplyRuleView,
)

urlpatterns = [
    path('categorize/', CategorizeView.as_view(), name='categorize'),

    # Wallet routes
    path('', WalletList.as_view(), name='wallet-list'),
    path('<uuid:wallet_id>/', WalletDetail.as_view(), name='wallet-detail'),

    # Transaction routes (nested under wallet)
    path('<uuid:wallet_id>/transactions/', WalletTransactionList.as_view(), name='wallet-transaction-list'),
    path('<uuid:wallet_id>/transactions/search/', WalletTransactionSearch.as_view(), name='wallet-transaction-search'),
    path('<uuid:wallet_id>/transactions/<uuid:pk>/', WalletTransactionDetail.as_view(), name='wallet-transaction-detail'),

    # Per-wallet metrics
    path('<uuid:wallet_id>/metrics/', WalletMetrics.as_view(), name='wallet-metrics'),

    # Category routes (NOT nested - user-scoped)
    path('categories/', UserCategoryList.as_view(), name='category-list'),
    path('categories/<uuid:pk>/', UserCategoryDetail.as_view(), name='category-detail'),

    path('tags/', UserTagList.as_view(), name='tag-list'),
    path('tags/<uuid:pk>/', UserTagDetail.as_view(), name='tag-detail'),

    # Direct transaction routes
    path('transactions/', TransactionCreate.as_view(), name='transaction-create'),
    path('transactions/<uuid:pk>/', TransactionDetail.as_view(), name='transaction-detail'),

    # CSV import routes
    path('<uuid:wallet_id>/import/parse/', CSVParseView.as_view(), name='csv-import-parse'),
    path('<uuid:wallet_id>/import/execute/', CSVExecuteView.as_view(), name='csv-import-execute'),
    path('<uuid:wallet_id>/import/categorize/', CSVCategorizeView.as_view(), name='csv-import-categorize'),
    path('import-rules/', ImportCategoryRuleList.as_view(), name='import-rule-list'),
    path('import-rules/apply/', ApplyRuleView.as_view(), name='import-rule-apply'),
    path('import-rules/<uuid:pk>/', ImportCategoryRuleDetail.as_view(), name='import-rule-detail'),
    path('<uuid:wallet_id>/export/', CSVExportView.as_view(), name='csv-export'),

    # Receipt / statement scan
    path('<uuid:wallet_id>/scan/', WalletScanView.as_view(), name='wallet-scan'),

    # Recurring transaction routes
    path('recurring/', UserRecurringTransactionList.as_view(), name='user-recurring-list'),
    path('<uuid:wallet_id>/recurring/', WalletRecurringTransactionList.as_view(), name='wallet-recurring-list'),
    path('<uuid:wallet_id>/recurring/<uuid:pk>/', WalletRecurringTransactionDetail.as_view(), name='wallet-recurring-detail'),
    path('<uuid:wallet_id>/recurring/<uuid:pk>/executions/', RecurringTransactionExecutionList.as_view(), name='wallet-recurring-executions'),

    # Budget routes
    path('<uuid:wallet_id>/budgets/', BudgetRuleList.as_view(), name='budget-rule-list'),
    path('<uuid:wallet_id>/budgets/summary/', BudgetSummaryView.as_view(), name='budget-summary'),
    path('<uuid:wallet_id>/budgets/overrides/', BudgetOverrideList.as_view(), name='budget-override-list'),
    path('<uuid:wallet_id>/budgets/overrides/<uuid:pk>/', BudgetOverrideDetail.as_view(), name='budget-override-detail'),
    path('<uuid:wallet_id>/budgets/<uuid:pk>/', BudgetRuleDetail.as_view(), name='budget-rule-detail'),

    # Savings goals routes (nested under wallet)
    path('<uuid:wallet_pk>/goals/', SavingsGoalViewSet.as_view({'get': 'list', 'post': 'create'}), name='savings-goal-list'),
    path('<uuid:wallet_pk>/goals/summary/', SavingsGoalViewSet.as_view({'get': 'summary'}), name='savings-goal-summary'),
    path('<uuid:wallet_pk>/goals/<uuid:pk>/', SavingsGoalViewSet.as_view({'get': 'retrieve', 'patch': 'partial_update', 'delete': 'destroy'}), name='savings-goal-detail'),

    # Transfer routes
    path('transfers/', WalletTransferView.as_view(), name='transfer-create'),
    path('transfers/<uuid:transfer_ref>/', WalletTransferView.as_view(), name='transfer-detail'),
]