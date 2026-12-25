import json
from typing import Any
from .style_registry import (
    PRESET_SCHEMA_VERSION,
    build_full_schema_field_guide,
    get_empty_preset_template,
    get_null_preset_template,
)

# Curated cross-domain keyword -> emoji map for optional Auto Emoji Overlay
EMOJI_KEYWORDS: dict[str, str] = {
    "fire": "🔥", "hot": "🔥", "lit": "🔥", "burn": "🔥", "viral": "🔥",
    "money": "💰", "cash": "💵", "rich": "💰", "dollar": "💵", "profit": "📈",
    "million": "💸", "billion": "💎", "gold": "🏆", "win": "🏆", "winner": "🏆",
    "rocket": "🚀", "launch": "🚀", "grow": "🚀", "growth": "📈", "fast": "⚡",
    "speed": "⚡", "power": "⚡", "energy": "⚡", "shock": "😱", "secret": "🤫",
    "warning": "⚠️", "danger": "⚠️", "stop": "🛑", "mistake": "❌", "wrong": "❌",
    "error": "❌", "fail": "💀", "dead": "💀", "horror": "👻", "scary": "😱",
    "dark": "🌑", "night": "🌙", "ghost": "👻", "blood": "🩸", "fear": "😨",
    "love": "❤️", "heart": "❤️", "happy": "😄", "smile": "😊", "laugh": "😂",
    "cry": "😢", "sad": "💔", "angry": "😡", "mind": "🤯", "brain": "🧠",
    "idea": "💡", "smart": "🧠", "ai": "🤖", "robot": "🤖", "future": "🔮",
    "code": "💻", "video": "🎬", "camera": "🎥", "music": "🎵", "voice": "🎙️",
    "time": "⏳", "clock": "⏰", "world": "🌍", "earth": "🌍", "history": "📜",
    "king": "👑", "war": "⚔️", "magic": "✨", "star": "⭐", "sun": "☀️",
    "check": "✅", "yes": "✅", "true": "✅", "correct": "✅", "100": "💯",
    "subscribe": "🔔", "like": "👍", "comment": "💬", "share": "🔁",
}


def _preset(
    *,
    slug: str,
    name: str,
    category: str,
    role: str,
    tags: list[str],
    description: str,
    config: dict[str, Any],
) -> dict[str, Any]:
    return {
        "schema_version": PRESET_SCHEMA_VERSION,
        "slug": slug,
        "name": name,
        "category": category,
        "role": role,
        "tags": tags,
        "description": description,
        "is_builtin": True,
        "config": config,
    }


STARTER_PRESETS: list[dict[str, Any]] = [
    _preset(
        slug="neon-cyberpunk-pop",
        name="Neon Cyberpunk Pop",
        category="Neon & Glow",
        role="subtitle",
        tags=["shorts", "neon", "sliding-pill", "bounce"],
        description="High-contrast glowing Shorts caption with smooth sliding cyan pill and spring pop",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 3, "max_lines": 2, "strip_punctuation": True},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 66, "font_weight": 800,
                "text_transform": "uppercase", "letter_spacing": 1.0, "line_height": 1.15, "max_width_pct": 88,
                "fill_mode": "solid", "primary_color": "#FFFFFF", "gradient_colors": ["#FFFFFF", "#A5F3FC"], "gradient_angle": 180,
            },
            "active_word": {
                "enabled": True, "mode": "pill", "text_color": "#09090B", "spoken_color": "#E4E4E7",
                "upcoming_opacity": 0.68, "pill_bg_color": "#22D3EE", "pill_padding_x": 14, "pill_padding_y": 6,
                "pill_radius": 10, "pill_sliding": True, "pop_scale": 112, "y_offset_px": -4,
                "jitter_rotation_deg": 0.0, "emphasis_color": "#FACC15", "emphasis_scale": 116,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 3.5, "opacity": 1.0, "line_join": "round"},
            "extrusion_3d": {"enabled": False, "color": "#0E7490", "depth_px": 6.0, "angle_deg": 135},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.65, "offset_x": 0.0, "offset_y": 5.0, "blur": 6.0},
            "glow": {"enabled": True, "color": "#22D3EE", "spread": 6.0, "blur": 14.0, "opacity": 0.72, "inner_core": True, "apply_to": "active_word"},
            "backdrop": {"mode": "none", "scope": "block", "color": "#18181B", "opacity": 0.78, "blur_px": 0, "padding_x": 22, "padding_y": 10, "border_radius": 14},
            "decorations": {"emoji_enabled": False, "emoji_position": "top", "emoji_scale": 1.2, "emoji_bounce": True},
            "layout": {"reference_width": 1080, "reference_height": 1920, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.80, "safe_margin_x_pct": 6, "safe_margin_y_pct": 12},
            "motion": {"enter_type": "bounce", "exit_type": "fade", "easing": "spring", "scale_from": 72, "scale_peak": 114, "bounce_intensity": 0.7, "duration_ms": 160, "stagger_ms": 30, "slide_px": 26, "blur_in_px": 0, "fade_in_ms": 50, "fade_out_ms": 50, "ambient_effect": "none", "ambient_intensity": 0.3},
        },
    ),
    _preset(
        slug="hormozi-viral-punch",
        name="Hormozi Viral Punch",
        category="Shorts / Viral",
        role="subtitle",
        tags=["hormozi", "shorts", "emoji", "jitter"],
        description="Punchy 3-word captions with yellow active pop, slight Hormozi tilt, thick round stroke & top emoji",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 3, "max_lines": 2, "strip_punctuation": True},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 72, "font_weight": 900,
                "text_transform": "uppercase", "letter_spacing": 0.5, "line_height": 1.12, "max_width_pct": 86,
                "fill_mode": "solid", "primary_color": "#FFFFFF", "gradient_colors": ["#FFFFFF", "#FEF08A"], "gradient_angle": 180,
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#4ADE80", "spoken_color": "#FFFFFF",
                "upcoming_opacity": 0.85, "pill_bg_color": "#EF4444", "pill_sliding": False,
                "pop_scale": 116, "y_offset_px": -5, "jitter_rotation_deg": 2.5, "emphasis_color": "#FACC15", "emphasis_scale": 120,
            },
            "outline": {"enabled": True, "color": "#000000", "width": 5.5, "opacity": 1.0, "line_join": "round"},
            "extrusion_3d": {"enabled": False, "color": "#111827", "depth_px": 5.0, "angle_deg": 135},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.82, "offset_x": 0.0, "offset_y": 6.0, "blur": 8.0},
            "glow": {"enabled": False, "color": "#4ADE80", "spread": 4.0, "blur": 10.0, "opacity": 0.5, "inner_core": False, "apply_to": "active_word"},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": True, "emoji_position": "top", "emoji_scale": 1.35, "emoji_bounce": True},
            "layout": {"reference_width": 1080, "reference_height": 1920, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.78},
            "motion": {"enter_type": "bounce", "exit_type": "scale_down", "easing": "spring", "scale_from": 68, "scale_peak": 116, "bounce_intensity": 0.78, "duration_ms": 150, "stagger_ms": 20, "fade_in_ms": 35, "fade_out_ms": 40, "ambient_effect": "none"},
        },
    ),
    _preset(
        slug="mrbeast-3d-impact",
        name="MrBeast 3D Impact",
        category="Shorts / Viral",
        role="subtitle",
        tags=["3d", "extrusion", "sticker", "youtube"],
        description="Bold blocky 3D extrusion with thick white sticker cutout border and crisp round stroke joins",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 3, "max_lines": 1, "strip_punctuation": True},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 74, "font_weight": 900,
                "text_transform": "uppercase", "letter_spacing": 1.2, "line_height": 1.1, "max_width_pct": 90,
                "fill_mode": "gradient", "primary_color": "#FACC15", "gradient_colors": ["#FEF08A", "#F59E0B"], "gradient_angle": 180,
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#FFFFFF", "spoken_color": "#FDE047",
                "upcoming_opacity": 0.9, "pop_scale": 115, "y_offset_px": -4, "jitter_rotation_deg": 1.5,
                "emphasis_color": "#EF4444", "emphasis_scale": 122,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 4.5, "opacity": 1.0, "line_join": "round", "sticker_enabled": True, "sticker_color": "#FFFFFF", "sticker_width": 9.0},
            "extrusion_3d": {"enabled": True, "color": "#92400E", "depth_px": 7.0, "angle_deg": 135},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.75, "offset_x": 2.0, "offset_y": 8.0, "blur": 10.0},
            "glow": {"enabled": False},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False, "emoji_position": "top", "emoji_scale": 1.2, "emoji_bounce": True},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.84},
            "motion": {"enter_type": "popup", "exit_type": "fade", "easing": "ease_out_back", "scale_from": 75, "scale_peak": 112, "bounce_intensity": 0.65, "duration_ms": 140, "fade_in_ms": 30, "fade_out_ms": 40},
        },
    ),
    _preset(
        slug="karaoke-gradient-sweep",
        name="Karaoke Gradient Sweep",
        category="Neon & Glow",
        role="subtitle",
        tags=["karaoke", "gradient", "smooth", "reels"],
        description="Cyan-to-violet gradient typography with left-to-right karaoke sweep and soft dimmed upcoming words",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 4, "max_lines": 2, "strip_punctuation": False},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 62, "font_weight": 800,
                "text_transform": "none", "letter_spacing": 0.5, "line_height": 1.2, "max_width_pct": 86,
                "fill_mode": "gradient", "primary_color": "#FFFFFF", "gradient_colors": ["#22D3EE", "#A855F7"], "gradient_angle": 90,
            },
            "active_word": {
                "enabled": True, "mode": "karaoke_fill", "text_color": "#22D3EE", "spoken_color": "#E2E8F0",
                "upcoming_opacity": 0.52, "pop_scale": 106, "y_offset_px": -2, "emphasis_color": "#F472B6", "emphasis_scale": 112,
            },
            "outline": {"enabled": True, "color": "#0F172A", "width": 3.0, "opacity": 0.95, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.55, "offset_x": 0.0, "offset_y": 4.0, "blur": 8.0},
            "glow": {"enabled": True, "color": "#A855F7", "spread": 5.0, "blur": 16.0, "opacity": 0.6, "inner_core": True, "apply_to": "all"},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.85},
            "motion": {"enter_type": "slide_up", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 180, "slide_px": 24, "fade_in_ms": 80, "fade_out_ms": 80},
        },
    ),
    _preset(
        slug="soft-neumorph-pill",
        name="Soft Neumorph Pill",
        category="Neumorphism & Pill",
        role="subtitle",
        tags=["neumorph", "pill", "modern", "clean"],
        description="Tactile neumorphic matte pill backdrop with soft dual bevel shadows and clean active word tint",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 4, "max_lines": 2, "strip_punctuation": False},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 54, "font_weight": 700,
                "text_transform": "none", "letter_spacing": 0.4, "line_height": 1.22, "max_width_pct": 84,
                "fill_mode": "solid", "primary_color": "#F4F4F5", "gradient_colors": ["#F4F4F5", "#D4D4D8"], "gradient_angle": 180,
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#38BDF8", "spoken_color": "#E4E4E7",
                "upcoming_opacity": 0.65, "pop_scale": 105, "y_offset_px": 0, "emphasis_color": "#FACC15", "emphasis_scale": 110,
            },
            "outline": {"enabled": False, "color": "#000000", "width": 0.0, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.35, "offset_x": 0.0, "offset_y": 2.0, "blur": 4.0},
            "glow": {"enabled": False},
            "backdrop": {
                "mode": "neumorph", "scope": "block", "color": "#222630", "opacity": 0.92, "blur_px": 0,
                "padding_x": 28, "padding_y": 14, "border_radius": 22, "skew_x": 0.0,
                "border_color": "#FFFFFF", "border_width": 1.0,
                "neumorph_light": "#FFFFFF", "neumorph_dark": "#000000", "neumorph_intensity": 0.5,
            },
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.85},
            "motion": {"enter_type": "slide_up", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 200, "slide_px": 22, "fade_in_ms": 90, "fade_out_ms": 90, "ambient_effect": "float", "ambient_intensity": 0.25},
        },
    ),
    _preset(
        slug="sporty-frosted-glass",
        name="Sporty Frosted Glass",
        category="Neumorphism & Pill",
        role="subtitle",
        tags=["glass", "frosted", "skew", "modern"],
        description="Frosted glass pill with subtle sporty slant (-7°) and bright emerald highlight underline",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 4, "max_lines": 2, "strip_punctuation": True},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 56, "font_weight": 800,
                "italic": True, "text_transform": "uppercase", "letter_spacing": 0.8, "line_height": 1.18,
                "fill_mode": "solid", "primary_color": "#FFFFFF",
            },
            "active_word": {
                "enabled": True, "mode": "underline", "text_color": "#34D399", "spoken_color": "#E4E4E7",
                "upcoming_opacity": 0.6, "pill_bg_color": "#10B981", "pop_scale": 106, "y_offset_px": -2,
                "emphasis_color": "#FACC15", "emphasis_scale": 112,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 1.5, "opacity": 0.7, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.45, "offset_x": 0.0, "offset_y": 4.0, "blur": 8.0},
            "glow": {"enabled": False},
            "backdrop": {
                "mode": "frosted", "scope": "line", "color": "#0F172A", "opacity": 0.68, "blur_px": 12,
                "padding_x": 24, "padding_y": 10, "border_radius": 12, "skew_x": -7.0,
                "border_color": "#38BDF8", "border_width": 1.5,
            },
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.84},
            "motion": {"enter_type": "slide_up", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 170, "slide_px": 26, "fade_in_ms": 70, "fade_out_ms": 70},
        },
    ),
    _preset(
        slug="viral-hook-slam",
        name="Viral Hook Slam",
        category="Hooks",
        role="hook",
        tags=["hook", "slam", "blur-reveal", "gold"],
        description="High-impact center/top video opener hook with 160% slam-in, blur reveal, gold gradient & pulse glow",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 3, "max_lines": 2, "strip_punctuation": True},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 86, "font_weight": 900,
                "text_transform": "uppercase", "letter_spacing": 1.5, "line_height": 1.08, "max_width_pct": 88,
                "fill_mode": "gradient", "primary_color": "#FEF08A", "gradient_colors": ["#FFFFFF", "#FACC15", "#F97316"], "gradient_angle": 180,
            },
            "active_word": {
                "enabled": False, "mode": "glow_only", "text_color": "#FACC15", "spoken_color": "#FFFFFF",
                "upcoming_opacity": 1.0, "pop_scale": 106, "emphasis_color": "#EF4444", "emphasis_scale": 118,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 5.0, "opacity": 1.0, "line_join": "round"},
            "extrusion_3d": {"enabled": True, "color": "#7C2D12", "depth_px": 8.0, "angle_deg": 135},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.8, "offset_x": 0.0, "offset_y": 10.0, "blur": 14.0},
            "glow": {"enabled": True, "color": "#F59E0B", "spread": 8.0, "blur": 20.0, "opacity": 0.7, "inner_core": True, "apply_to": "all"},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": True, "emoji_position": "top", "emoji_scale": 1.4, "emoji_bounce": True},
            "layout": {"reference_width": 1080, "reference_height": 1920, "alignment": 5, "anchor": "center", "pos_x": 0.5, "pos_y": 0.32},
            "motion": {"enter_type": "hook_slam", "exit_type": "scale_down", "easing": "ease_out_back", "scale_from": 165, "scale_peak": 100, "bounce_intensity": 0.5, "duration_ms": 220, "blur_in_px": 14, "fade_in_ms": 60, "fade_out_ms": 100, "ambient_effect": "pulse_glow", "ambient_intensity": 0.45},
        },
    ),
    _preset(
        slug="glitch-reveal-hook",
        name="Glitch Reveal Hook",
        category="Hooks",
        role="hook",
        tags=["hook", "glitch", "horror", "thriller", "build-up"],
        description="Dark thriller & tech hook with progressive word build-up, red marker accent & RGB chromatic glitch",
        config={
            "pacing": {"display_mode": "build_up", "max_words_per_line": 3, "max_lines": 2, "strip_punctuation": False},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 76, "font_weight": 900,
                "text_transform": "uppercase", "letter_spacing": 2.0, "line_height": 1.12, "max_width_pct": 88,
                "fill_mode": "solid", "primary_color": "#FFFFFF",
            },
            "active_word": {
                "enabled": True, "mode": "pill", "text_color": "#FFFFFF", "spoken_color": "#D4D4D8",
                "upcoming_opacity": 0.4, "pill_bg_color": "#DC2626", "pill_padding_x": 16, "pill_padding_y": 6,
                "pill_radius": 6, "pill_sliding": False, "pop_scale": 110, "emphasis_color": "#FACC15", "emphasis_scale": 116,
            },
            "outline": {"enabled": True, "color": "#000000", "width": 3.5, "opacity": 1.0, "line_join": "miter"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.85, "offset_x": 0.0, "offset_y": 6.0, "blur": 10.0},
            "glow": {"enabled": True, "color": "#EF4444", "spread": 5.0, "blur": 14.0, "opacity": 0.65, "inner_core": False, "apply_to": "active_word"},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 5, "anchor": "center", "pos_x": 0.5, "pos_y": 0.45},
            "motion": {"enter_type": "popup", "exit_type": "fade", "easing": "ease_out_cubic", "scale_from": 90, "scale_peak": 106, "duration_ms": 130, "blur_in_px": 6, "fade_in_ms": 40, "fade_out_ms": 70, "ambient_effect": "glitch", "ambient_intensity": 0.55},
        },
    ),
    _preset(
        slug="cinematic-documentary",
        name="Cinematic Documentary",
        category="Shadow & Minimal",
        role="subtitle",
        tags=["documentary", "minimal", "shadow", "bangla"],
        description="Refined documentary typography with soft blurred drop shadow, smooth fade & Bangla fallback font",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 6, "max_lines": 2, "strip_punctuation": False},
            "typography": {
                "font_family": "Liberation Sans", "fallback_font": "Noto Sans", "font_size": 52, "font_weight": 600,
                "text_transform": "none", "letter_spacing": 0.6, "line_height": 1.28, "max_width_pct": 82,
                "fill_mode": "solid", "primary_color": "#F8FAFC",
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#FDE68A", "spoken_color": "#F8FAFC",
                "upcoming_opacity": 0.82, "pop_scale": 102, "y_offset_px": 0, "emphasis_color": "#F59E0B", "emphasis_scale": 106,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 1.5, "opacity": 0.8, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.82, "offset_x": 0.0, "offset_y": 5.0, "blur": 12.0},
            "glow": {"enabled": False},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.88},
            "motion": {"enter_type": "fade", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 220, "blur_in_px": 3, "fade_in_ms": 140, "fade_out_ms": 120},
        },
    ),
    _preset(
        slug="clean-classic-white",
        name="Clean Classic White",
        category="Shadow & Minimal",
        role="subtitle",
        tags=["classic", "clean", "youtube", "fast"],
        description="Crisp broadcast white subtitle with balanced outline and fast static rendering",
        config={
            "pacing": {"display_mode": "chunk", "max_words_per_line": 6, "max_lines": 2, "strip_punctuation": False},
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 56, "font_weight": 700,
                "text_transform": "none", "letter_spacing": 0.0, "line_height": 1.2, "max_width_pct": 88,
                "fill_mode": "solid", "primary_color": "#FFFFFF",
            },
            "active_word": {
                "enabled": False, "mode": "color", "text_color": "#FACC15", "spoken_color": "#FFFFFF",
                "upcoming_opacity": 1.0, "pop_scale": 100, "emphasis_color": "#FACC15", "emphasis_scale": 108,
            },
            "outline": {"enabled": True, "color": "#000000", "width": 3.0, "opacity": 1.0, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.55, "offset_x": 0.0, "offset_y": 3.0, "blur": 4.0},
            "glow": {"enabled": False},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 2, "anchor": "center", "pos_x": 0.5, "pos_y": 0.86},
            "motion": {"enter_type": "none", "exit_type": "none", "easing": "linear", "duration_ms": 100, "fade_in_ms": 0, "fade_out_ms": 0},
        },
    ),
    _preset(
        slug="full-paragraph-reveal",
        name="Full Paragraph Reveal",
        category="Full Paragraph",
        role="subtitle",
        tags=["full-paragraph", "full-frame", "davinci", "justify", "word-by-word", "typewriter"],
        description="Full-display auto-fit justified paragraph (up to 65 words / 12 lines): fills the whole frame razor-sharp so you can resize & position anywhere in DaVinci Resolve",
        config={
            "pacing": {
                "display_mode": "paragraph_reveal",
                "max_words_per_line": 14,
                "max_lines": 12,
                "word_reveal_mode": "fade_in",
                "word_reveal_ms": 100,
                "paragraph_max_words": 65,
                "auto_fit_frame": True,
                "strip_punctuation": False,
            },
            "typography": {
                "font_family": "Liberation Sans", "fallback_font": "Noto Sans", "font_size": 86, "font_weight": 700,
                "text_transform": "none", "letter_spacing": 0.3, "line_height": 1.32, "max_width_pct": 92,
                "text_align": "justify", "fill_mode": "solid", "primary_color": "#F8FAFC",
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#FACC15", "spoken_color": "#F8FAFC",
                "upcoming_opacity": 0.2, "pop_scale": 102, "y_offset_px": 0,
                "marker_bg_color": "#FACC15", "marker_text_color": "#09090B",
                "emphasis_color": "#38BDF8", "emphasis_scale": 105,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 1.5, "opacity": 0.85, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.78, "offset_x": 0.0, "offset_y": 4.0, "blur": 10.0},
            "glow": {"enabled": False},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "sfx": {"enabled": False, "preset": "mech_thock", "trigger": "per_word", "volume": 0.50, "pitch_variance": 0.08},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 5, "anchor": "center", "pos_x": 0.5, "pos_y": 0.50, "safe_margin_x_pct": 4, "safe_margin_y_pct": 6},
            "motion": {"enter_type": "fade", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 140, "fade_in_ms": 80, "fade_out_ms": 100},
        },
    ),
    _preset(
        slug="editorial-paragraph-justify",
        name="Editorial Paragraph Justify",
        category="Paragraph & Editorial",
        role="subtitle",
        tags=["paragraph", "justify", "word-by-word", "documentary", "editorial"],
        description="Full justified paragraph with locked zero-jump layout, smooth 1-by-1 word reveal synced to voice & optional keyboard SFX",
        config={
            "pacing": {
                "display_mode": "paragraph_reveal",
                "max_words_per_line": 10,
                "max_lines": 8,
                "word_reveal_mode": "fade_in",
                "word_reveal_ms": 110,
                "paragraph_max_words": 38,
                "strip_punctuation": False,
            },
            "typography": {
                "font_family": "Liberation Sans", "fallback_font": "Noto Sans", "font_size": 46, "font_weight": 700,
                "text_transform": "none", "letter_spacing": 0.3, "line_height": 1.38, "max_width_pct": 76,
                "text_align": "justify", "fill_mode": "solid", "primary_color": "#F8FAFC",
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#FACC15", "spoken_color": "#F8FAFC",
                "upcoming_opacity": 0.2, "pop_scale": 103, "y_offset_px": 0,
                "marker_bg_color": "#FACC15", "marker_text_color": "#09090B",
                "emphasis_color": "#38BDF8", "emphasis_scale": 106,
            },
            "outline": {"enabled": True, "color": "#09090B", "width": 1.5, "opacity": 0.85, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.72, "offset_x": 0.0, "offset_y": 4.0, "blur": 10.0},
            "glow": {"enabled": False},
            "backdrop": {"mode": "none"},
            "decorations": {"emoji_enabled": False},
            "sfx": {"enabled": False, "preset": "mech_thock", "trigger": "per_word", "volume": 0.55, "pitch_variance": 0.08},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 5, "anchor": "center", "pos_x": 0.5, "pos_y": 0.52, "safe_margin_x_pct": 10, "safe_margin_y_pct": 10},
            "motion": {"enter_type": "fade", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 180, "fade_in_ms": 100, "fade_out_ms": 140},
        },
    ),
    _preset(
        slug="dark-glass-paragraph-card",
        name="Dark Glass Paragraph Card",
        category="Paragraph & Editorial",
        role="subtitle",
        tags=["paragraph", "justify", "glass", "ghost-preview", "explainer"],
        description="Frosted dark card holding a justified paragraph where upcoming words stay subtly dimmed and light up word-by-word with voice",
        config={
            "pacing": {
                "display_mode": "paragraph_reveal",
                "max_words_per_line": 10,
                "max_lines": 8,
                "word_reveal_mode": "ghost_preview",
                "word_reveal_ms": 120,
                "paragraph_max_words": 38,
                "strip_punctuation": False,
            },
            "typography": {
                "font_family": "DejaVu Sans", "fallback_font": "Noto Sans", "font_size": 44, "font_weight": 700,
                "text_transform": "none", "letter_spacing": 0.2, "line_height": 1.42, "max_width_pct": 74,
                "text_align": "justify", "fill_mode": "solid", "primary_color": "#FFFFFF",
            },
            "active_word": {
                "enabled": True, "mode": "color", "text_color": "#38BDF8", "spoken_color": "#F8FAFC",
                "upcoming_opacity": 0.24, "pop_scale": 103, "y_offset_px": 0,
                "marker_bg_color": "#EF4444", "marker_text_color": "#FFFFFF",
                "emphasis_color": "#FACC15", "emphasis_scale": 106,
            },
            "outline": {"enabled": False, "color": "#000000", "width": 0.0, "line_join": "round"},
            "extrusion_3d": {"enabled": False},
            "shadow": {"enabled": True, "color": "#000000", "opacity": 0.4, "offset_x": 0.0, "offset_y": 2.0, "blur": 6.0},
            "glow": {"enabled": False},
            "backdrop": {
                "mode": "frosted", "scope": "block", "color": "#09090B", "opacity": 0.76, "blur_px": 14,
                "padding_x": 36, "padding_y": 24, "border_radius": 20, "skew_x": 0.0,
                "border_color": "#FFFFFF", "border_width": 1.2,
            },
            "decorations": {"emoji_enabled": False},
            "sfx": {"enabled": False, "preset": "soft_tap", "trigger": "per_word", "volume": 0.48, "pitch_variance": 0.08},
            "layout": {"reference_width": 1920, "reference_height": 1080, "alignment": 5, "anchor": "center", "pos_x": 0.5, "pos_y": 0.52, "safe_margin_x_pct": 10, "safe_margin_y_pct": 10},
            "motion": {"enter_type": "fade", "exit_type": "fade", "easing": "ease_out_cubic", "duration_ms": 200, "fade_in_ms": 120, "fade_out_ms": 140},
        },
    ),
]


def build_ai_preset_prompt_guide(mode: str = "standard") -> dict[str, Any]:
    """
    Return a complete, mode-aware Gemini/LLM designer prompt containing:
      1. Exact mode rules (Standard 1-10w vs Full-Screen Paragraph)
      2. Auto-generated Field Reference for EVERY single section, key, type, enum, and numeric min..max range
      3. Complete all-null JSON blueprint (every key present with null values so AI designs cleanly from scratch)
    """
    clean_mode = "paragraph" if str(mode or "").strip().lower() == "paragraph" else "standard"
    std_preset = next((p for p in STARTER_PRESETS if p.get("slug") == "neon-cyberpunk-pop"), STARTER_PRESETS[0])
    para_preset = next((p for p in STARTER_PRESETS if p.get("slug") == "full-paragraph-reveal"), STARTER_PRESETS[-1])
    sample_std = {k: v for k, v in std_preset.items() if k not in {"slug", "is_builtin"}}
    sample_para = {k: v for k, v in para_preset.items() if k not in {"slug", "is_builtin"}}
    sample = sample_para if clean_mode == "paragraph" else sample_std
    null_blueprint = get_null_preset_template(clean_mode)
    field_guide = build_full_schema_field_guide(clean_mode)

    if clean_mode == "paragraph":
        mode_header = "FULL-SCREEN PARAGRAPH SUBTITLE PRESET"
        mode_rules = (
            "MODE: FULL-SCREEN PARAGRAPH (fills the frame word-by-word for editorial storytelling & DaVinci Resolve scaling).\n"
            "- MUST set `category` to \"Full Paragraph\" (or include \"Paragraph\" in category).\n"
            "- MUST set `config.pacing.display_mode` to \"paragraph_reveal\".\n"
            "- Recommended layout: `config.layout.alignment = 5`, `config.layout.pos_x = 0.5`, `config.layout.pos_y = 0.5`.\n"
            "- Recommended pacing: `config.pacing.auto_fit_frame = true` (font_size acts as upper cap and shrinks only if text overflows), "
            "`config.pacing.max_lines = 8..12`, `config.pacing.paragraph_max_words = 40..65`, `config.typography.max_width_pct = 84..94`.\n"
            "- Recommended alignment: `config.typography.text_align = \"justify\"` or `\"justify_center\"` (or left/center/right).\n"
            "- Optional keyboard SFX: set `config.sfx.enabled = true` only if the user asks for typing sound; otherwise keep `false`.\n"
        )
    else:
        mode_header = "STANDARD SUBTITLE PRESET (1–10 WORDS / CUE)"
        mode_rules = (
            "MODE: STANDARD SUBTITLES / HOOKS (1–10 words per cue positioned at bottom or custom area).\n"
            "- MUST set `config.pacing.display_mode` to \"chunk\", \"word_by_word\", or \"build_up\" (NEVER \"paragraph_reveal\").\n"
            "- Keep `config.pacing.max_words_per_line` between 1..10 (usually 2..5) and `config.pacing.max_lines` between 1..4 (usually 1..2).\n"
            "- Do NOT include the word \"Paragraph\" in `category`.\n"
            "- Typical bottom subtitle position: `config.layout.alignment = 2`, `config.layout.pos_x = 0.5`, `config.layout.pos_y = 0.82..0.86` "
            "(or `alignment = 5`, `pos_y = 0.35..0.5` for bold center Hooks/Title Cards).\n"
        )

    prompt_prefix = (
        f"You are an expert motion-graphics & typography designer creating a **{mode_header}** JSON for **Fstudio Subtitle Studio v3**.\n"
        "Fstudio renders your JSON 1:1 on both its live HTML5 Canvas preview and its transparent ProRes 4444 .mov / burned .mp4 exporter.\n\n"
        f"{mode_rules}\n"
        "STRICT OUTPUT RULES:\n"
        f'1. Return ONLY valid JSON matching `schema_version: "{PRESET_SCHEMA_VERSION}"` (a single preset object or a JSON array of presets). No extra commentary or invalid trailing commas.\n'
        "2. Use the ALL-NULL JSON BLUEPRINT below: fill EVERY visual property needed for the requested design with exact valid values from the Field Reference.\n"
        "3. For effects or optional sections you intentionally leave OFF (e.g. 3D extrusion, glow, backdrop, emoji, keyboard SFX), set `enabled: false` (or `mode: \"none\"`) and leave their unused sub-fields as `null`.\n"
        "4. All colors MUST be 6-digit hex strings (`\"#RRGGBB\"`). Stay strictly within every documented enum and min..max range.\n"
        "5. Ensure high contrast & readability over real video footage (use crisp outline, shadow, glow, or backdrop card where appropriate).\n\n"
        "============================================================\n"
        "COMPLETE FSTUDIO FIELD REFERENCE (EVERY SUPPORTED KEY)\n"
        "============================================================\n"
        f"{field_guide}\n\n"
        "============================================================\n"
        "ALL-NULL JSON BLUEPRINT (FILL VALUES BASED ON USER REQUEST)\n"
        "============================================================\n"
    )

    blueprint_json = json.dumps(null_blueprint, indent=2, ensure_ascii=False)
    master_prompt = (
        f"{prompt_prefix}{blueprint_json}\n\n"
        "============================================================\n"
        "USER DESIGN REQUEST (Describe the style you want below):\n"
        "============================================================\n"
        "Design a "
    )

    return {
        "schema_version": PRESET_SCHEMA_VERSION,
        "mode": clean_mode,
        "example_preset": sample,
        "example_standard": sample_std,
        "example_paragraph": sample_para,
        "empty_template": get_empty_preset_template(),
        "null_template": null_blueprint,
        "field_guide": field_guide,
        "ai_prompt_prefix": prompt_prefix,
        "ai_master_prompt": master_prompt,
    }
