from typing import Any

KOKORO_RELEASE_BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
PIPER_LESSAC_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium"

LITE_ENGINES: list[dict[str, Any]] = [
    {
        "id": "kokoro_v1",
        "backend": "kokoro",
        "model_id": "voice/kokoro-v1",
        "folder_name": "kokoro-v1",
        "label": "Kokoro v1.0 (Best)",
        "short_label": "Kokoro v1.0",
        "model_file": "kokoro-v1.0.onnx",
        "voices_file": "voices-v1.0.bin",
        "required_files": ["kokoro-v1.0.onnx", "voices-v1.0.bin"],
        "estimated_mb": 338,
        "ram_hint": "~1.2 GB RAM",
        "min_recommended_ram_mb": 1800,
        "default_voice": "af_heart",
        "description": "Natural 82M ONNX studio voices (fp32). Best quality for CPU narration.",
        "files": [
            {"url": f"{KOKORO_RELEASE_BASE}/kokoro-v1.0.onnx", "filename": "kokoro-v1.0.onnx"},
            {"url": f"{KOKORO_RELEASE_BASE}/voices-v1.0.bin", "filename": "voices-v1.0.bin"},
        ],
    },
    {
        "id": "kokoro_v1_int8",
        "backend": "kokoro",
        "model_id": "voice/kokoro-v1-int8",
        "folder_name": "kokoro-v1-int8",
        "label": "Kokoro v1.0 int8 (Light)",
        "short_label": "Kokoro int8",
        "model_file": "kokoro-v1.0.int8.onnx",
        "voices_file": "voices-v1.0.bin",
        "required_files": ["kokoro-v1.0.int8.onnx", "voices-v1.0.bin"],
        "estimated_mb": 116,
        "ram_hint": "~0.6 GB RAM",
        "min_recommended_ram_mb": 1000,
        "default_voice": "af_heart",
        "description": "Quantized int8 Kokoro model — smaller download & lower RAM usage.",
        "files": [
            {"url": f"{KOKORO_RELEASE_BASE}/kokoro-v1.0.int8.onnx", "filename": "kokoro-v1.0.int8.onnx"},
            {"url": f"{KOKORO_RELEASE_BASE}/voices-v1.0.bin", "filename": "voices-v1.0.bin"},
        ],
    },
    {
        "id": "piper_en_lessac",
        "backend": "piper",
        "model_id": "voice/piper-en-lessac",
        "folder_name": "piper-en-lessac",
        "label": "Piper Lessac (Ultra-Light)",
        "short_label": "Piper",
        "model_file": "en_US-lessac-medium.onnx",
        "config_file": "en_US-lessac-medium.onnx.json",
        "required_files": ["en_US-lessac-medium.onnx", "en_US-lessac-medium.onnx.json"],
        "estimated_mb": 63,
        "ram_hint": "~0.3 GB RAM",
        "min_recommended_ram_mb": 600,
        "default_voice": "en_US-lessac-medium",
        "description": "Ultra-fast, ultra-light offline English voice for older laptops & low RAM.",
        "files": [
            {"url": f"{PIPER_LESSAC_BASE}/en_US-lessac-medium.onnx", "filename": "en_US-lessac-medium.onnx"},
            {"url": f"{PIPER_LESSAC_BASE}/en_US-lessac-medium.onnx.json", "filename": "en_US-lessac-medium.onnx.json"},
        ],
    },
]

LITE_ENGINES_BY_ID: dict[str, dict[str, Any]] = {e["id"]: e for e in LITE_ENGINES}

KOKORO_VOICES: list[dict[str, str]] = [
    # American English — Female
    {"id": "af_heart", "label": "Heart · Warm (Recommended)", "group": "US Female", "lang": "en-us"},
    {"id": "af_bella", "label": "Bella · Expressive", "group": "US Female", "lang": "en-us"},
    {"id": "af_sarah", "label": "Sarah · Clear", "group": "US Female", "lang": "en-us"},
    {"id": "af_nicole", "label": "Nicole · Soft", "group": "US Female", "lang": "en-us"},
    {"id": "af_nova", "label": "Nova · Bright", "group": "US Female", "lang": "en-us"},
    {"id": "af_sky", "label": "Sky · Crisp", "group": "US Female", "lang": "en-us"},
    {"id": "af_aoede", "label": "Aoede · Smooth", "group": "US Female", "lang": "en-us"},
    {"id": "af_kore", "label": "Kore · Balanced", "group": "US Female", "lang": "en-us"},
    {"id": "af_river", "label": "River · Calm", "group": "US Female", "lang": "en-us"},
    {"id": "af_alloy", "label": "Alloy · Neutral", "group": "US Female", "lang": "en-us"},
    {"id": "af_jessica", "label": "Jessica · Conversational", "group": "US Female", "lang": "en-us"},
    # American English — Male
    {"id": "am_michael", "label": "Michael · Narration", "group": "US Male", "lang": "en-us"},
    {"id": "am_fenrir", "label": "Fenrir · Deep", "group": "US Male", "lang": "en-us"},
    {"id": "am_puck", "label": "Puck · Energetic", "group": "US Male", "lang": "en-us"},
    {"id": "am_adam", "label": "Adam · Classic", "group": "US Male", "lang": "en-us"},
    {"id": "am_echo", "label": "Echo · Steady", "group": "US Male", "lang": "en-us"},
    {"id": "am_eric", "label": "Eric · Friendly", "group": "US Male", "lang": "en-us"},
    {"id": "am_liam", "label": "Liam · Modern", "group": "US Male", "lang": "en-us"},
    {"id": "am_onyx", "label": "Onyx · Rich", "group": "US Male", "lang": "en-us"},
    # British English — Female
    {"id": "bf_emma", "label": "Emma · Studio UK", "group": "UK Female", "lang": "en-gb"},
    {"id": "bf_isabella", "label": "Isabella · Warm UK", "group": "UK Female", "lang": "en-gb"},
    {"id": "bf_alice", "label": "Alice · Clear UK", "group": "UK Female", "lang": "en-gb"},
    {"id": "bf_lily", "label": "Lily · Soft UK", "group": "UK Female", "lang": "en-gb"},
    # British English — Male
    {"id": "bm_george", "label": "George · Documentary UK", "group": "UK Male", "lang": "en-gb"},
    {"id": "bm_fable", "label": "Fable · Storyteller UK", "group": "UK Male", "lang": "en-gb"},
    {"id": "bm_lewis", "label": "Lewis · Refined UK", "group": "UK Male", "lang": "en-gb"},
    {"id": "bm_daniel", "label": "Daniel · Broadcast UK", "group": "UK Male", "lang": "en-gb"},
]

PIPER_VOICES: list[dict[str, str]] = [
    {"id": "en_US-lessac-medium", "label": "Lessac · Neutral US", "group": "US Neutral", "lang": "en-us"},
]


def get_voices_for_backend(backend: str) -> list[dict[str, str]]:
    return PIPER_VOICES if backend == "piper" else KOKORO_VOICES


def resolve_voice_lang(backend: str, voice_id: str) -> str:
    for v in get_voices_for_backend(backend):
        if v["id"] == voice_id:
            return v["lang"]
    if voice_id.startswith(("bf_", "bm_")):
        return "en-gb"
    return "en-us"
