from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator
from .style_codec import prepare_render_style_dict, sanitize_raw_style_config
from .style_registry import PRESET_SCHEMA_VERSION

ExportMode = Literal["srt", "mov", "both", "mp4_burned", "sfx_only"]
AlphaCodec = Literal["prores_4444", "prores_4444_compact", "qtrle_mov", "png_mov"]
RenderEngine = Literal["auto", "rgba_pro", "ass_fast"]
TimelineMode = Literal["full_sync", "trimmed_slice"]
WhisperModelSize = str

# Open string aliases keep future plugin modes & newer JSON presets 100% forward-compatible!
DisplayMode = str
TextTransform = str
FillMode = str
ActiveWordMode = str
LineJoinMode = str
GlowScope = str
BackdropMode = str
BackdropScope = str
EmojiPosition = str
PresetRole = str
AnchorMode = str
EnterType = str
ExitType = str
EasingType = str
AmbientEffect = str


class ExtensibleModel(BaseModel):
    """Base schema preserving future/unknown JSON fields without dropping or crashing."""
    model_config = ConfigDict(extra="allow")


def _clamp_hex(val: Any, fallback: str) -> str:
    if not isinstance(val, str):
        return fallback
    s = val.strip()
    if not s.startswith("#"):
        s = "#" + s
    if len(s) == 4:
        s = "#" + "".join(ch * 2 for ch in s[1:])
    if len(s) == 7 and all(ch in "0123456789abcdefABCDEF" for ch in s[1:]):
        return s.upper()
    return fallback


class PacingConfig(ExtensibleModel):
    display_mode: DisplayMode = "chunk"
    max_words_per_line: int = Field(default=4, ge=1, le=24)
    max_lines: int = Field(default=2, ge=1, le=12)
    word_reveal_mode: str = "fade_in"
    word_reveal_ms: int = Field(default=110, ge=30, le=500)
    paragraph_max_words: int = Field(default=36, ge=8, le=120)
    auto_fit_frame: bool = False
    strip_punctuation: bool = False


class TypographyConfig(ExtensibleModel):
    font_family: str = "DejaVu Sans"
    fallback_font: str = "Noto Sans"
    font_size: int = Field(default=62, ge=16, le=220)
    font_weight: int = Field(default=800, ge=300, le=900)
    italic: bool = False
    underline: bool = False
    text_transform: TextTransform = "none"
    letter_spacing: float = Field(default=0.0, ge=-4.0, le=24.0)
    line_height: float = Field(default=1.18, ge=0.8, le=2.2)
    word_spacing: float = Field(default=0.0, ge=-6.0, le=30.0)
    max_width_pct: int = Field(default=88, ge=30, le=98)
    text_align: str = "auto"
    rotation: float = Field(default=0.0, ge=-45.0, le=45.0)
    fill_mode: FillMode = "solid"
    primary_color: str = "#FFFFFF"
    gradient_colors: list[str] = Field(default_factory=lambda: ["#FFFFFF", "#A5F3FC"])
    gradient_angle: float = Field(default=180.0, ge=0.0, le=360.0)

    @model_validator(mode="after")
    def _normalize_colors(self) -> "TypographyConfig":
        self.primary_color = _clamp_hex(self.primary_color, "#FFFFFF")
        cleaned = [_clamp_hex(c, "#FFFFFF") for c in (self.gradient_colors or [])][:4]
        if len(cleaned) < 2:
            cleaned = [self.primary_color, "#A5F3FC"]
        self.gradient_colors = cleaned
        return self


class ActiveWordConfig(ExtensibleModel):
    enabled: bool = True
    mode: ActiveWordMode = "color"
    text_color: str = "#FACC15"
    spoken_color: str = "#E4E4E7"
    upcoming_opacity: float = Field(default=1.0, ge=0.15, le=1.0)
    pill_bg_color: str = "#EF4444"
    pill_padding_x: float = Field(default=14.0, ge=0.0, le=48.0)
    pill_padding_y: float = Field(default=6.0, ge=0.0, le=32.0)
    pill_radius: float = Field(default=10.0, ge=0.0, le=40.0)
    pill_sliding: bool = False
    pop_scale: float = Field(default=108.0, ge=90.0, le=150.0)
    y_offset_px: float = Field(default=0.0, ge=-30.0, le=30.0)
    jitter_rotation_deg: float = Field(default=0.0, ge=0.0, le=12.0)
    emphasis_color: str = "#FACC15"
    emphasis_scale: float = Field(default=114.0, ge=100.0, le=160.0)
    marker_bg_color: str = "#EF4444"
    marker_text_color: str = "#FFFFFF"

    @model_validator(mode="after")
    def _normalize_colors(self) -> "ActiveWordConfig":
        self.text_color = _clamp_hex(self.text_color, "#FACC15")
        self.spoken_color = _clamp_hex(self.spoken_color, "#E4E4E7")
        self.pill_bg_color = _clamp_hex(self.pill_bg_color, "#EF4444")
        self.emphasis_color = _clamp_hex(self.emphasis_color, "#FACC15")
        self.marker_bg_color = _clamp_hex(self.marker_bg_color, "#EF4444")
        self.marker_text_color = _clamp_hex(self.marker_text_color, "#FFFFFF")
        return self


class OutlineConfig(ExtensibleModel):
    enabled: bool = True
    color: str = "#000000"
    width: float = Field(default=3.0, ge=0.0, le=20.0)
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    line_join: LineJoinMode = "round"
    sticker_enabled: bool = False
    sticker_color: str = "#FFFFFF"
    sticker_width: float = Field(default=8.0, ge=0.0, le=24.0)

    @model_validator(mode="after")
    def _normalize_colors(self) -> "OutlineConfig":
        self.color = _clamp_hex(self.color, "#000000")
        self.sticker_color = _clamp_hex(self.sticker_color, "#FFFFFF")
        return self


class Extrusion3DConfig(ExtensibleModel):
    enabled: bool = False
    color: str = "#0E7490"
    depth_px: float = Field(default=6.0, ge=0.0, le=24.0)
    angle_deg: float = Field(default=135.0, ge=0.0, le=360.0)

    @model_validator(mode="after")
    def _normalize_colors(self) -> "Extrusion3DConfig":
        self.color = _clamp_hex(self.color, "#0E7490")
        return self


class ShadowConfig(ExtensibleModel):
    enabled: bool = True
    color: str = "#000000"
    opacity: float = Field(default=0.6, ge=0.0, le=1.0)
    offset_x: float = Field(default=0.0, ge=-40.0, le=40.0)
    offset_y: float = Field(default=4.0, ge=-40.0, le=40.0)
    blur: float = Field(default=6.0, ge=0.0, le=40.0)

    @model_validator(mode="after")
    def _normalize_colors(self) -> "ShadowConfig":
        self.color = _clamp_hex(self.color, "#000000")
        return self


class GlowConfig(ExtensibleModel):
    enabled: bool = False
    color: str = "#22D3EE"
    spread: float = Field(default=5.0, ge=0.0, le=30.0)
    blur: float = Field(default=14.0, ge=0.0, le=50.0)
    opacity: float = Field(default=0.72, ge=0.0, le=1.0)
    inner_core: bool = True
    apply_to: GlowScope = "active_word"

    @model_validator(mode="after")
    def _normalize_colors(self) -> "GlowConfig":
        self.color = _clamp_hex(self.color, "#22D3EE")
        return self


class BackdropConfig(ExtensibleModel):
    mode: BackdropMode = "none"
    scope: BackdropScope = "block"
    color: str = "#18181B"
    opacity: float = Field(default=0.78, ge=0.0, le=1.0)
    blur_px: float = Field(default=0.0, ge=0.0, le=32.0)
    padding_x: float = Field(default=22.0, ge=0.0, le=80.0)
    padding_y: float = Field(default=10.0, ge=0.0, le=60.0)
    border_radius: float = Field(default=14.0, ge=0.0, le=60.0)
    skew_x: float = Field(default=0.0, ge=-25.0, le=25.0)
    border_color: str = "#FFFFFF"
    border_width: float = Field(default=0.0, ge=0.0, le=12.0)
    neumorph_light: str = "#FFFFFF"
    neumorph_dark: str = "#000000"
    neumorph_intensity: float = Field(default=0.45, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _normalize_colors(self) -> "BackdropConfig":
        self.color = _clamp_hex(self.color, "#18181B")
        self.border_color = _clamp_hex(self.border_color, "#FFFFFF")
        self.neumorph_light = _clamp_hex(self.neumorph_light, "#FFFFFF")
        self.neumorph_dark = _clamp_hex(self.neumorph_dark, "#000000")
        return self


class DecorationsConfig(ExtensibleModel):
    emoji_enabled: bool = False
    emoji_position: EmojiPosition = "top"
    emoji_scale: float = Field(default=1.2, ge=0.6, le=2.5)
    emoji_bounce: bool = True


class SfxConfig(ExtensibleModel):
    enabled: bool = False
    preset: str = "mech_thock"
    trigger: str = "per_word"
    hits_per_word: int = Field(default=1, ge=1, le=5)
    chars_per_click: int = Field(default=2, ge=1, le=5)
    volume: float = Field(default=0.55, ge=0.05, le=1.0)
    pitch_variance: float = Field(default=0.08, ge=0.0, le=0.35)
    custom_path: str = ""


class LayoutConfig(ExtensibleModel):
    reference_width: int = Field(default=1920, ge=360, le=3840)
    reference_height: int = Field(default=1080, ge=360, le=3840)
    alignment: int = Field(default=2, ge=1, le=9)
    anchor: AnchorMode = "center"
    pos_x: float = Field(default=0.5, ge=0.0, le=1.0)
    pos_y: float = Field(default=0.84, ge=0.0, le=1.0)
    safe_margin_x_pct: float = Field(default=6.0, ge=0.0, le=25.0)
    safe_margin_y_pct: float = Field(default=10.0, ge=0.0, le=25.0)


class MotionConfig(ExtensibleModel):
    enter_type: EnterType = "popup"
    exit_type: ExitType = "fade"
    easing: EasingType = "ease_out_back"
    scale_from: float = Field(default=80.0, ge=30.0, le=200.0)
    scale_peak: float = Field(default=108.0, ge=95.0, le=170.0)
    bounce_intensity: float = Field(default=0.55, ge=0.0, le=1.0)
    duration_ms: int = Field(default=150, ge=40, le=800)
    stagger_ms: int = Field(default=0, ge=0, le=200)
    slide_px: float = Field(default=28.0, ge=0.0, le=180.0)
    blur_in_px: float = Field(default=0.0, ge=0.0, le=30.0)
    fade_in_ms: int = Field(default=50, ge=0, le=500)
    fade_out_ms: int = Field(default=50, ge=0, le=500)
    ambient_effect: AmbientEffect = "none"
    ambient_intensity: float = Field(default=0.3, ge=0.0, le=1.0)


def upgrade_legacy_flat_style(raw: dict[str, Any]) -> dict[str, Any]:
    """Upgrade flat v1 style dicts into canonical nested v3 dicts while preserving future sections."""
    has_nested = any(isinstance(v, dict) for v in raw.values())
    has_legacy_flat = any(k in raw for k in ("font_family", "font_size", "highlight_color", "outline_width", "animation_type"))
    if has_nested or not has_legacy_flat:
        return raw

    anim = str(raw.get("animation_type") or "popup").lower()
    hi_color = _clamp_hex(raw.get("highlight_color"), "#FACC15")
    is_marker = anim == "marker"
    enter_map = {"none": "none", "popup": "popup", "bounce": "bounce", "marker": "popup"}
    return {
        "preset_id": raw.get("preset_id"),
        "preset_name": str(raw.get("preset_name") or raw.get("name") or "Pop Yellow"),
        "pacing": {"display_mode": "chunk", "max_words_per_line": 5, "max_lines": 2, "strip_punctuation": False},
        "typography": {
            "font_family": str(raw.get("font_family") or "DejaVu Sans"),
            "font_size": int(raw.get("font_size") or 62),
            "primary_color": _clamp_hex(raw.get("primary_color"), "#FFFFFF"),
        },
        "active_word": {
            "enabled": anim != "none",
            "mode": "pill" if is_marker else "color",
            "text_color": "#FFFFFF" if is_marker else hi_color,
            "pill_bg_color": hi_color if is_marker else "#EF4444",
            "marker_bg_color": hi_color if is_marker else "#EF4444",
            "pop_scale": 112.0 if anim == "bounce" else 106.0,
        },
        "outline": {
            "enabled": float(raw.get("outline_width", 3.0)) > 0,
            "color": _clamp_hex(raw.get("outline_color"), "#000000"),
            "width": float(raw.get("outline_width", 3.0)),
            "line_join": "round",
        },
        "layout": {
            "reference_width": 1920,
            "reference_height": 1080,
            "alignment": int(raw.get("alignment") or 2),
            "pos_x": float(raw.get("pos_x", 0.5)),
            "pos_y": float(raw.get("pos_y", 0.84)),
        },
        "motion": {
            "enter_type": enter_map.get(anim, "popup"),
            "exit_type": "fade" if anim != "none" else "none",
        },
    }


class SubtitleStyleConfig(ExtensibleModel):
    preset_id: int | None = None
    preset_name: str = "Pop Yellow"
    pacing: PacingConfig = Field(default_factory=PacingConfig)
    typography: TypographyConfig = Field(default_factory=TypographyConfig)
    active_word: ActiveWordConfig = Field(default_factory=ActiveWordConfig)
    outline: OutlineConfig = Field(default_factory=OutlineConfig)
    extrusion_3d: Extrusion3DConfig = Field(default_factory=Extrusion3DConfig)
    shadow: ShadowConfig = Field(default_factory=ShadowConfig)
    glow: GlowConfig = Field(default_factory=GlowConfig)
    backdrop: BackdropConfig = Field(default_factory=BackdropConfig)
    decorations: DecorationsConfig = Field(default_factory=DecorationsConfig)
    sfx: SfxConfig = Field(default_factory=SfxConfig)
    layout: LayoutConfig = Field(default_factory=LayoutConfig)
    motion: MotionConfig = Field(default_factory=MotionConfig)

    @model_validator(mode="before")
    @classmethod
    def _accept_legacy_flat(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return prepare_render_style_dict(data, legacy_upgrader=upgrade_legacy_flat_style)
        return data


def resolve_style_for_render(raw: Any) -> SubtitleStyleConfig:
    """Resolve any authored (possibly sparse/empty-valued) preset config into a render-safe model."""
    if isinstance(raw, SubtitleStyleConfig):
        return raw.model_copy(deep=True)
    return SubtitleStyleConfig.model_validate(raw if isinstance(raw, dict) else {})


# Backward-compatible alias used across existing callers
SubtitleStyle = SubtitleStyleConfig


class CueOverride(ExtensibleModel):
    alignment: int | None = Field(default=None, ge=1, le=9)
    pos_x: float | None = Field(default=None, ge=0.0, le=1.0)
    pos_y: float | None = Field(default=None, ge=0.0, le=1.0)
    font_size: int | None = Field(default=None, ge=16, le=220)
    primary_color: str | None = None
    active_color: str | None = None
    enter_type: EnterType | None = None
    backdrop_mode: BackdropMode | None = None
    glow_enabled: bool | None = None


class SubtitleWord(ExtensibleModel):
    text: str
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    highlight: bool = False
    emphasis: bool = False
    marker: bool = False
    marker_color: str = ""
    marker_text_color: str = ""
    marker_style: str = ""

    @model_validator(mode="after")
    def _normalize_marker_colors(self) -> "SubtitleWord":
        if self.marker_color:
            self.marker_color = _clamp_hex(self.marker_color, "")
        if self.marker_text_color:
            self.marker_text_color = _clamp_hex(self.marker_text_color, "")
        return self


class SubtitleSegment(ExtensibleModel):
    id: str
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    text: str
    words: list[SubtitleWord] = Field(default_factory=list)
    enabled: bool = True
    role: PresetRole = "subtitle"
    preset_id: int | None = None
    emoji: str = ""
    override: CueOverride | None = None


class RenderRange(ExtensibleModel):
    id: str = "range_1"
    label: str = "Range 1"
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    enabled: bool = True


class SubtitleDraft(ExtensibleModel):
    version: int = 3
    source_path: str
    duration: float = Field(default=0.0, ge=0.0)
    language: str = "auto"
    model: str = "small"
    canvas_width: int = Field(default=1920, ge=360, le=3840)
    canvas_height: int = Field(default=1080, ge=360, le=3840)
    fps: int = Field(default=30, ge=15, le=120)
    auto_ratio: bool = False
    timeline_mode: TimelineMode = "full_sync"
    render_ranges: list[RenderRange] = Field(default_factory=list)
    style: SubtitleStyleConfig = Field(default_factory=SubtitleStyleConfig)
    segments: list[SubtitleSegment] = Field(default_factory=list)


class TranscribeRequest(BaseModel):
    source_path: str = Field(..., min_length=1)
    target_folder: str = ""
    output_stem: str = ""
    model: WhisperModelSize = "small"
    language: str = "auto"
    max_words_per_cue: int = Field(default=4, ge=1, le=80)
    export_mode: ExportMode = "srt"
    alpha_codec: AlphaCodec = "prores_4444"
    render_engine: RenderEngine = "auto"
    embed_sfx: bool = True
    export_sfx_separate: bool = False
    canvas_width: int | None = Field(default=None, ge=360, le=3840)
    canvas_height: int | None = Field(default=None, ge=360, le=3840)
    fps: int | None = Field(default=None, ge=15, le=120)
    preset_id: int | None = None
    style: SubtitleStyleConfig = Field(default_factory=SubtitleStyleConfig)


class SfxPackUpsertRequest(BaseModel):
    id: str | None = None
    name: str = Field(..., min_length=1, max_length=64)
    items: list[str] = Field(..., min_length=1, max_length=32)


class SaveDraftRequest(BaseModel):
    draft_path: str = Field(..., min_length=1)
    draft: SubtitleDraft


class ExportSubtitlesRequest(BaseModel):
    draft_path: str = ""
    draft: SubtitleDraft | None = None
    target_folder: str = ""
    output_stem: str = ""
    export_mode: ExportMode = "both"
    alpha_codec: AlphaCodec = "prores_4444"
    render_engine: RenderEngine = "auto"
    embed_sfx: bool = True
    export_sfx_separate: bool = False
    timeline_mode: TimelineMode | None = None
    render_ranges: list[RenderRange] | None = None


class SubtitlePresetUpsert(ExtensibleModel):
    schema_version: str = PRESET_SCHEMA_VERSION
    id: int | None = None
    uuid: str = Field(default="", max_length=64)
    name: str = Field(..., min_length=1, max_length=100)
    category: str = Field(default="", max_length=60)
    role: PresetRole = Field(default="", max_length=40)
    tags: list[str] = Field(default_factory=list)
    description: str = Field(default="", max_length=400)
    is_favorite: bool | None = None
    sort_order: int | None = None
    replace_existing: bool = False
    config: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="before")
    @classmethod
    def _accept_legacy_preset_payload(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        out = dict(data)
        if out.get("category") is None:
            out["category"] = ""
        if out.get("role") is None:
            out["role"] = ""
        if out.get("description") is None:
            out["description"] = ""
        if out.get("tags") is None:
            out["tags"] = []
        if "config" not in out:
            meta_keys = {
                "schema_version", "id", "uuid", "name", "category", "role",
                "tags", "description", "is_favorite", "sort_order", "replace_existing",
                "is_builtin", "slug", "version", "checksum", "created_at", "updated_at",
            }
            cfg_fields = {k: v for k, v in out.items() if k not in meta_keys}
            if cfg_fields:
                out = {k: out[k] for k in out if k in meta_keys}
                out["config"] = upgrade_legacy_flat_style(cfg_fields)
        return out

    @model_validator(mode="after")
    def _validate_raw_config(self) -> "SubtitlePresetUpsert":
        self.config = sanitize_raw_style_config(self.config, legacy_upgrader=upgrade_legacy_flat_style)
        return self


# Legacy name alias
SubtitlePresetCreate = SubtitlePresetUpsert


class PresetImportRequest(BaseModel):
    payload: Any
    replace_existing: bool = False


class PresetValidateRequest(BaseModel):
    payload: Any
