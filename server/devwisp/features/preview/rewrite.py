from __future__ import annotations

import json
import re
from html import escape, unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .service import PreviewSession


def resource_url(value: str, session: PreviewSession) -> str:
    if value.startswith(session.base_path + "/"):
        return value
    if not value or value.startswith(("#", "data:", "blob:", "javascript:", "mailto:", "tel:")):
        return value
    parsed = urlsplit(urljoin(session.address, value))
    origin = f"{'https' if parsed.scheme in {'https', 'wss'} else 'http'}://{parsed.netloc}"
    if origin in {session.origin, session.upstream_origin}:
        return session.resource_path(parsed.path, parsed.query) + ("#" + parsed.fragment if parsed.fragment else "")
    return value


def rewrite_javascript(source: str, session: PreviewSession) -> str:
    if urlsplit(session.address).path.endswith('/@vite/client'):
        # Vite computes dynamic HMR import/CSS URLs from its configured base.
        # Scope that client constant while retaining its internal module IDs.
        source = re.sub(r"(\bconst\s+base(?:\$\d+)?\s*=\s*)(['\"])(.*?)\2(?:\s*\|\|\s*['\"]/['\"])?",
                        lambda match: match[1] + json.dumps(resource_url(match[3] or '/', session)), source)
    # Rewrite module specifiers and asset URLs, not arbitrary router/data strings.
    pattern = r"(?P<before>\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bnew\s+URL\s*\(\s*)(?P<quote>['\"])(?P<url>[^'\"\n]+)(?P=quote)"
    return re.sub(pattern, lambda match: match['before'] + match['quote'] + (resource_url(match['url'], session) if match['url'].startswith(('.', '/', 'http:', 'https:')) or match['before'].lstrip().startswith('new') else match['url']) + match['quote'], source)


def rewrite_css(source: str, session: PreviewSession) -> str:
    source = re.sub(r"url\(\s*(['\"]?)([^)'\"\s]+)\1\s*\)", lambda match: 'url(' + match[1] + resource_url(match[2], session) + match[1] + ')', source)
    return re.sub(r"(@import\s+)(['\"])([^'\"]+)\2", lambda match: match[1] + match[2] + resource_url(match[3], session) + match[2], source)


def bridge_script(session: PreviewSession) -> str:
    config = json.dumps({"sessionId": session.id, "token": session.bridge_token, "basePath": session.base_path,
                         "upstream": session.origin, "pinned": session.upstream_origin, "current": session.address}, separators=(",", ":")).replace("<", "\\u003c")
    return Path(__file__).with_name("bridge.js").read_text(encoding="utf-8").replace("__DEVWISP_PREVIEW_CONFIG__", config)


class _PageRewriter(HTMLParser):
    def __init__(self, session: PreviewSession):
        super().__init__(convert_charrefs=False)
        self.session = session
        self.output: list[str] = []
        self.script = False
        self.style = False

    def handle_starttag(self, tag, attrs):
        raw = self.get_starttag_text()
        def replace(match):
            return match[1] + match[2] + escape(resource_url(unescape(match[3]), self.session), quote=True) + match[2]
        raw = re.sub(r"(\b(?:src|href|action|poster|data)\s*=\s*)(['\"])(.*?)\2", replace, raw, flags=re.I)
        raw = re.sub(r"(\b(?:src|href|action|poster|data)\s*=\s*)([^\s'\"=<>`]+)",
                     lambda match: match[1] + '"' + escape(resource_url(unescape(match[2]), self.session), quote=True) + '"', raw, flags=re.I)
        def srcset(match):
            value = unescape(match[3])
            if 'data:' not in value:
                value = ', '.join(' '.join([resource_url(parts[0], self.session), *parts[1:]])
                                  for item in value.split(',') if (parts := item.split()))
            return match[1] + match[2] + escape(value, quote=True) + match[2]
        raw = re.sub(r"(\bsrcset\s*=\s*)(['\"])(.*?)\2", srcset, raw, flags=re.I)
        raw = re.sub(r"(\bstyle\s*=\s*)(['\"])(.*?)\2", lambda match: match[1] + match[2] + escape(rewrite_css(unescape(match[3]), self.session), quote=True) + match[2], raw, flags=re.I)
        self.output.append(raw)
        if tag == "script":
            self.script = dict(attrs).get("type", "") in {"", "module", "text/javascript", "application/javascript"}
        self.style = tag == "style"

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.script = self.style = False

    def handle_endtag(self, tag):
        self.output.append(f"</{tag}>")
        if tag == "script": self.script = False
        if tag == "style": self.style = False

    def handle_data(self, data):
        self.output.append(rewrite_javascript(data, self.session) if self.script else rewrite_css(data, self.session) if self.style else data)

    def handle_entityref(self, name): self.output.append(f"&{name};")
    def handle_charref(self, name): self.output.append(f"&#{name};")
    def handle_comment(self, data): self.output.append(f"<!--{data}-->")
    def handle_decl(self, decl): self.output.append(f"<!{decl}>")
    def handle_pi(self, data): self.output.append(f"<?{data}>")


def rewrite_html(source: str, session: PreviewSession) -> str:
    parser = _PageRewriter(session)
    parser.feed(source)
    parser.close()
    output = ''.join(parser.output)
    script = '<script>' + bridge_script(session) + '</script>'
    head = re.search(r'<head\b[^>]*>', output, re.I)
    if head:
        return output[:head.end()] + script + output[head.end():]
    # A bridge must run before the first application script, even in fragment pages.
    first = re.match(r'\s*<!doctype[^>]*>', output, re.I)
    position = first.end() if first else 0
    return output[:position] + script + output[position:]
