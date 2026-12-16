import os
from pathlib import Path
import shutil
import time
from backend.app.core.config import settings
from backend.app.core.database import get_active_projects_dir

STALE_AGE_SECONDS = 600.0
TMP_MARKERS = (".fstudio_tmp_", ".fstudio_orig_backup_")


def cleanup_orphan_temps(min_age_seconds: float = STALE_AGE_SECONDS) -> int:
    """Remove stale Video Tools temp files and 2-pass log dirs left behind by crashes."""
    now = time.time()
    removed = 0

    tmp_root = settings.resolved_cache_dir / "tmp"
    if tmp_root.is_dir():
        for child in tmp_root.iterdir():
            if not child.name.startswith("vtool_"):
                continue
            try:
                if now - child.stat().st_mtime < min_age_seconds:
                    continue
                if child.is_dir():
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink(missing_ok=True)
                removed += 1
            except OSError:
                pass

    try:
        projects_root = get_active_projects_dir().resolve()
    except Exception:
        return removed

    if not projects_root.is_dir():
        return removed

    for dirpath, dirnames, filenames in os.walk(projects_root, topdown=True, followlinks=False):
        dirnames[:] = [d for d in dirnames if d not in {".git", "node_modules", ".fstudio_trash"}]
        for fname in filenames:
            if not any(m in fname for m in TMP_MARKERS):
                continue
            fpath = Path(dirpath) / fname
            try:
                if fpath.is_symlink():
                    continue
                if now - fpath.stat().st_mtime < min_age_seconds:
                    continue
                fpath.unlink(missing_ok=True)
                removed += 1
            except OSError:
                pass
    return removed


def on_install() -> None:
    cleanup_orphan_temps()


def on_startup() -> None:
    cleanup_orphan_temps()
