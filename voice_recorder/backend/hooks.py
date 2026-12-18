from .service import cleanup_stale_tmp


def on_startup() -> None:
    cleanup_stale_tmp()


def on_install() -> None:
    cleanup_stale_tmp(max_age_sec=0)
