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

from . import serializers as s
from . import services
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
        try:
            pair = services.refresh(get_refresh_cookie(request))
        except ServiceError as exc:
            # Also drop the dead cookie so the client stops retrying with it.
            response = Response(
                error_payload(str(exc.get_codes()), str(exc.detail)), status=exc.status_code
            )
            clear_refresh_cookie(response)
            return response
        response = Response({"access": pair.access})
        set_refresh_cookie(response, pair.refresh)
        return response


class LogoutView(PublicAPIView):
    @extend_schema(request=None, responses={204: None})
    def post(self, request: Request) -> Response:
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
            if k in {"full_name", "timezone", "username"}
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

    @extend_schema(request=s.TOTPCodeSerializer, responses={200: s.MeSerializer})
    def post(self, request: Request) -> Response:
        data = s.TOTPCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = services.enable_2fa(request.user, data.validated_data["code"])
        return Response(s.MeSerializer(user, context={"request": request}).data)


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
