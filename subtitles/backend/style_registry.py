from copy import deepcopy
from typing import Any

PRESET_SCHEMA_VERSION = "fstudio.subtitle_preset.v3"


def _field(
    key: str,
    label: str,
    ftype: str,
    default: Any,
    *,
    min: float | None = None,
    max: float | None = None,
    step: float | None = None,
    suffix: str = "",
    options: list[dict[str, str]] | None = None,
    show_when: dict[str, Any] | None = None,
    placeholder: str = "",
    hint: str = "",
    rgba_trigger: Any = None,
) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "key": key,
        "label": label,
        "type": ftype,
        "default": default,
    }
    if min is not None:
        spec["min"] = min
    if max is not None:
        spec["max"] = max
    if step is not None:
        spec["step"] = step
    if suffix:
        spec["suffix"] = suffix
    if options is not None:
        spec["options"] = options
    if show_when is not None:
        spec["show_when"] = show_when
    if placeholder:
        spec["placeholder"] = placeholder
    if hint:
        spec["hint"] = hint
    if rgba_trigger is not None:
        spec["rgba_trigger"] = rgba_trigger
    return spec


# SINGLE SOURCE OF TRUTH for Subtitle Studio UI Controls, Defaults, Validation Hints & AI Prompt.
# To add a new subtitle control or feature in the future:
#   1. Add one `_field(...)` entry below (or add a new section).
#   2. Read `style.<section>.<key>` inside a plugin hook or renderer.
#   -> SQLite DB JSON, Customize Modal UI, Live Preview state, Draft save, and AI Schema Prompt update AUTOMATICALLY!
STYLE_TABS_SCHEMA: list[dict[str, Any]] = [
    {
        "id": "typography",
        "label": "Pacing & Type",
        "sections": [
            {
                "id": "pacing",
                "title": "Pacing & Screen Flow",
                "fields": [
                    _field(
                        "display_mode", "Display Mode", "select", "chunk",
                        options=[
                            {"value": "chunk", "label": "Chunk (Full Line)"},
                            {"value": "word_by_word", "label": "Word by Word"},
                            {"value": "build_up", "label": "Build-Up (Cumulative)"},
                        ],
                    ),
                    _field("max_words_per_line", "Words / Line", "range", 4, min=1, max=12, step=1),
                    _field("max_lines", "Max Lines", "range", 2, min=1, max=4, step=1),
                    _field("strip_punctuation", "Strip Punctuation (, .)", "toggle", False),
                ],
            },
            {
                "id": "typography",
                "title": "Typography & Gradient Fill",
                "header_action": "upload_font",
                "fields": [
                    _field("font_family", "Font Family", "font", "DejaVu Sans"),
                    _field("fallback_font", "Fallback Font (Bangla/Mixed)", "text", "Noto Sans", placeholder="Noto Sans Bengali"),
                    _field(
                        "text_transform", "Text Case", "select", "none",
                        options=[
                            {"value": "none", "label": "Original"},
                            {"value": "uppercase", "label": "UPPERCASE"},
                            {"value": "lowercase", "label": "lowercase"},
                            {"value": "title", "label": "Title Case"},
                        ],
                    ),
                    _field(
                        "fill_mode", "Fill Mode", "select", "solid",
                        options=[
                            {"value": "solid", "label": "Solid Color"},
                            {"value": "gradient", "label": "Linear Gradient"},
                        ],
                        rgba_trigger="gradient",
                    ),
                    _field("font_size", "Font Size", "range", 62, min=18, max=180, step=1, suffix="px"),
                    _field("font_weight", "Weight", "range", 800, min=400, max=900, step=100),
                    _field("letter_spacing", "Letter Space", "range", 0.0, min=-2, max=16, step=0.5, suffix="px"),
                    _field("line_height", "Line Height", "range", 1.18, min=0.85, max=2.0, step=0.05),
                    _field("word_spacing", "Word Space", "range", 0.0, min=-4, max=24, step=0.5, suffix="px"),
                    _field("max_width_pct", "Max Width", "range", 88, min=35, max=98, step=1, suffix="%"),
                    _field("rotation", "Rotation", "range", 0.0, min=-25, max=25, step=1, suffix="°"),
                    _field("primary_color", "Primary Color", "color", "#FFFFFF"),
                    _field("gradient_colors", "Gradient Colors", "gradient", ["#FFFFFF", "#A5F3FC"], show_when={"fill_mode": "gradient"}),
                    _field("gradient_angle", "Gradient Angle", "range", 180.0, min=0, max=360, step=5, suffix="°", show_when={"fill_mode": "gradient"}),
                    _field("italic", "Italic", "toggle", False),
                    _field("underline", "Underline", "toggle", False),
                ],
            },
        ],
    },
    {
        "id": "active_word",
        "label": "Active Word",
        "sections": [
            {
                "id": "active_word",
                "title": "Active-Word & Karaoke Highlight",
                "fields": [
                    _field("enabled", "Enable Active-Word Highlight", "toggle", True),
                    _field(
                        "mode", "Highlight Mode", "select", "color",
                        options=[
                            {"value": "color", "label": "Color Highlight"},
                            {"value": "pill", "label": "Pill Box (Highlight)"},
                            {"value": "karaoke_fill", "label": "Karaoke L→R Sweep"},
                            {"value": "underline", "label": "Active Underline"},
                            {"value": "glow_only", "label": "Glow Only"},
                        ],
                        rgba_trigger=["karaoke_fill"],
                    ),
                    _field("text_color", "Active Text", "color", "#FACC15"),
                    _field("spoken_color", "Spoken Text", "color", "#E4E4E7"),
                    _field("pill_bg_color", "Pill BG", "color", "#EF4444"),
                    _field("emphasis_color", "Emphasis 3rd Color", "color", "#FACC15"),
                    _field("upcoming_opacity", "Upcoming Opacity", "range", 1.0, min=0.2, max=1.0, step=0.05),
                    _field("pop_scale", "Pop Scale", "range", 108.0, min=95, max=145, step=1, suffix="%"),
                    _field("y_offset_px", "Y Offset Lift", "range", 0.0, min=-20, max=20, step=1, suffix="px"),
                    _field("jitter_rotation_deg", "Hormozi Jitter", "range", 0.0, min=0, max=8, step=0.5, suffix="°"),
                    _field("pill_padding_x", "Pill Pad X", "range", 14.0, min=0, max=36, step=1, suffix="px"),
                    _field("pill_padding_y", "Pill Pad Y", "range", 6.0, min=0, max=24, step=1, suffix="px"),
                    _field("pill_radius", "Pill Radius", "range", 10.0, min=0, max=32, step=1, suffix="px"),
                    _field("pill_sliding", "Smooth Sliding Pill", "toggle", False, rgba_trigger=True),
                    _field("marker_bg_color", "Marker BG", "color", "#EF4444"),
                    _field("marker_text_color", "Marker Text", "color", "#FFFFFF"),
                    _field("emphasis_scale", "Emphasis Scale", "range", 114.0, min=100, max=150, step=1, suffix="%"),
                ],
            },
        ],
    },
    {
        "id": "outline",
        "label": "Outline & 3D",
        "sections": [
            {
                "id": "outline",
                "title": "Outline Stroke & Sticker Border",
                "fields": [
                    _field("enabled", "Outline Stroke", "toggle", True),
                    _field("sticker_enabled", "Outer Sticker Border", "toggle", False),
                    _field(
                        "line_join", "Corner Line Join", "select", "round",
                        options=[
                            {"value": "round", "label": "Round (Spike-Safe)"},
                            {"value": "miter", "label": "Miter (Sharp)"},
                        ],
                        hint="Round prevents sharp spikes on A/M/V letters with thick strokes",
                    ),
                    _field("color", "Stroke Color", "color", "#000000"),
                    _field("width", "Stroke Width", "range", 3.0, min=0, max=14, step=0.5, suffix="px"),
                    _field("opacity", "Stroke Opacity", "range", 1.0, min=0, max=1, step=0.05),
                    _field("sticker_color", "Sticker Color", "color", "#FFFFFF", show_when={"sticker_enabled": True}),
                    _field("sticker_width", "Sticker Width", "range", 8.0, min=0, max=18, step=0.5, suffix="px", show_when={"sticker_enabled": True}),
                ],
            },
            {
                "id": "extrusion_3d",
                "title": "3D Blocky Extrusion (MrBeast / Gaming Depth)",
                "fields": [
                    _field("enabled", "Enable 3D Extrusion", "toggle", False),
                    _field("color", "Depth Color", "color", "#0E7490"),
                    _field("depth_px", "Depth", "range", 6.0, min=0, max=18, step=0.5, suffix="px"),
                    _field("angle_deg", "Angle", "range", 135.0, min=0, max=360, step=5, suffix="°"),
                ],
            },
            {
                "id": "shadow",
                "title": "Soft Drop Shadow",
                "fields": [
                    _field("enabled", "Enable Drop Shadow", "toggle", True),
                    _field("color", "Shadow Color", "color", "#000000"),
                    _field("opacity", "Opacity", "range", 0.6, min=0, max=1, step=0.05),
                    _field("offset_x", "Offset X", "range", 0.0, min=-24, max=24, step=1, suffix="px"),
                    _field("offset_y", "Offset Y", "range", 4.0, min=-24, max=24, step=1, suffix="px"),
                    _field("blur", "Blur", "range", 6.0, min=0, max=32, step=1, suffix="px"),
                ],
            },
        ],
    },
    {
        "id": "effects",
        "label": "Glow, Box & Emoji",
        "sections": [
            {
                "id": "glow",
                "title": "Neon Glow / Outer Aura",
                "fields": [
                    _field("enabled", "Enable Neon Glow", "toggle", False),
                    _field("inner_core", "Inner Bright Core", "toggle", True),
                    _field(
                        "apply_to", "Apply Glow To", "select", "active_word",
                        options=[
                            {"value": "active_word", "label": "Active Word Only"},
                            {"value": "all", "label": "Whole Subtitle"},
                        ],
                    ),
                    _field("color", "Glow Color", "color", "#22D3EE"),
                    _field("spread", "Spread", "range", 5.0, min=0, max=20, step=0.5, suffix="px"),
                    _field("blur", "Blur", "range", 14.0, min=0, max=40, step=1, suffix="px"),
                    _field("opacity", "Opacity", "range", 0.72, min=0, max=1, step=0.05),
                ],
            },
            {
                "id": "backdrop",
                "title": "Backdrop (Box / Pill / Frosted Glass / Neumorphism)",
                "fields": [
                    _field(
                        "mode", "Backdrop Style", "select", "none",
                        options=[
                            {"value": "none", "label": "None"},
                            {"value": "box", "label": "Solid Box"},
                            {"value": "pill", "label": "Rounded Pill"},
                            {"value": "frosted", "label": "Frosted Glass"},
                            {"value": "neumorph", "label": "Neumorphism"},
                        ],
                        rgba_trigger=["pill", "frosted", "neumorph"],
                    ),
                    _field(
                        "scope", "Backdrop Scope", "select", "block",
                        options=[
                            {"value": "block", "label": "Whole Block"},
                            {"value": "line", "label": "Per Line"},
                            {"value": "word", "label": "Per Word"},
                        ],
                    ),
                    _field("color", "BG Color", "color", "#18181B"),
                    _field("opacity", "Opacity", "range", 0.78, min=0, max=1, step=0.05),
                    _field("border_radius", "Radius", "range", 14.0, min=0, max=44, step=1, suffix="px"),
                    _field("skew_x", "Skew X", "range", 0.0, min=-20, max=20, step=0.5, suffix="°", rgba_trigger="nonzero"),
                    _field("padding_x", "Pad X", "range", 22.0, min=0, max=60, step=1, suffix="px"),
                    _field("padding_y", "Pad Y", "range", 10.0, min=0, max=40, step=1, suffix="px"),
                    _field("blur_px", "Glass Blur", "range", 0.0, min=0, max=24, step=1, suffix="px", rgba_trigger="nonzero"),
                    _field("border_color", "Border Color", "color", "#FFFFFF"),
                    _field("border_width", "Border Width", "range", 0.0, min=0, max=6, step=0.5, suffix="px"),
                    _field("neumorph_light", "Light Bevel", "color", "#FFFFFF", show_when={"mode": "neumorph"}),
                    _field("neumorph_dark", "Dark Shadow", "color", "#000000", show_when={"mode": "neumorph"}),
                    _field("neumorph_intensity", "Neumorph Depth", "range", 0.45, min=0, max=1, step=0.05, show_when={"mode": "neumorph"}),
                ],
            },
            {
                "id": "decorations",
                "title": "Decorations & Auto Emoji Overlay",
                "fields": [
                    _field("emoji_enabled", "Auto Emoji Overlay 🔥", "toggle", False, rgba_trigger=True),
                    _field(
                        "emoji_position", "Emoji Position", "select", "top",
                        options=[
                            {"value": "top", "label": "Top Center"},
                            {"value": "floating", "label": "Floating Corner"},
                            {"value": "inline", "label": "Inline Right"},
                        ],
                    ),
                    _field("emoji_scale", "Emoji Scale", "range", 1.2, min=0.7, max=2.0, step=0.1, suffix="x"),
                    _field("emoji_bounce", "Emoji Bounce", "toggle", True),
                ],
            },
        ],
    },
    {
        "id": "motion",
        "label": "Motion & Layout",
        "sections": [
            {
                "id": "motion",
                "title": "Motion Physics (Enter, Exit & Ambient)",
                "fields": [
                    _field(
                        "enter_type", "Enter Animation", "select", "popup",
                        options=[
                            {"value": "none", "label": "None (Static)"},
                            {"value": "popup", "label": "Pop-Up"},
                            {"value": "bounce", "label": "Elastic Bounce"},
                            {"value": "hook_slam", "label": "Hook Slam (160%→100%)"},
                            {"value": "slide_up", "label": "Slide Up"},
                            {"value": "slide_down", "label": "Slide Down"},
                            {"value": "fade", "label": "Smooth Fade"},
                            {"value": "typewriter", "label": "Typewriter Words"},
                        ],
                    ),
                    _field(
                        "exit_type", "Exit Animation", "select", "fade",
                        options=[
                            {"value": "none", "label": "None (Cut)"},
                            {"value": "fade", "label": "Fade Out"},
                            {"value": "scale_down", "label": "Scale Down"},
                            {"value": "slide_down", "label": "Slide Down"},
                        ],
                        rgba_trigger=["scale_down", "slide_down"],
                    ),
                    _field(
                        "easing", "Easing Curve", "select", "ease_out_back",
                        options=[
                            {"value": "spring", "label": "Spring Physics"},
                            {"value": "ease_out_back", "label": "Ease-Out Back"},
                            {"value": "ease_out_cubic", "label": "Ease-Out Cubic"},
                            {"value": "linear", "label": "Linear"},
                        ],
                        rgba_trigger="spring",
                    ),
                    _field(
                        "ambient_effect", "Continuous Ambient", "select", "none",
                        options=[
                            {"value": "none", "label": "None"},
                            {"value": "pulse_glow", "label": "Pulse Glow"},
                            {"value": "float", "label": "Gentle Float"},
                            {"value": "micro_shake", "label": "Micro Shake"},
                            {"value": "glitch", "label": "RGB Glitch"},
                        ],
                        rgba_trigger=["pulse_glow", "float", "micro_shake", "glitch"],
                    ),
                    _field("scale_from", "Scale From", "range", 80.0, min=40, max=190, step=1, suffix="%"),
                    _field("scale_peak", "Bounce Peak", "range", 108.0, min=100, max=145, step=1, suffix="%"),
                    _field("bounce_intensity", "Bounce Force", "range", 0.55, min=0, max=1, step=0.05),
                    _field("duration_ms", "Duration", "range", 150, min=60, max=600, step=10, suffix="ms"),
                    _field("blur_in_px", "Blur Reveal", "range", 0.0, min=0, max=24, step=1, suffix="px"),
                    _field("stagger_ms", "Stagger", "range", 0, min=0, max=120, step=5, suffix="ms"),
                    _field("slide_px", "Slide Distance", "range", 28.0, min=0, max=120, step=1, suffix="px"),
                    _field("fade_in_ms", "Fade In", "range", 50, min=0, max=350, step=10, suffix="ms"),
                    _field("fade_out_ms", "Fade Out", "range", 50, min=0, max=350, step=10, suffix="ms"),
                    _field("ambient_intensity", "Ambient Strength", "range", 0.3, min=0, max=1, step=0.05),
                ],
            },
            {
                "id": "layout",
                "title": "Reference Resolution & Default Position",
                "fields": [
                    _field("reference_size", "Authored Reference", "ref_res", "1920x1080"),
                    _field("pos_x", "Default Pos X", "range", 0.5, min=0.05, max=0.95, step=0.01),
                    _field("pos_y", "Default Pos Y", "range", 0.84, min=0.06, max=0.95, step=0.01),
                    _field("safe_margin_x_pct", "Safe Margin X", "range", 6.0, min=0, max=25, step=1, suffix="%"),
                    _field("safe_margin_y_pct", "Safe Margin Y", "range", 10.0, min=0, max=25, step=1, suffix="%"),
                ],
            },
        ],
    },
]


def get_default_style_dict() -> dict[str, Any]:
    """Derive canonical default style config dynamically from STYLE_TABS_SCHEMA."""
    out: dict[str, Any] = {
        "preset_id": None,
        "preset_name": "Pop Yellow",
    }
    for tab in STYLE_TABS_SCHEMA:
        for sec in tab["sections"]:
            sec_dict = out.setdefault(sec["id"], {})
            for fld in sec["fields"]:
                if fld["type"] == "ref_res":
                    sec_dict.setdefault("reference_width", 1920)
                    sec_dict.setdefault("reference_height", 1080)
                else:
                    sec_dict[fld["key"]] = deepcopy(fld["default"])
    out["layout"].setdefault("alignment", 2)
    out["layout"].setdefault("anchor", "center")
    return out


def deep_merge_preserving_extras(defaults: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    """
    Forward- & backward-compatible deep merge:
      - Missing keys in `incoming` receive safe defaults from `defaults`.
      - Unknown / future keys or whole new sections in `incoming` are PRESERVED intact!
    """
    merged = deepcopy(defaults)
    for k, v in (incoming or {}).items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = deep_merge_preserving_extras(merged[k], v)
        else:
            merged[k] = deepcopy(v)
    return merged


def style_triggers_rgba_engine(style_dict: dict[str, Any]) -> bool:
    """Auto-detect from STYLE_TABS_SCHEMA whether any active setting requires rgba_pro."""
    for tab in STYLE_TABS_SCHEMA:
        for sec in tab["sections"]:
            sec_data = style_dict.get(sec["id"])
            if not isinstance(sec_data, dict):
                continue
            if "enabled" in sec_data and sec_data["enabled"] is False:
                continue
            for fld in sec["fields"]:
                trig = fld.get("rgba_trigger")
                if trig is None:
                    continue
                val = sec_data.get(fld["key"])
                if trig == "nonzero" and isinstance(val, (int, float)) and abs(val) > 0.1:
                    return True
                if isinstance(trig, list) and val in trig:
                    return True
                if trig is True and bool(val):
                    return True
                if isinstance(trig, str) and trig != "nonzero" and val == trig:
                    return True
    return False


def get_empty_style_dict() -> dict[str, Any]:
    """Derive a completely blank v3 config where every scalar is '', toggles are False, and arrays are []."""
    out: dict[str, Any] = {}
    for tab in STYLE_TABS_SCHEMA:
        for sec in tab["sections"]:
            sec_dict = out.setdefault(sec["id"], {})
            for fld in sec["fields"]:
                ftype = fld["type"]
                if ftype == "ref_res":
                    sec_dict["reference_width"] = ""
                    sec_dict["reference_height"] = ""
                elif ftype == "toggle":
                    sec_dict[fld["key"]] = False
                elif ftype == "gradient":
                    sec_dict[fld["key"]] = []
                else:
                    sec_dict[fld["key"]] = ""
    if "layout" in out:
        out["layout"].setdefault("alignment", "")
        out["layout"].setdefault("anchor", "")
    return out


def get_empty_preset_template() -> dict[str, Any]:
    """Canonical blank preset JSON used when clicking Create New or Empty Template."""
    return {
        "schema_version": PRESET_SCHEMA_VERSION,
        "name": "",
        "category": "",
        "role": "",
        "tags": [],
        "description": "",
        "config": get_empty_style_dict(),
    }


def get_style_schema_payload() -> dict[str, Any]:
    """Payload served by GET /api/subtitles/style-schema so frontend UI auto-renders all controls."""
    return {
        "schema_version": PRESET_SCHEMA_VERSION,
        "tabs": STYLE_TABS_SCHEMA,
        "defaults": get_default_style_dict(),
        "empty_template": get_empty_preset_template(),
    }


def build_schema_enum_summary() -> str:
    """Auto-generate enum reference text directly from STYLE_TABS_SCHEMA for AI preset prompts."""
    lines = ["- role: subtitle | hook | title_card"]
    for tab in STYLE_TABS_SCHEMA:
        for sec in tab["sections"]:
            for fld in sec["fields"]:
                opts = fld.get("options")
                if opts:
                    vals = " | ".join(o["value"] for o in opts)
                    lines.append(f"- {sec['id']}.{fld['key']}: {vals}")
    lines.append("- layout.alignment: 1..9 (ASS numpad: 2=bottom-center, 5=center, 8=top-center)")
    return "\n".join(lines)
