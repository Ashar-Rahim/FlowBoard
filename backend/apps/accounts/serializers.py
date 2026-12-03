"""Input validation and output shapes for the auth API. No business logic here."""

from __future__ import annotations

from rest_framework import serializers

from .models import USERNAME_RE, User, validate_timezone


class MeSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    has_2fa = serializers.BooleanField(read_only=True)
    has_password = serializers.SerializerMethodField()
    preferences = serializers.JSONField(required=False)
    timezone = serializers.CharField(max_length=64, validators=[validate_timezone], required=False)
    username = serializers.CharField(max_length=30, required=False)

    class Meta:
        model = User
        fields = [
            "id",
            "email",
            "username",
            "full_name",
            "avatar_url",
            "timezone",
            "is_email_verified",
            "has_2fa",
            "has_password",
            "preferences",
            "date_joined",
        ]
        read_only_fields = ["id", "email", "is_email_verified", "date_joined"]

    def get_avatar_url(self, user: User) -> str | None:
        return user.avatar.url if user.avatar else None

    def get_has_password(self, user: User) -> bool:
        return user.has_usable_password()

    def validate_username(self, value: str) -> str:
        value = value.strip().lstrip("@").lower()
        if not USERNAME_RE.match(value):
            raise serializers.ValidationError(
                "3-30 characters: lowercase letters, digits and underscores."
            )
        others = User.objects.filter(username=value)
        if self.instance is not None:
            others = others.exclude(pk=self.instance.pk)
        if others.exists():
            raise serializers.ValidationError("This username is taken.")
        return value


class RegisterSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False)
    full_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    timezone = serializers.CharField(
        max_length=64, required=False, default="UTC", validators=[validate_timezone]
    )


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class TwoFactorLoginSerializer(serializers.Serializer):
    challenge_token = serializers.CharField()
    code = serializers.CharField(max_length=16)


class AccessTokenSerializer(serializers.Serializer):
    access = serializers.CharField()
    user = MeSerializer()


class LoginResponseSerializer(serializers.Serializer):
    """Either `access` + `user`, or `2fa_required` + `challenge_token`."""

    access = serializers.CharField(required=False)
    user = MeSerializer(required=False)
    challenge_token = serializers.CharField(required=False)

    def get_fields(self):
        fields = super().get_fields()
        fields["2fa_required"] = serializers.BooleanField(required=False)
        return fields


class RefreshResponseSerializer(serializers.Serializer):
    access = serializers.CharField()


class TokenSerializer(serializers.Serializer):
    token = serializers.CharField()


class EmailSerializer(serializers.Serializer):
    email = serializers.EmailField()


class PasswordResetSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)


class AvatarSerializer(serializers.Serializer):
    avatar = serializers.ImageField()


class PasswordChangeSerializer(serializers.Serializer):
    current_password = serializers.CharField(
        max_length=128, trim_whitespace=False, required=False, allow_blank=True, default=""
    )
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)


class EmailChangeSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class SessionSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    user_agent = serializers.CharField()
    ip = serializers.IPAddressField(allow_null=True)
    created_at = serializers.DateTimeField()
    last_seen_at = serializers.DateTimeField()
    current = serializers.BooleanField()


class BackupCodesSerializer(serializers.Serializer):
    codes = serializers.ListField(child=serializers.CharField())
    remaining = serializers.IntegerField()


class TwoFactorEnabledSerializer(serializers.Serializer):
    user = serializers.DictField(help_text="The profile, as in GET me/")
    backup_codes = serializers.ListField(child=serializers.CharField(), help_text="Shown once")


class TwoFactorStatusSerializer(serializers.Serializer):
    enabled = serializers.BooleanField()
    backup_codes_left = serializers.IntegerField()


class ConnectionSerializer(serializers.Serializer):
    provider = serializers.CharField()
    uid = serializers.CharField(allow_blank=True)
    email = serializers.CharField(allow_blank=True)
    connected_at = serializers.DateTimeField()


class TOTPCodeSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=16)


class Disable2FASerializer(serializers.Serializer):
    password = serializers.CharField(max_length=128, trim_whitespace=False)
    code = serializers.CharField(max_length=16)


class TwoFactorSetupSerializer(serializers.Serializer):
    secret = serializers.CharField()
    otpauth_url = serializers.CharField()


class OAuthCodeSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=2048)


class OAuthURLSerializer(serializers.Serializer):
    authorization_url = serializers.URLField()
    state = serializers.CharField()


class DetailSerializer(serializers.Serializer):
    detail = serializers.CharField()


class UserSummarySerializer(serializers.ModelSerializer):
    """Compact user shape embedded in other resources."""

    avatar_url = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "email", "username", "full_name", "avatar_url"]

    def get_avatar_url(self, user: User) -> str | None:
        return user.avatar.url if user.avatar else None
