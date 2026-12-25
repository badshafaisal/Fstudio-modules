"""Zero-dependency stdlib Excel (.xlsx) workbook and Copyright Package (.zip) exporter."""
from datetime import datetime
import io
import json
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape
import zipfile
from backend.app.core.path_guard import resolve_safe_path
from .repository import CSV_HEADERS, build_csv_bytes, project_proof_dir


def _col_letter(idx_zero: int) -> str:
    return chr(ord("A") + idx_zero)


def build_dispute_text(row: dict[str, Any]) -> str:
    lic = str(row.get("license_type") or "").strip()
    status = str(row.get("license_status") or "unverified")
    src = str(row.get("original_source") or "Verified Original Archive").strip()
    url = str(row.get("source_page_url") or "[Missing Source Page URL]").strip()
    dt = str(row.get("download_date") or "").strip()

    if status == "attribution":
        opening = f"This image is properly used under a Creative Commons license ({lic or 'CC BY'}) with attribution."
    elif status == "licensed":
        opening = f"This media is legally licensed for commercial use ({lic or 'Commercial License'})."
    elif status == "ai_generated":
        opening = f"This image is original AI-generated artwork ({lic or 'AI Generated'}) and does not infringe third-party copyright."
    else:
        opening = "This image is in the Public Domain and free of known copyright restrictions."

    return (
        f"{opening}\n"
        f"Original Source: {src}\n"
        f"Verification URL: {url}\n"
        f"License verified on {dt or 'recorded date'}. Please release this claim."
    )


def _cc_license_url(license_type: str) -> str:
    low = (license_type or "").lower()
    if "cc0" in low:
        return "https://creativecommons.org/publicdomain/zero/1.0/"
    if "by-sa" in low or "sharealike" in low:
        return "https://creativecommons.org/licenses/by-sa/4.0/"
    if "by-nc" in low:
        return "https://creativecommons.org/licenses/by-nc/4.0/"
    if "cc by 3" in low or "cc-by 3" in low:
        return "https://creativecommons.org/licenses/by/3.0/"
    if "cc by 2" in low or "cc-by 2" in low:
        return "https://creativecommons.org/licenses/by/2.0/"
    if "cc by" in low or "cc-by" in low:
        return "https://creativecommons.org/licenses/by/4.0/"
    return ""


def build_dispute_bundle_text(project_name: str, rows: list[dict[str, Any]]) -> str:
    blocks = [
        "Fstudio Copyright & YouTube Content ID Dispute Reference",
        f"Project: {project_name}",
        f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        "=" * 72,
        "",
    ]
    credit_lines: list[str] = []
    for idx, row in enumerate(rows, start=1):
        blocks.append(
            f"[{idx}] {row.get('file_name', '')} | Video Time: {row.get('video_time') or 'Not set'} | "
            f"Status: {row.get('license_status', 'unverified')} | Proof: {row.get('proof_file') or 'None'}"
        )
        blocks.append("-" * 72)
        blocks.append(build_dispute_text(row))
        if row.get("author"):
            blocks.append(f"Author / Creator: {row['author']}")
        if row.get("changes_made"):
            blocks.append(f"Changes Made: {row['changes_made']}")
        if row.get("wayback_url"):
            blocks.append(f"Wayback Snapshot: {row['wayback_url']}")
        if row.get("license_status") in {"attribution", "risky"}:
            lic_url = _cc_license_url(str(row.get("license_type") or ""))
            t_tag = f"[{row['video_time']}] " if row.get("video_time") else ""
            parts = [
                f"{t_tag}{row.get('file_name', '')}",
                f"by {row['author']}" if row.get("author") else "",
                f"Source: {row['source_page_url']}" if row.get("source_page_url") else "",
                f"License: {row.get('license_type') or 'CC BY'}{f' ({lic_url})' if lic_url else ''}",
                f"Changes made: {row['changes_made']}" if row.get("changes_made") else "",
            ]
            credit_lines.append("- " + " | ".join(p for p in parts if p))
        blocks.append("")

    if credit_lines:
        blocks.extend(["=" * 72, "YOUTUBE DESCRIPTION ATTRIBUTION CREDITS:", *credit_lines, ""])
    return "\n".join(blocks)


def build_xlsx_bytes(rows: list[dict[str, Any]]) -> bytes:
    """Create a clean Excel .xlsx with bold frozen header, column widths, and clickable hyperlinks."""
    hyperlinks: list[tuple[str, str, str]] = []  # (cell_ref, rId, url)
    sheet_rows_xml: list[str] = []

    # Row 1: Header (style s="1" bold shaded)
    header_cells = []
    for c_idx, title in enumerate(CSV_HEADERS):
        ref = f"{_col_letter(c_idx)}1"
        header_cells.append(f'<c r="{ref}" t="inlineStr" s="1"><is><t>{xml_escape(title)}</t></is></c>')
    sheet_rows_xml.append(f'<row r="1" ht="24" customHeight="1">{"".join(header_cells)}</row>')

    # Data rows
    for r_idx, row in enumerate(rows, start=2):
        vals = [
            str(row.get("file_name") or ""),
            str(row.get("video_time") or ""),
            str(row.get("source_page_url") or ""),
            str(row.get("original_source") or ""),
            str(row.get("license_type") or ""),
            str(row.get("download_date") or ""),
            str(row.get("proof_file") or ""),
            str(row.get("author") or ""),
            str(row.get("changes_made") or ""),
            str(row.get("wayback_url") or ""),
        ]
        is_risky = str(row.get("license_status") or "") == "risky"
        cells = []
        for c_idx, val in enumerate(vals):
            ref = f"{_col_letter(c_idx)}{r_idx}"
            style = "3" if is_risky else "0"
            if c_idx in (2, 9) and val.startswith(("http://", "https://")):
                rel_id = f"rId{len(hyperlinks) + 1}"
                hyperlinks.append((ref, rel_id, val))
                style = "2"  # blue underlined hyperlink
            cells.append(f'<c r="{ref}" t="inlineStr" s="{style}"><is><t>{xml_escape(val)}</t></is></c>')
        sheet_rows_xml.append(f'<row r="{r_idx}">{"".join(cells)}</row>')

    hyperlinks_xml = ""
    if hyperlinks:
        hl_items = "".join(f'<hyperlink ref="{ref}" r:id="{rid}"/>' for ref, rid, _ in hyperlinks)
        hyperlinks_xml = f"<hyperlinks>{hl_items}</hyperlinks>"

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        '<cols>'
        '<col min="1" max="1" width="28" customWidth="1"/>'
        '<col min="2" max="2" width="16" customWidth="1"/>'
        '<col min="3" max="3" width="52" customWidth="1"/>'
        '<col min="4" max="4" width="38" customWidth="1"/>'
        '<col min="5" max="5" width="30" customWidth="1"/>'
        '<col min="6" max="6" width="15" customWidth="1"/>'
        '<col min="7" max="7" width="20" customWidth="1"/>'
        '<col min="8" max="8" width="26" customWidth="1"/>'
        '<col min="9" max="9" width="26" customWidth="1"/>'
        '<col min="10" max="10" width="44" customWidth="1"/>'
        '</cols>'
        f'<sheetData>{"".join(sheet_rows_xml)}</sheetData>'
        f"{hyperlinks_xml}"
        "</worksheet>"
    )

    sheet_rels_items = "".join(
        f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
        f'Target="{xml_escape(url)}" TargetMode="External"/>'
        for _, rid, url in hyperlinks
    )
    sheet_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f"{sheet_rels_items}</Relationships>"
    )

    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="3">'
        '<font><sz val="11"/><name val="Calibri"/></font>'
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '<font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font>'
        '</fonts>'
        '<fills count="4">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/><bgColor indexed="64"/></patternFill></fill>'
        '</fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="4">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>'
        '</cellXfs>'
        "</styleSheet>"
    )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Copyright Log" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )
    wb_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>"
    )
    root_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>"
    )

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", root_rels_xml)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels_xml)
        zf.writestr("xl/styles.xml", styles_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        zf.writestr("xl/worksheets/_rels/sheet1.xml.rels", sheet_rels_xml)
    return out.getvalue()


def build_copyright_package_zip(
    project_path: str,
    rows: list[dict[str, Any]],
    projects_root: Path,
    include_images: bool = False,
) -> bytes:
    """Pack Excel (.xlsx), CSV, JSON backup, dispute text, proof screenshots, and optional images into one .zip."""
    proj_name = Path(project_path).name or "project"
    proof_dir = project_proof_dir(project_path, create=False)

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("copyright_log.xlsx", build_xlsx_bytes(rows))
        zf.writestr("copyright_log.csv", build_csv_bytes(rows))
        zf.writestr(
            "copyright_log.json",
            json.dumps(
                {"schema_version": "fstudio.copyright_log.v1", "project_path": project_path, "rows": rows},
                indent=2,
                ensure_ascii=False,
            ),
        )
        zf.writestr("DISPUTE_TEMPLATES.txt", build_dispute_bundle_text(proj_name, rows))

        # Include referenced proof screenshots
        added_proofs: set[str] = set()
        if proof_dir.is_dir():
            for row in rows:
                pf = str(row.get("proof_file") or "").strip()
                if not pf or pf in added_proofs:
                    continue
                candidate = (proof_dir / Path(pf).name).resolve()
                if proof_dir in candidate.parents and candidate.is_file():
                    zf.write(candidate, arcname=f"license_proof/{candidate.name}")
                    added_proofs.add(pf)

        if include_images:
            added_imgs: set[str] = set()
            for row in rows:
                rel = str(row.get("rel_path") or "").strip()
                if not rel or rel in added_imgs:
                    continue
                try:
                    img_path = resolve_safe_path(rel, allow_root=False)
                except Exception:
                    continue
                if img_path.is_file():
                    zf.write(img_path, arcname=f"images/{img_path.name}")
                    added_imgs.add(rel)

    return out.getvalue()
