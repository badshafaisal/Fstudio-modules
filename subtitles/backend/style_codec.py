from copy import deepcopy
import hashlib
import json
from typing import Any
from .style_registry import (
    STYLE_TABS_SCHEMA,
    deep_merge_preserving_extras,
    get_default_style_dict,
)

# Fields where an authored empty "" / None must resolve to "none" rather than an active effect.
_NONE_WHEN_EMPTY_KEYS = {
    ("typography", "text_transform"),
    ("backdrop", "mode"),
    ("motion", "enter_type"),
    ("motion", "exit_type"),
    ("motion", "ambient_effect"),
}

_INT_KEYS = {
    ("pacing", "max_words_per_line"),
    ("pacing", "max_lines"),
    ("typography", "font_size"),
    ("typography", "font_weight"),
    ("typography", "max_width_pct"),
    ("layout", "reference_width"),
    ("layout", "reference_height"),
    ("layout", "alignment"),
    ("motion", "duration_ms"),
    ("motion", "stagger_ms"),
    ("motion", "fade_in_ms"),
    ("motion", "fade_out_ms"),
}


def _build_field_type_map() -> dict[tuple[str, str], str]:
    mapping: dict[tuple[str, str], str] = {
        ("layout", "reference_width"): "range",
        ("layout", "reference_height"): "range",
        ("layout", "alignment"): "range",
        ("layout", "anchor"): "text",
    }
    for tab in STYLE_TABS_SCHEMA:
        for sec in tab["sections"]:
            sid = sec["id"]
            for fld in sec["fields"]:
                if fld["type"] != "ref_res":
                    mapping[(sid, fld["key"])] = fld["type"]
    return mapping


_FIELD_TYPES = _build_field_type_map()


def is_empty_scalar(val: Any) -> bool:
    return val is None or (isinstance(val, str) and val.strip() == "")


def normalize_hex_optional(val: Any, path: str) -> Any:
    """Normalize non-empty #RGB/#RRGGBB strings to #RRGGBB; preserve '' and None verbatim."""
    if val is None:
        return None
    if not isinstance(val, str):
        raise ValueError(f"Expected hex color string at '{path}'.")
    s = val.strip()
    if s == "":
        return ""
    if not s.startswith("#"):
        s = "#" + s
    if len(s) == 4:
        s = "#" + "".join(ch * 2 for ch in s[1:])
    if len(s) == 7 and all(ch in "0123456789abcdefABCDEF" for ch in s[1:]):
        return s.upper()
    raise ValueError(f"Invalid hex color '{val}' at '{path}' (expected #RRGGBB or '').")


def sanitize_raw_style_config(raw: Any, legacy_upgrader=None) -> dict[str, Any]:
    """
    Validate and normalize an authored v3 config dict WITHOUT injecting defaults.
    Empty strings '', None, False, [], and unknown future keys/sections are preserved verbatim.
    """
    if raw is None or raw == "":
        return {}
    if not isinstance(raw, dict):
        raise ValueError("Preset 'config' must be a JSON object.")

    source = legacy_upgrader(raw) if legacy_upgrader is not None else raw
    out: dict[str, Any] = {}

    for sec_key, sec_val in source.items():
        if sec_key in {"preset_id", "preset_name"}:
            out[sec_key] = sec_val
            continue
        if not isinstance(sec_val, dict):
            out[sec_key] = deepcopy(sec_val)
            continue

        clean_sec: dict[str, Any] = {}
        for k, v in sec_val.items():
            ftype = _FIELD_TYPES.get((sec_key, k))
            path = f"config.{sec_key}.{k}"
            if ftype is None:
                clean_sec[k] = deepcopy(v)
            elif ftype == "color":
                clean_sec[k] = normalize_hex_optional(v, path)
            elif ftype == "gradient":
                if v is None or v == "":
                    clean_sec[k] = []
                elif not isinstance(v, list):
                    raise ValueError(f"Expected color array at '{path}'.")
                else:
                    clean_sec[k] = [
                        normalize_hex_optional(item, f"{path}[{idx}]")
                        for idx, item in enumerate(v[:6])
                    ]
            elif ftype == "range":
                if v is None or (isinstance(v, str) and v.strip() == ""):
                    clean_sec[k] = "" if isinstance(v, str) else v
                elif isinstance(v, bool):
                    raise ValueError(f"Expected number at '{path}', got boolean.")
                elif isinstance(v, (int, float)):
                    clean_sec[k] = int(v) if (sec_key, k) in _INT_KEYS and float(v).is_integer() else v
                elif isinstance(v, str):
                    try:
                        num = float(v.strip())
                    except ValueError as exc:
                        raise ValueError(f"Invalid number '{v}' at '{path}'.") from exc
                    clean_sec[k] = int(round(num)) if (sec_key, k) in _INT_KEYS else num
                else:
                    raise ValueError(f"Expected number at '{path}'.")
            elif ftype == "toggle":
                if v is None or v == "":
                    clean_sec[k] = v
                elif isinstance(v, bool):
                    clean_sec[k] = v
                else:
                    raise ValueError(f"Expected boolean at '{path}'.")
            else:
                if v is None:
                    clean_sec[k] = ""
                elif isinstance(v, str):
                    clean_sec[k] = v
                else:
                    clean_sec[k] = str(v)
        out[sec_key] = clean_sec
    return out


def strip_internal_config_keys(cfg: dict[str, Any]) -> dict[str, Any]:
    return {k: deepcopy(v) for k, v in (cfg or {}).items() if k not in {"preset_id", "preset_name"}}


def compute_config_checksum(cfg: dict[str, Any]) -> str:
    canonical = json.dumps(strip_internal_config_keys(cfg), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:32]


def prepare_render_style_dict(raw: Any, legacy_upgrader=None) -> dict[str, Any]:
    """
    Convert a sparse or empty-valued authored config dict into a complete render-safe dict.
    - Explicit False / '' / None on toggles resolves to False (never forces effects back on).
    - Explicit '' / None on mode/animation fields resolves to 'none'.
    - Empty numeric/color/font fields fall back to canonical render defaults.
    """
    defaults = get_default_style_dict()
    if not isinstance(raw, dict):
        return defaults

    source = legacy_upgrader(raw) if legacy_upgrader is not None else raw
    merged = deep_merge_preserving_extras(defaults, source)

    for (sec_key, k), ftype in _FIELD_TYPES.items():
        sec_obj = merged.get(sec_key)
        if not isinstance(sec_obj, dict) or k not in sec_obj:
            continue
        val = sec_obj[k]
        if ftype == "toggle":
            if is_empty_scalar(val):
                sec_obj[k] = False
        elif ftype == "gradient":
            if not isinstance(val, list):
                sec_obj[k] = deepcopy(defaults.get(sec_key, {}).get(k, ["#FFFFFF", "#A5F3FC"]))
            else:
                valid = [c for c in val if isinstance(c, str) and c.strip() != ""]
                if len(valid) < 2:
                    primary = sec_obj.get("primary_color") or "#FFFFFF"
                    if not isinstance(primary, str) or not primary.strip():
                        primary = "#FFFFFF"
                    sec_obj[k] = [valid[0], valid[0]] if len(valid) == 1 else [primary, primary]
                else:
                    sec_obj[k] = valid[:4]
        elif (sec_key, k) in _NONE_WHEN_EMPTY_KEYS:
            if is_empty_scalar(val):
                sec_obj[k] = "none"
        elif is_empty_scalar(val):
            sec_obj[k] = deepcopy(defaults.get(sec_key, {}).get(k))
    return merged
