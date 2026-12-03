"""Board export (download), workspace export jobs and board import."""

from __future__ import annotations

from django.http import HttpResponse
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.boards.models import Board
from apps.boards.serializers import BoardSerializer
from apps.workspaces.models import Workspace
from common.services import get_or_404
from common.throttles import WriteRateThrottle

from . import services
from .models import DataExport, ExportFormat


class FormatSerializer(serializers.Serializer):
    format = serializers.ChoiceField(choices=ExportFormat.choices, default=ExportFormat.JSON)


class DataExportSerializer(serializers.ModelSerializer):
    download_url = serializers.SerializerMethodField()
    requested_by_name = serializers.SerializerMethodField()

    class Meta:
        model = DataExport
        fields = [
            "id", "format", "status", "size", "error", "created_at", "finished_at",
            "expires_at", "download_url", "requested_by_name",
        ]  # fmt: skip

    def get_download_url(self, job: DataExport) -> str | None:
        return job.file.url if job.file else None

    def get_requested_by_name(self, job: DataExport) -> str:
        return job.requested_by.get_full_name() if job.requested_by_id else ""


class ImportSerializer(serializers.Serializer):
    file = serializers.FileField()
    title = serializers.CharField(max_length=200, required=False, allow_blank=True)


class BoardExportView(APIView):
    @extend_schema(
        parameters=[OpenApiParameter("type", enum=["json", "csv"])],
        responses={(200, "application/octet-stream"): bytes},
    )
    def get(self, request: Request, board_id=None) -> HttpResponse:
        """Download the board: JSON (complete, re-importable) or a zip of CSV files."""
        board = get_or_404(Board.objects.select_related("workspace"), pk=board_id)
        # `?type=`, not `?format=`: DRF reserves `format` for content negotiation.
        fmt = FormatSerializer(data={"format": request.query_params.get("type", "json")})
        fmt.is_valid(raise_exception=True)
        name, body, content_type = services.board_export(
            actor=request.user, board=board, fmt=fmt.validated_data["format"]
        )
        response = HttpResponse(body, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{name}"'
        return response


class WorkspaceExportView(APIView):
    @extend_schema(responses={200: DataExportSerializer(many=True)})
    def get(self, request: Request, workspace_id=None) -> Response:
        """Recent workspace exports (admins). Files are kept for 7 days."""
        ws = get_or_404(Workspace.objects, pk=workspace_id)
        jobs = services.visible_exports(actor=request.user, workspace=ws)
        return Response(DataExportSerializer(jobs, many=True).data)

    @extend_schema(request=FormatSerializer, responses={202: DataExportSerializer})
    def post(self, request: Request, workspace_id=None) -> Response:
        """Start an export of every board in the workspace."""
        ws = get_or_404(Workspace.objects, pk=workspace_id)
        fmt = FormatSerializer(data=request.data)
        fmt.is_valid(raise_exception=True)
        job = services.request_workspace_export(
            actor=request.user, workspace=ws, fmt=fmt.validated_data["format"]
        )
        return Response(DataExportSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class BoardImportView(APIView):
    parser_classes = [MultiPartParser, FormParser]
    throttle_classes = [WriteRateThrottle]

    @extend_schema(
        request={"multipart/form-data": ImportSerializer}, responses={201: BoardSerializer}
    )
    def post(self, request: Request, workspace_id=None) -> Response:
        """Create a board from a Trello JSON export or a FlowBoard JSON export."""
        ws = get_or_404(Workspace.objects, pk=workspace_id)
        data = ImportSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        parsed = services.read_upload(data.validated_data["file"])
        board = services.import_board(
            actor=request.user,
            workspace=ws,
            data=parsed,
            title=data.validated_data.get("title", ""),
        )
        board._my_board_role = "admin"  # the importer created it
        board._starred = False
        return Response(
            BoardSerializer(board, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )
