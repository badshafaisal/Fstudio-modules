"""Zero-dependency metadata enrichment for YouTube, Wikipedia, and generic web pages."""
import html
import re
from typing import Any
from urllib.parse import quote, unquote, urlparse
import requests

USER_AGENT = "FstudioResearchHub/1.0 (Local Video Studio Research Organizer)"
_META_TAG_RE = re.compile(r"<meta\s+[^>]+>", re.IGNORECASE)
_ATTR_RE = re.compile(r'([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)


def _clean_text(raw: str, max_len: int = 280) -> str:
    txt = html.unescape(re.sub(r"<[^>]+>", " ", str(raw or "")))
    return re.sub(r"\s+", " ", txt).strip()[:max_len]


def _extract_meta(body: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for m in _META_TAG_RE.finditer(body):
        attrs = {k.lower(): (v1 or v2 or "") for k, v1, v2 in _ATTR_RE.findall(m.group(0))}
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        val = attrs.get("content") or ""
        if key and val and key not in out:
            out[key] = html.unescape(val).strip()
    return out


def _enrich_youtube(url: str) -> dict[str, str]:
    try:
        resp = requests.get(
            "https://www.youtube.com/oembed",
            params={"url": url, "format": "json"},
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=8,
        )
        if not resp.ok:
            return {}
        data = resp.json()
        return {
            "title": _clean_text(data.get("title") or "", 260),
            "author": _clean_text(data.get("author_name") or "", 140),
            "thumbnail_url": str(data.get("thumbnail_url") or "").strip(),
        }
    except Exception:
        return {}


def _enrich_wikipedia(url: str) -> dict[str, str]:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host.endswith("wikipedia.org") or "/wiki/" not in parsed.path:
        return {}
    slug = unquote(parsed.path.split("/wiki/", 1)[1]).split("#")[0].strip()
    if not slug:
        return {}
    try:
        resp = requests.get(
            f"https://{host}/api/rest_v1/page/summary/{quote(slug, safe='')}",
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=8,
        )
        if not resp.ok:
            return {}
        data = resp.json()
        thumb = ""
        if isinstance(data.get("thumbnail"), dict):
            thumb = str(data["thumbnail"].get("source") or "")
        return {
            "title": _clean_text(data.get("title") or slug.replace("_", " "), 260),
            "author": "Wikipedia",
            "summary": _clean_text(data.get("extract") or "", 600),
            "thumbnail_url": thumb,
        }
    except Exception:
        return {"title": slug.replace("_", " ")}


def _enrich_generic_html(url: str) -> dict[str, str]:
    parsed = urlparse(url)
    try:
        resp = requests.get(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; FstudioResearchHub/1.0)",
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            },
            timeout=8,
            stream=True,
        )
        if not resp.ok:
            return {}
        ct = (resp.headers.get("content-type") or "").lower()
        if "html" not in ct:
            return {}
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=16384):
            chunks.append(chunk)
            total += len(chunk)
            if total >= 160_000:
                break
        body = b"".join(chunks).decode("utf-8", errors="ignore")
        meta = _extract_meta(body)
        tm = _TITLE_RE.search(body)
        title = meta.get("og:title") or meta.get("twitter:title") or (tm.group(1) if tm else "")
        desc = meta.get("og:description") or meta.get("description") or ""
        img = meta.get("og:image") or meta.get("twitter:image") or ""
        if img.startswith("//"):
            img = f"{parsed.scheme}:{img}"
        elif img.startswith("/"):
            img = f"{parsed.scheme}://{parsed.netloc}{img}"
        author = meta.get("author") or meta.get("og:site_name") or ""
        return {
            "title": _clean_text(title, 260),
            "author": _clean_text(author, 140),
            "summary": _clean_text(desc, 600),
            "thumbnail_url": img if img.startswith(("http://", "https://")) else "",
        }
    except Exception:
        return {}


def enrich_url_metadata(classified: dict[str, Any]) -> dict[str, str]:
    """Fetch clean title, author, summary, and thumbnail without failing the save flow."""
    url = classified["url"]
    cat = classified["source_category"]
    if cat == "youtube":
        return _enrich_youtube(url)
    if cat == "wikipedia":
        res = _enrich_wikipedia(url)
        if res:
            return res
    if classified.get("media_subtype") == "pdf":
        name = unquote(urlparse(url).path.split("/")[-1] or "Document.pdf")
        return {"title": name}
    return _enrich_generic_html(url)
