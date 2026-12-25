"""Universal public URL metadata resolver with SSRF protection.

Works with ANY website:
- Structured API auto-fill for Wikimedia Commons, Library of Congress (LOC), and National Archives (NARA).
- Generic HTML title/meta extraction for all other websites (manual edits always supported).
- Detects direct image URLs (e.g. .jpg/.png) and warns the user to store the Source Page URL instead
  (auto-normalizing upload.wikimedia.org direct links back to commons.wikimedia.org/wiki/File:...).
"""
import html
import ipaddress
import json
import re
import socket
from typing import Any
from urllib.parse import unquote, urlparse
import requests
from .repository import infer_license_status, today_iso

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Fstudio/1.0"
)
WIKIMEDIA_USER_AGENT = "Fstudio-LicenseTracker/1.1 (https://github.com/badshafaisal/Fstudio; contact@fstudio.local)"
DIRECT_IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff", ".svg", ".bmp", ".avif")
_TAG_RE = re.compile(r"<[^>]+>")
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
_JSON_LD_RE = re.compile(r'<script\b[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)


def strip_html(raw: str) -> str:
    txt = _TAG_RE.sub(" ", str(raw or ""))
    txt = html.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def normalize_public_url(raw_url: str) -> str:
    """Auto-normalize bare website links (e.g. www.site.com/page -> https://www.site.com/page)."""
    url = str(raw_url or "").strip()
    if not url:
        return ""
    if url.startswith("//"):
        return f"https:{url}"
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", url):
        if re.match(r"^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?(?:/|\?|#|$)", url):
            return f"https://{url}"
    return url


def validate_public_http_url(raw_url: str) -> str:
    url = normalize_public_url(raw_url)
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Please enter a valid website URL (e.g. https://example.com/page).")

    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
        raise ValueError("Local/private network URLs are blocked for security.")

    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError("Private or internal IP addresses are blocked.")
    except ValueError as exc:
        if "blocked" in str(exc):
            raise
        # Hostname — resolve DNS and reject private IPs
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
            for info in infos:
                ip_str = info[4][0]
                ip_obj = ipaddress.ip_address(ip_str)
                if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
                    raise ValueError("Target hostname resolves to a private network address.")
        except socket.gaierror:
            # Offline or unresolved — allow URL parsing/normalization to continue gracefully
            pass
    return url


def is_direct_image_url(url: str) -> bool:
    parsed = urlparse(url)
    path = parsed.path.lower()
    host = (parsed.hostname or "").lower()
    if host == "upload.wikimedia.org":
        return True
    if host.endswith("wikimedia.org") and "/wiki/file:" in path:
        return False
    return any(path.endswith(ext) for ext in DIRECT_IMAGE_EXTS)


def extract_wikimedia_file_title(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = unquote(parsed.path)

    # Normal File Page URL: https://commons.wikimedia.org/wiki/File:Name.jpg
    m = re.search(r"/wiki/(?:File|Image):(.+)$", path, re.IGNORECASE)
    if m and ("wikimedia.org" in host or "wikipedia.org" in host):
        return "File:" + m.group(1).strip()

    # Query form: /w/index.php?title=File:Name.jpg
    if ("wikimedia.org" in host or "wikipedia.org" in host) and parsed.query:
        mq = re.search(r"(?:^|&)title=(?:File|Image)(?:%3A|:)([^&]+)", parsed.query, re.IGNORECASE)
        if mq:
            return "File:" + unquote(mq.group(1)).replace("+", " ").strip()

    # MediaViewer fragment: #/media/File:Name.jpg
    frag = unquote(parsed.fragment or "")
    mf = re.search(r"(?:File|Image):(.+)$", frag, re.IGNORECASE)
    if mf and ("wikimedia.org" in host or "wikipedia.org" in host):
        return "File:" + mf.group(1).strip()

    # Direct upload.wikimedia.org link (including /thumb/a/ab/Name.jpg/800px-Name.jpg)
    if host == "upload.wikimedia.org":
        parts = [p for p in path.split("/") if p]
        if "thumb" in parts:
            idx = parts.index("thumb")
            if idx + 3 < len(parts):
                return f"File:{parts[idx + 3]}"
        if parts:
            return f"File:{parts[-1]}"
    return None


def _resolve_wikimedia(file_title: str, original_url: str) -> dict[str, Any]:
    canonical_page = f"https://commons.wikimedia.org/wiki/{file_title.replace(' ', '_')}"
    result: dict[str, Any] = {
        "provider": "wikimedia",
        "source_page_url": canonical_page,
        "was_direct_image_url": is_direct_image_url(original_url),
        "original_source": "",
        "license_type": "",
        "license_status": "unverified",
        "author": "",
        "attribution_text": "",
        "image_download_url": "",
        "suggested_filename": file_title.split(":", 1)[-1].replace(" ", "_"),
        "download_date": today_iso(),
        "warning": "",
    }
    if result["was_direct_image_url"]:
        result["warning"] = "Converted direct upload.wikimedia.org image URL to its Wikimedia File Page URL."

    try:
        resp = requests.get(
            "https://commons.wikimedia.org/w/api.php",
            params={
                "action": "query",
                "titles": file_title,
                "prop": "imageinfo",
                "iiprop": "url|extmetadata",
                "format": "json",
                "uselang": "en",
            },
            headers={"User-Agent": WIKIMEDIA_USER_AGENT, "Accept": "application/json"},
            timeout=15,
        )
        resp.raise_for_status()
        pages = (resp.json().get("query") or {}).get("pages") or {}
        page = next(iter(pages.values()), {})
        info_list = page.get("imageinfo") or []
        if not info_list:
            return result
        info = info_list[0]
        ext = info.get("extmetadata") or {}

        def _val(key: str) -> str:
            return strip_html((ext.get(key) or {}).get("value", ""))

        lic_short = _val("LicenseShortName")
        usage = _val("UsageTerms")
        credit = _val("Credit")
        artist = _val("Artist")
        date_orig = _val("DateTimeOriginal")
        obj_name = _val("ObjectName")

        lic_text = lic_short or usage
        if usage and lic_short and lic_short.lower() not in usage.lower():
            lic_text = f"{usage} ({lic_short})"
        elif lic_short and "public domain" not in lic_short.lower() and "pd" in lic_short.lower():
            lic_text = f"Public Domain ({lic_short})"

        source_parts = [p for p in [credit, artist if artist and artist not in credit else "", date_orig[:30] if date_orig else ""] if p]
        orig_src = " · ".join(source_parts)[:220] or obj_name or "Wikimedia Commons"
        status = infer_license_status(lic_text)
        attr = ""
        if status == "attribution":
            attr = f"{obj_name or result['suggested_filename']} by {artist or 'Author'} via Wikimedia Commons ({lic_short or lic_text})"

        result.update({
            "original_source": orig_src,
            "license_type": lic_text,
            "license_status": status,
            "author": artist[:140],
            "attribution_text": attr[:280],
            "image_download_url": str(info.get("url") or ""),
        })
    except Exception as exc:
        result["warning"] = f"Wikimedia API offline/unreachable ({exc}). Page URL normalized — fill remaining fields manually."
    return result


def _resolve_loc(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    base_clean = f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}/"
    result: dict[str, Any] = {
        "provider": "loc",
        "source_page_url": base_clean,
        "was_direct_image_url": False,
        "original_source": "Library of Congress",
        "license_type": "",
        "license_status": "unverified",
        "author": "",
        "attribution_text": "",
        "image_download_url": "",
        "suggested_filename": "",
        "download_date": today_iso(),
        "warning": "",
    }
    try:
        resp = requests.get(f"{base_clean}?fo=json", headers={"User-Agent": USER_AGENT}, timeout=15)
        resp.raise_for_status()
        item = resp.json().get("item") or {}
        title = strip_html(item.get("title") or "")
        rights = " ".join(item.get("rights_advisory") or []) if isinstance(item.get("rights_advisory"), list) else str(item.get("rights_advisory") or "")
        call_num = ", ".join(item.get("call_number") or []) if isinstance(item.get("call_number"), list) else str(item.get("call_number") or "")
        loc_id = str(item.get("library_of_congress_control_number") or item.get("id") or "").strip()
        creators = item.get("contributor_names") or item.get("creator") or []
        author = ", ".join(creators[:2]) if isinstance(creators, list) else str(creators)
        orig_parts = ["Library of Congress", call_num or loc_id, author]
        orig_src = " · ".join(p for p in orig_parts if p)[:220]
        lic_type = "Public Domain (LOC · No known restrictions)" if "no known restrictions" in rights.lower() else strip_html(rights)[:120]
        imgs = item.get("image_url") or []
        dl_url = imgs[-1] if isinstance(imgs, list) and imgs else ""
        if dl_url.startswith("//"):
            dl_url = f"https:{dl_url}"
        slug = re.sub(r"[^A-Za-z0-9]+", "_", title)[:48].strip("_")
        result.update({
            "original_source": orig_src,
            "license_type": lic_type,
            "license_status": infer_license_status(lic_type),
            "author": strip_html(author)[:140],
            "image_download_url": dl_url,
            "suggested_filename": f"{slug}.jpg" if slug else "",
        })
    except Exception as exc:
        result["warning"] = f"Library of Congress API unreachable ({exc}). Fill fields manually."
    return result


def _parse_html_meta(body: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for m in _META_TAG_RE.finditer(body):
        attrs = {k.lower(): (v1 if v1 is not None else v2) for k, v1, v2 in _ATTR_RE.findall(m.group(0))}
        key = (attrs.get("property") or attrs.get("name") or "").lower().strip()
        val = (attrs.get("content") or "").strip()
        if key and val and key not in found:
            found[key] = html.unescape(val)
    return found


_LINK_LICENSE_RE = re.compile(r'<(?:link|a)\b[^>]*rel=["\'][^"\']*\blicense\b[^"\']*["\'][^>]*>', re.IGNORECASE)
_HREF_RE = re.compile(r'href\s*=\s*(?:"([^"]*)"|\'([^\']*)\')', re.IGNORECASE)


def _classify_license_href(href: str) -> tuple[str, str]:
    low = str(href or "").strip().lower()
    if not low:
        return "", "unverified"
    if "creativecommons.org/publicdomain/zero" in low:
        return "CC0 1.0 Public Domain", "safe_pd"
    if "creativecommons.org/publicdomain/mark" in low:
        return "Public Domain Mark 1.0", "safe_pd"
    cc_m = re.search(r"creativecommons\.org/licenses/([a-z-]+)/([\d.]+)", low)
    if cc_m:
        code = cc_m.group(1).upper()
        ver = cc_m.group(2)
        label = f"CC {code} {ver}"
        return label, infer_license_status(label)
    return "", "unverified"


def _extract_rel_license(body: str) -> tuple[str, str]:
    """Detect licenses from explicit structured <link/a rel="license" href="..."> tags — NEVER raw prose."""
    for m in _LINK_LICENSE_RE.finditer(body):
        hm = _HREF_RE.search(m.group(0))
        if not hm:
            continue
        label, status = _classify_license_href(hm.group(1) or hm.group(2) or "")
        if label:
            return label, status
    return "", "unverified"


def _extract_json_ld(body: str) -> dict[str, str]:
    """Safely inspect schema.org JSON-LD blocks for title, author, image, and explicit license URL."""
    out: dict[str, str] = {}
    for m in _JSON_LD_RE.finditer(body):
        raw_json = (m.group(1) or "").strip()
        if not raw_json or len(raw_json) > 120_000:
            continue
        try:
            parsed = json.loads(raw_json)
        except Exception:
            continue
        nodes = parsed if isinstance(parsed, list) else [parsed]
        expanded: list[dict[str, Any]] = []
        for n in nodes:
            if isinstance(n, dict):
                if isinstance(n.get("@graph"), list):
                    expanded.extend(x for x in n["@graph"] if isinstance(x, dict))
                else:
                    expanded.append(n)
        for node in expanded:
            if not out.get("title"):
                t = node.get("headline") or node.get("name")
                if isinstance(t, str) and t.strip():
                    out["title"] = strip_html(t)[:180]
            if not out.get("author"):
                auth = node.get("author") or node.get("creator")
                if isinstance(auth, list) and auth:
                    auth = auth[0]
                if isinstance(auth, dict):
                    name = auth.get("name")
                    if isinstance(name, str) and name.strip():
                        out["author"] = strip_html(name)[:140]
                elif isinstance(auth, str) and auth.strip():
                    out["author"] = strip_html(auth)[:140]
            if not out.get("image"):
                img = node.get("image")
                if isinstance(img, list) and img:
                    img = img[0]
                if isinstance(img, dict):
                    img = img.get("url") or img.get("contentUrl")
                if isinstance(img, str) and img.strip():
                    out["image"] = img.strip()
            if not out.get("license_url"):
                lic = node.get("license")
                if isinstance(lic, str) and lic.startswith(("http://", "https://")):
                    out["license_url"] = lic.strip()
    return out


def _resolve_nara(url: str) -> dict[str, Any]:
    m = re.search(r"/id/(\d+)", url)
    naid = m.group(1) if m else ""
    result: dict[str, Any] = {
        "provider": "nara",
        "source_page_url": url,
        "was_direct_image_url": False,
        "original_source": f"National Archives (NAID: {naid})" if naid else "U.S. National Archives (NARA)",
        "license_type": "",
        "license_status": "unverified",
        "author": "",
        "attribution_text": "",
        "image_download_url": "",
        "suggested_filename": f"nara_{naid}.jpg" if naid else "",
        "download_date": today_iso(),
        "warning": "Verify NARA 'Use Restrictions' on the page before marking Public Domain (some NARA records have donor restrictions).",
    }
    if not naid:
        return result
    try:
        resp = requests.get(
            f"https://catalog.archives.gov/api/v2/records/search",
            params={"naIds": naid},
            headers={"User-Agent": WIKIMEDIA_USER_AGENT, "Accept": "application/json"},
            timeout=12,
        )
        if resp.ok:
            hits = (((resp.json().get("body") or {}).get("hits") or {}).get("hits") or [])
            if hits:
                rec = (hits[0].get("_source") or {}).get("record") or {}
                title = strip_html(rec.get("title") or "")
                use_r = str(((rec.get("useRestriction") or {}).get("status") or "")).strip()
                creators = rec.get("creators") or rec.get("creatingOrganizationArray") or []
                creator_name = ""
                if isinstance(creators, list) and creators:
                    first = creators[0]
                    creator_name = strip_html(first.get("heading") or first.get("termName") or str(first)) if isinstance(first, dict) else strip_html(str(first))
                if creator_name:
                    result["author"] = creator_name[:140]
                if title:
                    result["original_source"] = f"National Archives (NAID: {naid}) · {title}"[:220]
                if "unrestricted" in use_r.lower():
                    result["license_type"] = "Public Domain (NARA · PD-USGov · Unrestricted)" if creator_name else "Public Domain (NARA · Unrestricted)"
                    result["license_status"] = "safe_pd"
                    result["warning"] = ""
                elif "restricted" in use_r.lower():
                    result["license_type"] = f"Restricted ({use_r}) — Avoid / Verify"
                    result["license_status"] = "risky"
                    result["warning"] = f"NARA reports use restriction: {use_r}!"
    except Exception:
        pass
    return result


def _resolve_generic(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    domain = (parsed.hostname or "").replace("www.", "")
    direct_img = is_direct_image_url(url)
    result: dict[str, Any] = {
        "provider": "generic",
        "source_page_url": url,
        "was_direct_image_url": direct_img,
        "original_source": domain,
        "license_type": "",
        "license_status": "unverified",
        "author": "",
        "attribution_text": "",
        "image_download_url": url if direct_img else "",
        "suggested_filename": unquote(parsed.path.split("/")[-1]) if direct_img else "",
        "download_date": today_iso(),
        "warning": (
            "This looks like a direct image link (.jpg/.png). Replace Source Page URL with the website's main page URL where the license is displayed."
            if direct_img
            else ""
        ),
    }
    if direct_img:
        return result

    try:
        ua = WIKIMEDIA_USER_AGENT if ("wikipedia.org" in domain or "wikimedia.org" in domain) else USER_AGENT
        resp = requests.get(
            url,
            headers={
                "User-Agent": ua,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
            },
            timeout=12,
            stream=True,
        )
        resp.raise_for_status()
        ct = (resp.headers.get("content-type") or "").lower()
        if "html" not in ct:
            return result
        chunks = []
        total = 0
        for chunk in resp.iter_content(chunk_size=16384):
            chunks.append(chunk)
            total += len(chunk)
            if total >= 250_000:
                break
        body = b"".join(chunks).decode("utf-8", errors="ignore")
        meta = _parse_html_meta(body)
        ld = _extract_json_ld(body)
        title_m = re.search(r"<title[^>]*>(.*?)</title>", body, re.IGNORECASE | re.DOTALL)
        title = meta.get("og:title") or ld.get("title") or (strip_html(title_m.group(1)) if title_m else "")
        site_name = meta.get("og:site_name") or domain
        og_img = meta.get("og:image") or meta.get("twitter:image") or ld.get("image") or ""
        if og_img.startswith("//"):
            og_img = f"{parsed.scheme}:{og_img}"
        elif og_img.startswith("/"):
            og_img = f"{parsed.scheme}://{parsed.netloc}{og_img}"
        author = meta.get("author") or meta.get("article:author") or ld.get("author") or ""

        if title:
            result["original_source"] = f"{site_name} · {title}"[:220]
        if author and not author.startswith(("http://", "https://")):
            result["author"] = strip_html(author)[:140]
        if og_img:
            result["image_download_url"] = og_img
            img_name = unquote(urlparse(og_img).path.split("/")[-1] or "")
            if img_name and "." in img_name and len(img_name) <= 100:
                result["suggested_filename"] = img_name

        # Safe license detection ONLY via explicit rel="license", JSON-LD license URL, or known stock domains.
        # NEVER guess CC0 / Public Domain from arbitrary page body text!
        rel_lic, rel_status = _extract_rel_license(body)
        if not rel_lic and ld.get("license_url"):
            rel_lic, rel_status = _classify_license_href(ld["license_url"])
        if rel_lic:
            result["license_type"] = rel_lic
            result["license_status"] = rel_status
        elif domain in {"pixabay.com", "unsplash.com", "pexels.com"} or domain.endswith((".pixabay.com", ".unsplash.com", ".pexels.com")):
            brand = domain.split(".")[-2].title()
            result["license_type"] = f"{brand} Free License (Verify on Page)"
            result["license_status"] = "licensed"
        else:
            result["license_type"] = ""
            result["license_status"] = "unverified"
    except Exception:
        result["warning"] = "Page URL accepted — website blocked auto-read (fill Source/License manually if needed)."
    return result


def resolve_url_metadata(raw_url: str) -> dict[str, Any]:
    url = validate_public_http_url(raw_url)
    wm_title = extract_wikimedia_file_title(url)
    if wm_title:
        return _resolve_wikimedia(wm_title, url)
    host = (urlparse(url).hostname or "").lower()
    if host.endswith("loc.gov") and ("/item/" in url or "/pictures/item/" in url):
        return _resolve_loc(url)
    if host.endswith("archives.gov") and "/id/" in url:
        return _resolve_nara(url)
    if host.endswith("archives.gov") and is_direct_image_url(url):
        res = _resolve_generic(url)
        res["warning"] = (
            "This is a NARA direct image URL (not the record page). Click 'Use tab' on the catalog.archives.gov/id/... page, then click 'Auto-Fill'."
        )
        return res
    return _resolve_generic(url)
