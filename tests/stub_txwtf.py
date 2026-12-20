#!/usr/bin/env python3
"""A stub TX.WTF server for the SPA's Playwright tests.

Python stdlib only. It serves the SPA the way the backend does when the two are
deployed together (docs/FRONTEND.md, "Contract with the backend"):

  GET /app, /app/{path}      web/index.html, with the site title and logos
                             written into the branding IDs as the backend's
                             _rendered_index() does
  GET /static/{path}         a file under web/
  GET /static/config.json    web/config.json, or {} (same origin) without one

and the few API calls the SPA makes for real when a spec doesn't stub
window.txwtfApi or use page.route, with the shapes the live API answers
(captured from txwtf 0.6.0, logged out):

  GET /                      the API banner
  GET /health                {"status": "healthy"}
  GET /social/site-info      SiteInfoResponse
  GET /site/background       BackgroundSettingsResponse
  GET /site/storage/config   StorageConfigResponse
  GET /stats/public          PublicStatsResponse
  GET /site/setting, /user/  401 {"detail": "Not authenticated"}, as for a
                             visitor who isn't signed in

Anything else answers 404 {"detail": "Not Found"} and is logged (with --log,
to that file too), so a spec that starts depending on a real endpoint shows up.

    python3 tests/stub_txwtf.py --web web --port 8087
"""

import argparse
import datetime
import html
import json
import mimetypes
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

VERSION = "0.6.0"
SITE_TITLE = "tx.wtf"
LOGO = "/static/img/atxcf_logo_small.jpg"
LOGO_SMALL = "/static/img/cropped-atxcf_logo_small-32x32.jpg"


def site_info():
    return {
        "title": SITE_TITLE,
        "description": "carpe pecuniam",
        "version": VERSION,
        "logo": LOGO,
        "logo_small": LOGO_SMALL,
        "logo_file_id": None,
        "logo_small_file_id": None,
        "logo_file_url": None,
        "logo_small_file_url": None,
        "login_hero_file_id": None,
        "login_hero_file_url": None,
        "login_hero_url": None,
        "default_theme": "",
    }


# Without webgl_type, as txwtf answers once WebGL backgrounds are gone; the
# SPA ignores it from an older server.
BACKGROUND = {
    "mode": "theme",
    "attachment_id": None,
    "attachment_fit": "cover",
    "attachment_url": None,
    "video_ids": [],
    "videos_fit": "cover",
    "videos_cycle": False,
}

STORAGE_CONFIG = {
    "max_file_size": 52428800,
    "allowed_mime_types": [
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "video/mp4",
        "video/webm",
        "audio/mpeg",
        "audio/ogg",
        "application/pdf",
        "text/plain",
    ],
}


def public_stats():
    now = datetime.datetime.now(datetime.timezone.utc)
    hour = now.replace(minute=0, second=0, microsecond=0)
    today = now.date()

    def window(hours, total):
        return {
            "start": (hour - datetime.timedelta(hours=hours - 1)).isoformat(),
            "end": now.isoformat(),
            "total": total,
            "countries": [
                {"country": "US", "requests": total // 2, "share": 0.5},
                {"country": "DE", "requests": total // 4, "share": 0.25},
            ],
            "other": {"requests": total - total // 2 - total // 4, "share": 0.25},
        }

    return {
        "generated_at": now.isoformat(),
        "cache_seconds": 60,
        "sections": ["rates", "live", "countries", "daily"],
        "rates": {
            "end": now.replace(second=0, microsecond=0).isoformat(),
            "per_second_minute": 1.5,
            "per_second_hour": 1.2,
            "per_second_day": 0.9,
            "today_start": datetime.datetime.combine(
                today, datetime.time(), datetime.timezone.utc
            ).isoformat(),
            "peak_minute": {
                "t": hour.isoformat(),
                "requests": 486,
                "per_second": 8.1,
            },
        },
        "live": {"connections": 3, "users_online": 2, "online_seconds": 300},
        "countries": {
            "min_clients": 10,
            "day": window(24, 1000),
            "week": window(168, 7000),
        },
        "daily": [
            {
                "date": (today - datetime.timedelta(days=29 - i)).isoformat(),
                "requests": 100 + 10 * i,
            }
            for i in range(30)
        ],
    }


def render_index(text):
    """Write the branding into index.html by element ID, as the backend does."""
    title = html.escape(SITE_TITLE)

    def sub(pattern, repl):
        nonlocal text
        text = re.sub(pattern, repl, text, count=1, flags=re.S)

    sub(r"<title>.*?</title>", lambda m: f"<title>{title}</title>")
    sub(
        r'(<span id="navbar-site-title"[^>]*>).*?(</span>)',
        lambda m: m.group(1) + title + m.group(2),
    )
    sub(
        r'(<h1 id="login-site-title"[^>]*>).*?(</h1>)',
        lambda m: m.group(1) + title + m.group(2),
    )
    sub(
        r'(<img id="navbar-logo"[^>]*\bsrc=")[^"]*(")',
        lambda m: m.group(1) + LOGO_SMALL + m.group(2),
    )
    sub(
        r'(<img id="login-logo"[^>]*\bsrc=")[^"]*(")',
        lambda m: m.group(1) + LOGO + m.group(2),
    )
    return text


class Handler(BaseHTTPRequestHandler):
    server_version = "stub-txwtf"
    web: Path = Path("web")
    log_file = None
    log_lock = threading.Lock()

    def log_message(self, fmt, *args):  # quiet: only unknown calls are logged
        pass

    def _note(self, line):
        with self.log_lock:
            print(line, file=sys.stderr, flush=True)
            if self.log_file:
                with open(self.log_file, "a", encoding="utf-8") as f:
                    f.write(line + "\n")

    def _send(self, status, body, content_type, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, payload):
        self._send(status, json.dumps(payload).encode(), "application/json")

    def _file(self, path):
        ctype = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        self._send(
            200,
            path.read_bytes(),
            ctype,
            {"Cache-Control": "no-cache, must-revalidate"},
        )

    def _static(self, rel):
        root = self.web.resolve()
        target = (root / rel).resolve()
        if root not in target.parents or not target.is_file():
            if rel == "config.json":
                return self._json(200, {})
            return self._json(404, {"detail": "Not Found"})
        return self._file(target)

    def _app(self):
        text = render_index((self.web / "index.html").read_text(encoding="utf-8"))
        self._send(
            200,
            text.encode(),
            "text/html; charset=utf-8",
            {"Cache-Control": "no-cache, must-revalidate"},
        )

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/app" or path.startswith("/app/"):
            return self._app()
        if path.startswith("/static/"):
            return self._static(path[len("/static/") :])
        routes = {
            "/": lambda: {
                "message": f"txwtf v{VERSION} (stub)",
                "code": 1,
                "data": None,
                "version": VERSION,
            },
            "/health": lambda: {"status": "healthy"},
            "/social/site-info": site_info,
            "/site/background": lambda: BACKGROUND,
            "/site/storage/config": lambda: STORAGE_CONFIG,
            "/stats/public": public_stats,
        }
        if path in routes:
            return self._json(200, routes[path]())
        if path in ("/site/setting", "/user/", "/user"):
            return self._json(401, {"detail": "Not authenticated"})
        self._unknown()

    def _unknown(self):
        self._note(f"stub_txwtf: unhandled {self.command} {self.path}")
        self._json(404, {"detail": "Not Found"})

    do_POST = do_PUT = do_PATCH = do_DELETE = _unknown


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8087)
    parser.add_argument("--web", default=os.path.join(os.path.dirname(__file__), "..", "web"))
    parser.add_argument("--log", help="also append unhandled requests to this file")
    args = parser.parse_args(argv)

    Handler.web = Path(args.web)
    Handler.log_file = args.log
    if not (Handler.web / "index.html").is_file():
        parser.error(f"{args.web} has no index.html")
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"stub_txwtf: serving {args.web} on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
