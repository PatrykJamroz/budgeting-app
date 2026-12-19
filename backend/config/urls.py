"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import path, include
from .views import CustomTokenObtainPairView
from rest_framework_simplejwt.views import (
    TokenRefreshView,
)
from wallets.views import (
    TransactionCreate, TransactionDetail, UserDashboard,
    ExchangeRateView, UserProfileView, HealthView, AIQuotaView, AIChatView,
)

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include([path('wallets/', include('wallets.urls'))])),
    path('api/transactions/', TransactionCreate.as_view(), name='transaction-create'),
    path('api/transactions/<uuid:pk>/', TransactionDetail.as_view(), name='transaction-detail'),
    path('api/dashboard/', UserDashboard.as_view(), name='user-dashboard'),
    path('api/exchange-rates/', ExchangeRateView.as_view(), name='exchange-rates'),
    path('api/profile/', UserProfileView.as_view(), name='user-profile'),
    path('api/health/', HealthView.as_view(), name='health'),
    path('api/ai/quota/', AIQuotaView.as_view(), name='ai-quota'),
    path('api/ai/chat/', AIChatView.as_view(), name='ai-chat'),
    path('api/token/', CustomTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('api/token/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
]
