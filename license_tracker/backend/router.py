from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile
from .repository import build_csv_bytes, list_project_rows, sync_hard_backup
from .schemas import (
    BulkLicenseUpdateRequest,
    CleanupMissingRequest,
    DownloadLicensedUrlRequest,
    ExportPackageRequest,
    LicenseRowUpdate,
    RenameAssetRequest,
    ResolveUrlRequest,
)
from .service import (
    bulk_update_rows_service,
    capture_licensed_asset_service,
    check_duplicate_url_service,
    cleanup_rows_service,
    export_package_service,
    import_timeline_service,
    list_and_reconcile_service,
    rename_asset_service,
    resolve_url_service,
    save_normal_assets_service,
    update_row_service,
    upload_proof_service,
)
from .xlsx_exporter import build_xlsx_bytes

router = APIRouter(prefix="/api/licenses", tags=["license_tracker"])


@router.get("/list")
def list_licenses(
    project: str = Query(...),
    scope: str = Query("licensed_and_images"),
) -> dict:
    return list_and_reconcile_service(project, scope=scope)


@router.post("/sync")
def force_sync_backup(project: str = Query(...)) -> dict:
    return {"status": "ok", "backup": sync_hard_backup(project)}


@router.post("/resolve-url")
def resolve_url(payload: ResolveUrlRequest) -> dict:
    return resolve_url_service(payload.url)


@router.get("/check-duplicate")
def check_duplicate_url(project: str = Query(...), url: str = Query(...)) -> dict:
    return check_duplicate_url_service(project, url)


@router.post("/import-timeline")
def import_timeline_timestamps(
    project_path: str = Form(...),
    timeline_file: UploadFile = File(...),
    subtract_offset_sec: str = Form(""),
    apply: bool = Form(False),
) -> dict:
    offset_val: float | None = None
    if subtract_offset_sec.strip():
        try:
            offset_val = float(subtract_offset_sec.strip())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid offset seconds.") from exc
    return import_timeline_service(
        project_path=project_path,
        timeline_file=timeline_file,
        subtract_offset_sec=offset_val,
        apply_changes=apply,
    )


@router.patch("/rows/{row_id}")
def update_license_row(row_id: str, payload: LicenseRowUpdate) -> dict:
    return update_row_service(row_id, payload)


@router.put("/bulk-update")
def bulk_update_licenses(payload: BulkLicenseUpdateRequest) -> dict:
    return bulk_update_rows_service(payload)


@router.get("/csv-preview")
def preview_csv_text(project: str = Query(...)) -> dict:
    rows = list_project_rows(project)
    csv_text = build_csv_bytes(rows).decode("utf-8-sig")
    return {"project": project, "row_count": len(rows), "csv": csv_text}


@router.patch("/rename-asset")
def rename_licensed_asset(payload: RenameAssetRequest) -> dict:
    return rename_asset_service(payload)


@router.post("/rows/{row_id}/proof")
def upload_row_proof(
    row_id: str,
    proof_file: UploadFile = File(...),
    already_stamped: bool = Form(False),
) -> dict:
    return upload_proof_service(row_id, proof_file, already_stamped=already_stamped)


@router.post("/upload-normal")
def upload_normal_assets(
    project_path: str = Form(...),
    files: list[UploadFile] = File(...),
) -> dict:
    return save_normal_assets_service(project_path, files)


@router.post("/capture")
def capture_licensed_asset(
    project_path: str = Form(...),
    image_file: UploadFile | None = File(None),
    proof_file: UploadFile | None = File(None),
    file_name: str = Form(""),
    video_time: str = Form(""),
    source_page_url: str = Form(""),
    original_source: str = Form(""),
    license_type: str = Form(""),
    license_status: str = Form(""),
    download_date: str = Form(""),
    author: str = Form(""),
    attribution_text: str = Form(""),
    changes_made: str = Form(""),
    wayback_url: str = Form(""),
    notes: str = Form(""),
    image_download_url: str = Form(""),
    proof_already_stamped: bool = Form(False),
) -> dict:
    return capture_licensed_asset_service(
        project_path=project_path,
        image_file=image_file,
        proof_file=proof_file,
        file_name=file_name,
        video_time=video_time,
        source_page_url=source_page_url,
        original_source=original_source,
        license_type=license_type,
        license_status=license_status or None,
        download_date=download_date,
        author=author,
        attribution_text=attribution_text,
        changes_made=changes_made,
        wayback_url=wayback_url,
        notes=notes,
        image_download_url=image_download_url,
        proof_already_stamped=proof_already_stamped,
    )


@router.post("/download-url")
def download_licensed_from_url(payload: DownloadLicensedUrlRequest) -> dict:
    return capture_licensed_asset_service(
        project_path=payload.project_path,
        image_file=None,
        proof_file=None,
        file_name=payload.file_name,
        video_time=payload.video_time,
        source_page_url=payload.source_page_url,
        original_source=payload.original_source,
        license_type=payload.license_type,
        license_status=payload.license_status,
        download_date=payload.download_date,
        author=payload.author,
        attribution_text=payload.attribution_text,
        notes=payload.notes,
        image_download_url=payload.image_download_url,
    )


@router.post("/cleanup")
def cleanup_license_rows(payload: CleanupMissingRequest) -> dict:
    return cleanup_rows_service(payload)


@router.get("/export/csv")
def export_csv(project: str = Query(...)) -> Response:
    rows = list_project_rows(project)
    data = build_csv_bytes(rows)
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="copyright_log.csv"'},
    )


@router.get("/export/xlsx")
def export_xlsx(project: str = Query(...)) -> Response:
    rows = list_project_rows(project)
    data = build_xlsx_bytes(rows)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="copyright_log.xlsx"'},
    )


@router.post("/export/package")
def export_copyright_package(payload: ExportPackageRequest) -> Response:
    zip_bytes, zip_name, saved_rel = export_package_service(payload)
    headers = {
        "Content-Disposition": f'attachment; filename="{zip_name}"',
        "X-Fstudio-Export-Path": saved_rel,
    }
    return Response(content=zip_bytes, media_type="application/zip", headers=headers)
