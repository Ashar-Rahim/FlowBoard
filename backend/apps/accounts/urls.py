from django.urls import path

from . import views

app_name = "auth"

urlpatterns = [
    path("register/", views.RegisterView.as_view(), name="register"),
    path("login/", views.LoginView.as_view(), name="login"),
    path("login/demo/", views.DemoLoginView.as_view(), name="login-demo"),
    path("login/2fa/", views.TwoFactorLoginView.as_view(), name="login-2fa"),
    path("refresh/", views.RefreshView.as_view(), name="refresh"),
    path("logout/", views.LogoutView.as_view(), name="logout"),
    path("verify-email/", views.VerifyEmailView.as_view(), name="verify-email"),
    path("verify-email/resend/", views.ResendVerificationView.as_view(), name="verify-resend"),
    path("password/forgot/", views.PasswordForgotView.as_view(), name="password-forgot"),
    path("password/reset/", views.PasswordResetView.as_view(), name="password-reset"),
    path("me/", views.MeView.as_view(), name="me"),
    path("me/avatar/", views.AvatarView.as_view(), name="avatar"),
    path("2fa/setup/", views.TwoFactorSetupView.as_view(), name="2fa-setup"),
    path("2fa/enable/", views.TwoFactorEnableView.as_view(), name="2fa-enable"),
    path("2fa/disable/", views.TwoFactorDisableView.as_view(), name="2fa-disable"),
    path("2fa/", views.TwoFactorStatusView.as_view(), name="2fa-status"),
    path("2fa/backup-codes/", views.BackupCodesView.as_view(), name="2fa-backup-codes"),
    path("password/change/", views.PasswordChangeView.as_view(), name="password-change"),
    path("email/change/", views.EmailChangeView.as_view(), name="email-change"),
    path("sessions/", views.SessionListView.as_view(), name="sessions"),
    path(
        "sessions/revoke-others/",
        views.SessionRevokeOthersView.as_view(),
        name="sessions-revoke-others",
    ),
    path("sessions/<uuid:pk>/", views.SessionDetailView.as_view(), name="session-detail"),
    path("connections/", views.ConnectionListView.as_view(), name="connections"),
    path(
        "connections/<str:provider>/",
        views.ConnectionDetailView.as_view(),
        name="connection-detail",
    ),
    path("oauth/<str:provider>/link/", views.OAuthLinkView.as_view(), name="oauth-link"),
    path("oauth/<str:provider>/", views.OAuthView.as_view(), name="oauth"),
]
