"""URL validation (SSRF-safe), canonical deduplication key, and auto-categorization."""
import ipaddress
import re
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_VIMEO_RE = re.compile(r"^/(?:video/|channels/[^/]+/|groups/[^/]+/videos/)?(\d+)(?:/|$)")
_LOOM_RE = re.compile(r"^/(?:share|embed)/([a-f0-9]{16,40})", re.IGNORECASE)
_ARCHIVE_ORG_RE = re.compile(r"^/(?:details|embed)/([^/?#]+)", re.IGNORECASE)

_TRACKING_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "fbclid", "gclid", "si", "pp", "feature", "ref", "ref_src", "ref_url",
}

_ARCHIVE_DOMAINS = (
    "archives.gov",
    "loc.gov",
    "archive.org",
    "britannica.com",
    "si.edu",
    "smithsonianmag.com",
    "europeana.eu",
    "dp.la",
    "hathitrust.org",
    "gutenberg.org",
)

_SOCIAL_DOMAINS = (
    "vimeo.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "x.com",
    "twitter.com",
    "reddit.com",
    "threads.net",
    "pinterest.com",
    "loom.com",
    "dailymotion.com",
    "twitch.tv",
)

_AI_DOMAINS = (
    "gemini.google.com",
    "chatgpt.com",
    "chat.openai.com",
    "claude.ai",
    "perplexity.ai",
    "aistudio.google.com",
    "notebooklm.google.com",
    "grok.com",
    "copilot.microsoft.com",
)


def _host_matches(host: str, suffixes: tuple[str, ...]) -> bool:
    return any(host == s or host.endswith(f".{s}") for s in suffixes)


def validate_public_http_url(raw_url: str) -> str:
    url = str(raw_url or "").strip()
    if not url:
        raise ValueError("URL cannot be empty.")
    if url.startswith("//"):
        url = f"https:{url}"
    elif not url.startswith(("http://", "https://")) and re.match(r"^[a-z0-9.-]+\.[a-z]{2,}(/|$)", url, re.I):
        url = f"https://{url}"

    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Only valid http:// or https:// URLs are supported.")

    host = parsed.hostname.lower().strip(".")
    if host in {"localhost", "0.0.0.0", "127.0.0.1", "::1"} or host.endswith((".local", ".internal")):
        raise ValueError("Localhost and private network URLs are blocked for security.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise ValueError("Private or reserved IP URLs are blocked for security.")
    except ValueError as exc:
        if "blocked for security" in str(exc):
            raise
    return url


def parse_time_param(raw: str | None) -> int:
    """Parse YouTube ?t=123, ?t=2m15s, ?t=1h2m3s, or ?start=45 into seconds."""
    s = str(raw or "").strip().lower()
    if not s:
        return 0
    if s.isdigit():
        return int(s)
    m = re.match(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$", s)
    if not m or not any(m.groups()):
        return 0
    return int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)


def parse_youtube_url(url: str) -> dict[str, Any] | None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    if host not in {"youtube.com", "youtu.be", "youtube-nocookie.com"}:
        return None

    qs = parse_qs(parsed.query)
    vid = ""
    is_short = False

    if host == "youtu.be":
        vid = parsed.path.strip("/").split("/")[0]
    else:
        parts = [p for p in parsed.path.split("/") if p]
        if parts and parts[0] == "shorts" and len(parts) >= 2:
            vid = parts[1]
            is_short = True
        elif parts and parts[0] in {"embed", "live", "v"} and len(parts) >= 2:
            vid = parts[1]
        elif "v" in qs and qs["v"]:
            vid = qs["v"][0]

    if not _YT_ID_RE.match(vid):
        return None

    start_sec = parse_time_param((qs.get("t") or qs.get("start") or [""])[0])
    embed_url = f"https://www.youtube-nocookie.com/embed/{vid}"
    if start_sec > 0:
        embed_url = f"{embed_url}?start={start_sec}"

    canonical_url = (
        f"https://www.youtube.com/shorts/{vid}"
        if is_short
        else f"https://www.youtube.com/watch?v={vid}" + (f"&t={start_sec}s" if start_sec > 0 else "")
    )
    return {
        "video_id": vid,
        "is_short": is_short,
        "start_sec": start_sec,
        "embed_url": embed_url,
        "embed_aspect": "9:16" if is_short else "16:9",
        "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        "canonical_url": canonical_url,
    }


def _strip_tracking_query(url: str) -> str:
    parsed = urlparse(url)
    if not parsed.query:
        return url.rstrip("/") if parsed.path == "/" else url
    qs = parse_qs(parsed.query, keep_blank_values=False)
    clean_pairs = [(k, v[0]) for k, v in sorted(qs.items()) if k.lower() not in _TRACKING_PARAMS and v]
    clean_q = urlencode(clean_pairs)
    rebuilt = urlunparse((parsed.scheme, parsed.netloc, parsed.path.rstrip("/") or "", "", clean_q, ""))
    return rebuilt


def classify_url(raw_url: str, override_category: str | None = None, override_start_sec: int | None = None) -> dict[str, Any]:
    """Validate, normalize, auto-categorize, and build embed info for any public URL."""
    url = validate_public_http_url(raw_url)
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.")

    # 1. YouTube (Videos & Shorts)
    yt = parse_youtube_url(url)
    if yt:
        start_sec = override_start_sec if override_start_sec is not None else yt["start_sec"]
        embed_url = f"https://www.youtube-nocookie.com/embed/{yt['video_id']}"
        if start_sec > 0:
            embed_url = f"{embed_url}?start={start_sec}"
        return {
            "url": url,
            "canonical_key": f"yt:{yt['video_id']}",
            "domain": "youtube.com",
            "source_category": override_category or "youtube",
            "media_subtype": "short" if yt["is_short"] else "video",
            "embed_url": embed_url,
            "embed_aspect": yt["embed_aspect"],
            "start_sec": start_sec,
            "thumbnail_url": yt["thumbnail_url"],
        }

    clean_key = _strip_tracking_query(url).lower()

    # 2. Wikipedia & Wikimedia
    if host.endswith("wikipedia.org") or host.endswith("wikimedia.org") or host == "wikidata.org":
        return {
            "url": url,
            "canonical_key": clean_key,
            "domain": host,
            "source_category": override_category or "wikipedia",
            "media_subtype": "article",
            "embed_url": "",
            "embed_aspect": "16:9",
            "start_sec": override_start_sec or 0,
            "thumbnail_url": "",
        }

    # 3. Archives & History (NARA, LOC, Internet Archive, Britannica)
    if _host_matches(host, _ARCHIVE_DOMAINS):
        embed_url = ""
        subtype = "archive"
        if host == "archive.org" or host.endswith(".archive.org"):
            am = _ARCHIVE_ORG_RE.match(parsed.path)
            if am:
                embed_url = f"https://archive.org/embed/{am.group(1)}"
                subtype = "video"
        return {
            "url": url,
            "canonical_key": clean_key,
            "domain": host,
            "source_category": override_category or "archives",
            "media_subtype": subtype,
            "embed_url": embed_url,
            "embed_aspect": "16:9",
            "start_sec": override_start_sec or 0,
            "thumbnail_url": "",
        }

    # 4. Social & Video Clips (Vimeo, TikTok, Reels, X, Reddit, Loom)
    if _host_matches(host, _SOCIAL_DOMAINS):
        embed_url = ""
        subtype = "clip"
        aspect = "16:9"
        if host == "vimeo.com" or host.endswith(".vimeo.com"):
            vm = _VIMEO_RE.match(parsed.path)
            if vm:
                embed_url = f"https://player.vimeo.com/video/{vm.group(1)}"
                subtype = "video"
        elif host == "loom.com" or host.endswith(".loom.com"):
            lm = _LOOM_RE.match(parsed.path)
            if lm:
                embed_url = f"https://www.loom.com/embed/{lm.group(1)}"
                subtype = "video"
        elif "tiktok.com" in host or "/reel" in parsed.path.lower():
            subtype = "short"
            aspect = "9:16"
        return {
            "url": url,
            "canonical_key": clean_key,
            "domain": host,
            "source_category": override_category or "social",
            "media_subtype": subtype,
            "embed_url": embed_url,
            "embed_aspect": aspect,
            "start_sec": override_start_sec or 0,
            "thumbnail_url": "",
        }

    # 5. AI Chats (Gemini, ChatGPT, Claude, Perplexity)
    if _host_matches(host, _AI_DOMAINS):
        return {
            "url": url,
            "canonical_key": clean_key,
            "domain": host,
            "source_category": override_category or "ai_chat",
            "media_subtype": "chat",
            "embed_url": "",
            "embed_aspect": "16:9",
            "start_sec": 0,
            "thumbnail_url": "",
        }

    # 6. Generic Websites & PDFs
    is_pdf = parsed.path.lower().endswith(".pdf")
    return {
        "url": url,
        "canonical_key": clean_key,
        "domain": host,
        "source_category": override_category or "website",
        "media_subtype": "pdf" if is_pdf else "link",
        "embed_url": url if is_pdf else "",
        "embed_aspect": "16:9",
        "start_sec": override_start_sec or 0,
        "thumbnail_url": "",
    }
