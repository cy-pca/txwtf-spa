#!/usr/bin/env bash
# recipes/txwtf-full/test.sh -- check that the two parts work together.
#
# Runs after build.sh with CVC_INSTALL_DIR = this package's staging tree and
# CVC_DEPS_PREFIX = the prefix holding its runtime dependencies (txwtf-cp312
# with python312 and its closure, and txwtf-spa); cvcpkg install-deps fills it
# before pack. Starts the backend in process with TXWTF_WEB_DIR at txwtf-spa's
# web directory and checks:
#   - /app serves txwtf-spa's index.html with the site's branding written in;
#   - /static/js/api.js comes from txwtf-spa;
#   - /static/js/embed.js comes from the backend's own assets;
#   - /static/config.json is {} (same origin).
# Non-zero exit means the bundle must not ship.
set -euo pipefail

: "${CVC_INSTALL_DIR:?}" "${CVC_DEPS_PREFIX:?}"
[ -s "${CVC_INSTALL_DIR}/share/txwtf-full/BUNDLE" ] || { echo "FAIL: no BUNDLE"; exit 1; }
PY="${CVC_DEPS_PREFIX}/bin/python3.12"
WEB="${CVC_DEPS_PREFIX}/share/txwtf-spa/web"
[ -x "${PY}" ] || { echo "FAIL: txwtf-cp312's python3.12 not in ${CVC_DEPS_PREFIX}"; exit 1; }
[ -f "${WEB}/index.html" ] || { echo "FAIL: txwtf-spa's web app not in ${CVC_DEPS_PREFIX}"; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
cd "${WORK}"
export PYTHONNOUSERSITE=1
export TXWTF_WEB_DIR="${WEB}"
export TXWTF_DISABLE_BG_JOBS=1
export TXWTF_STORAGE_PATH="${WORK}/uploads"

echo "-- txwtf-full smoke test --"
env -u PYTHONPATH "${PY}" -I - "${WORK}/txwtf.db" "${WEB}" <<'PY'
import re
import sys
from pathlib import Path

from starlette.testclient import TestClient

import txwtf.api
from txwtf.api.web import ASSETS_DIR

db, web = sys.argv[1], Path(sys.argv[2])
app = txwtf.api.create_app(db_url=f"sqlite+aiosqlite:///{db}", jwt_secret="txwtf-full-test")
assert Path(app.state.web_dir) == web, (app.state.web_dir, web)

with TestClient(app) as client:
    r = client.get("/app/post/1", headers={"User-Agent": "Mozilla/5.0"})
    assert r.status_code == 200, r.status_code
    title = re.search(r'<h1 id="login-site-title"[^>]*>([^<]*)</h1>', r.text)
    assert title and title.group(1).strip(), "branding was not written into /app"
    print("ok: /app serves txwtf-spa with the branding written in:", title.group(1))

    r = client.get("/static/js/api.js")
    assert r.status_code == 200 and r.content == (web / "js" / "api.js").read_bytes()
    print("ok: /static/js/api.js comes from txwtf-spa")

    r = client.get("/static/js/embed.js")
    assert r.status_code == 200 and r.content == (ASSETS_DIR / "js" / "embed.js").read_bytes()
    print("ok: /static/js/embed.js comes from the backend's assets")

    r = client.get("/static/config.json")
    assert r.status_code == 200 and r.json() == {}, r.text
    print("ok: /static/config.json is {}")
PY
