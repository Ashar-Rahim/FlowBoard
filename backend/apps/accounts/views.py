"""Auth API views. Thin: validate input, call a service, shape the response."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.exceptions import ServiceError, error_payload
from common.throttles import LoginRateThrottle, PasswordResetRateThrottle, RegisterRateThrottle

from . import security, services
from . import serializers as s
from .cookies import clear_refresh_cookie, get_refresh_cookie, set_refresh_cookie


def _login_response(result: services.LoginResult, request: Request, http_status=200) -> Response:
    """Tokens → access in body, refresh in httpOnly cookie. 2FA → challenge only."""
    if result.two_factor_required:
        return Response(
            {"2fa_required": True, "challenge_token": result.challenge_token},
            status=status.HTTP_200_OK,
        )
    response = Response(
        {
            "access": result.pair.access,
            "user": s.MeSerializer(result.user, context={"request": request}).data,
        },
        status=http_status,
    )
    set_refresh_cookie(response, result.pair.refresh)
    security.start_session(request, result.pair.refresh)
    return response


class PublicAPIView(APIView):
    """No auth: a stale Authorization header must not block login/refresh/etc."""

    authentication_classes: list = []
    permission_classes = [AllowAny]


# ---------------------------------------------------------------- register & login


class RegisterView(PublicAPIView):
    throttle_classes = [RegisterRateThrottle]

    @extend_schema(request=s.RegisterSerializer, responses={201: s.AccessTokenSerializer})
    def post(self, request: Request) -> Response:
        data = s.RegisterSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        result = services.register_user(**data.validated_data)
        return _login_response(result, request, http_status=status.HTTP_201_CREATED)


class LoginView(PublicAPIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.LoginSerializer, responses={200: s.LoginResponseSerializer})
    def post(self, request: Request) -> Response:
        data = s.LoginSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return _login_response(services.login(**data.validated_data), request)


class DemoLoginView(PublicAPIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=None, responses={200: s.AccessTokenSerializer})
    def post(self, request: Request) -> Response:
        """Sign in as the demo user (only when the server enables the demo)."""
        return _login_response(services.demo_login(), request)


class TwoFactorLoginView(PublicAPIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.TwoFactorLoginSerializer, responses={200: s.AccessTokenSerializer})
    def post(self, request: Request) -> Response:
        data = s.TwoFactorLoginSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return _login_response(services.complete_2fa_login(**data.validated_data), request)


class RefreshView(PublicAPIView):
    @extend_schema(request=None, responses={200: s.RefreshResponseSerializer})
    def post(self, request: Request) -> Response:
        """Rotate the refresh cookie and return a new access token."""
        old = get_refresh_cookie(request)
        try:
            pair = services.refresh(old)
        except ServiceError as exc:
            # Also drop the dead cookie so the client stops retrying with it.
            response = Response(
                error_payload(str(exc.get_codes()), str(exc.detail)), status=exc.status_code
            )
            clear_refresh_cookie(response)
            return response
        security.rotate_session(request, old, pair.refresh)
        response = Response({"access": pair.access})
        set_refresh_cookie(response, pair.refresh)
        return response


class LogoutView(PublicAPIView):
    @extend_schema(request=None, responses={204: None})
    def post(self, request: Request) -> Response:
        security.clear_on_logout(get_refresh_cookie(request))
        services.logout(get_refresh_cookie(request))
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_refresh_cookie(response)
        return response


# ------------------------------------------------------------------ email & password


class VerifyEmailView(PublicAPIView):
    @extend_schema(request=s.TokenSerializer, responses={200: s.MeSerializer})
    def post(self, request: Request) -> Response:
        data = s.TokenSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = services.verify_email(data.validated_data["token"])
        return Response(s.MeSerializer(user, context={"request": request}).data)


class ResendVerificationView(APIView):
    throttle_classes = [PasswordResetRateThrottle]  # same budget as other email-sending endpoints

    @extend_schema(request=None, responses={202: s.DetailSerializer})
    def post(self, request: Request) -> Response:
        services.resend_verification_email(request.user)
        return Response({"detail": "Verification email sent."}, status=status.HTTP_202_ACCEPTED)


class PasswordForgotView(PublicAPIView):
    throttle_classes = [PasswordResetRateThrottle]

    @extend_schema(request=s.EmailSerializer, responses={202: s.DetailSerializer})
    def post(self, request: Request) -> Response:
        data = s.EmailSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        services.request_password_reset(data.validated_data["email"])
        return Response(
            {"detail": "If an account exists for that email, a reset link is on its way."},
            status=status.HTTP_202_ACCEPTED,
        )


class PasswordResetView(PublicAPIView):
    throttle_classes = [PasswordResetRateThrottle]

    @extend_schema(request=s.PasswordResetSerializer, responses={200: s.DetailSerializer})
    def post(self, request: Request) -> Response:
        data = s.PasswordResetSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        services.reset_password(**data.validated_data)
        response = Response({"detail": "Password updated. Please sign in again."})
        clear_refresh_cookie(response)
        return response


# ------------------------------------------------------------------------- profile


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: s.MeSerializer})
    def get(self, request: Request) -> Response:
        return Response(s.MeSerializer(request.user, context={"request": request}).data)

    @extend_schema(request=s.MeSerializer, responses={200: s.MeSerializer})
    def patch(self, request: Request) -> Response:
        data = s.MeSerializer(request.user, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        writable = {
            k: v
            for k, v in data.validated_data.items()
            if k in {"full_name", "timezone", "username", "preferences"}
        }
        user = services.update_profile(request.user, **writable)
        return Response(s.MeSerializer(user, context={"request": request}).data)


class AvatarView(APIView):
    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        request={"multipart/form-data": s.AvatarSerializer}, responses={200: s.MeSerializer}
    )
    def post(self, request: Request) -> Response:
        data = s.AvatarSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = services.set_avatar(request.user, data.validated_data["avatar"])
        return Response(s.MeSerializer(user, context={"request": request}).data)

    @extend_schema(responses={200: s.MeSerializer})
    def delete(self, request: Request) -> Response:
        user = services.remove_avatar(request.user)
        return Response(s.MeSerializer(user, context={"request": request}).data)


# ----------------------------------------------------------------------------- 2FA


class TwoFactorSetupView(APIView):
    @extend_schema(request=None, responses={200: s.TwoFactorSetupSerializer})
    def post(self, request: Request) -> Response:
        return Response(services.begin_2fa_setup(request.user))


class TwoFactorEnableView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.TOTPCodeSerializer, responses={200: s.TwoFactorEnabledSerializer})
    def post(self, request: Request) -> Response:
        """Turn 2FA on. The response carries ten one-time backup codes, shown only now."""
        data = s.TOTPCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = services.enable_2fa(request.user, data.validated_data["code"])
        codes = security.new_backup_codes(user)
        return Response(
            {"user": s.MeSerializer(user, context={"request": request}).data, "backup_codes": codes}
        )


class TwoFactorDisableView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.Disable2FASerializer, responses={200: s.MeSerializer})
    def post(self, request: Request) -> Response:
        data = s.Disable2FASerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = services.disable_2fa(request.user, **data.validated_data)
        return Response(s.MeSerializer(user, context={"request": request}).data)


# ---------------------------------------------------------------------------- OAuth


class OAuthView(PublicAPIView):
    throttle_classes = [LoginRateThrottle]

    def get_throttles(self):
        # Only the code exchange is throttled; fetching the URL is harmless.
        return super().get_throttles() if self.request.method == "POST" else []

    @extend_schema(responses={200: s.OAuthURLSerializer})
    def get(self, request: Request, provider: str) -> Response:
        """Authorization URL to redirect the browser to (provider = google | github)."""
        return Response(services.oauth_authorization_url(request._request, provider))

    @extend_schema(request=s.OAuthCodeSerializer, responses={200: s.LoginResponseSerializer})
    def post(self, request: Request, provider: str) -> Response:
        """Exchange the `code` from the provider callback for a FlowBoard login."""
        data = s.OAuthCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        result = services.oauth_login(request._request, provider, data.validated_data["code"])
        return _login_response(result, request)


# ------------------------------------------------------------------ account security


class PasswordChangeView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.PasswordChangeSerializer, responses={200: s.AccessTokenSerializer})
    def post(self, request: Request) -> Response:
        """Change the password. Every other device is signed out; this one gets new tokens."""
        data = s.PasswordChangeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        pair = security.change_password(request, request.user, **data.validated_data)
        response = Response({"access": pair.access})
        set_refresh_cookie(response, pair.refresh)
        return response


class EmailChangeView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.EmailChangeSerializer, responses={200: s.MeSerializer})
    def post(self, request: Request) -> Response:
        """Change the sign-in email (needs the password). A verification link goes to it."""
        data = s.EmailChangeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = security.change_email(request.user, **data.validated_data)
        return Response(s.MeSerializer(user, context={"request": request}).data)


class SessionListView(APIView):
    @extend_schema(responses={200: s.SessionSerializer(many=True)})
    def get(self, request: Request) -> Response:
        """Devices signed in to this account, the current one first."""
        current = security.current_session_id(request.user, get_refresh_cookie(request))
        rows = [
            {
                "id": x.pk,
                "user_agent": x.user_agent,
                "ip": x.ip,
                "created_at": x.created_at,
                "last_seen_at": x.last_seen_at,
                "current": x.pk == current,
            }
            for x in security.live_sessions(request.user)
        ]
        rows.sort(key=lambda r: not r["current"])
        return Response(s.SessionSerializer(rows, many=True).data)


class SessionDetailView(APIView):
    @extend_schema(responses={204: None})
    def delete(self, request: Request, pk=None) -> Response:
        """Sign that device out (within the access token's lifetime)."""
        security.revoke_session(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class SessionRevokeOthersView(APIView):
    @extend_schema(
        request=None,
        responses={200: {"type": "object", "properties": {"revoked": {"type": "integer"}}}},
    )
    def post(self, request: Request) -> Response:
        """Sign out every device except this one."""
        return Response(
            {"revoked": security.revoke_other_sessions(request.user, get_refresh_cookie(request))}
        )


class TwoFactorStatusView(APIView):
    @extend_schema(responses={200: s.TwoFactorStatusSerializer})
    def get(self, request: Request) -> Response:
        return Response(
            {
                "enabled": request.user.has_2fa,
                "backup_codes_left": security.backup_codes_left(request.user),
            }
        )


class BackupCodesView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(request=s.TOTPCodeSerializer, responses={200: s.BackupCodesSerializer})
    def post(self, request: Request) -> Response:
        """New backup codes (the old ones stop working). Needs a current 2FA code."""
        from . import totp

        data = s.TOTPCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = request.user
        if not user.has_2fa:
            raise ServiceError("Turn on two-factor authentication first.", code="2fa_disabled")
        if not totp.verify(user, user.totp_secret, data.validated_data["code"]):
            raise ServiceError("Invalid authentication code.", code="invalid_totp")
        codes = security.new_backup_codes(user)
        return Response({"codes": codes, "remaining": len(codes)})


class ConnectionListView(APIView):
    @extend_schema(responses={200: s.ConnectionSerializer(many=True)})
    def get(self, request: Request) -> Response:
        """Google / GitHub accounts connected for sign-in."""
        return Response(s.ConnectionSerializer(security.connections(request.user), many=True).data)


class ConnectionDetailView(APIView):
    @extend_schema(responses={204: None})
    def delete(self, request: Request, provider: str) -> Response:
        security.unlink(request.user, provider)
        return Response(status=status.HTTP_204_NO_CONTENT)


class OAuthLinkView(APIView):
    throttle_classes = [LoginRateThrottle]

    @extend_schema(
        request=s.OAuthCodeSerializer, responses={200: s.ConnectionSerializer(many=True)}
    )
    def post(self, request: Request, provider: str) -> Response:
        """Connect a provider account to the signed-in user (the `code` from its callback)."""
        data = s.OAuthCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        security.link(request._request, request.user, provider, data.validated_data["code"])
        return Response(s.ConnectionSerializer(security.connections(request.user), many=True).data)
