#!/usr/bin/env bash
# recipes/txwtf-spa/test.sh -- check the staged web app before it is packed.
#
# Runs after build.sh with CVC_INSTALL_DIR = this package's staging tree.
# Checks the files a TX.WTF server and a static host need, and the contract
# with the backend (docs/FRONTEND.md#contract-with-the-backend): the /app routes
# the backend emits are routed by app.js, and index.html keeps the branding IDs.
# Non-zero exit means the bundle must not ship.
set -euo pipefail

: "${CVC_INSTALL_DIR:?}"
WEB="${CVC_INSTALL_DIR}/share/txwtf-spa/web"
HERE="$(cd "$(dirname "$0")" && pwd)"
DOC="${HERE}/../../docs/FRONTEND.md"
fail() { echo "FAIL: $*"; exit 1; }

echo "-- txwtf-spa smoke test --"

for f in index.html js/api.js js/app.js js/txwtf-websocket.js css/app.css \
         js/embed.js js/background-manager.js img/atxcf_logo_small.jpg; do
    [ -s "${WEB}/${f}" ] || fail "missing ${f}"
done
[ ! -e "${WEB}/config.json" ] || fail "the package ships a config.json"
echo "ok: index.html, scripts, styles and images"

# Every script index.html loads from /static is in the package.
grep -o 'src="/static/[^"]*"' "${WEB}/index.html" | sed 's|src="/static/||; s|"$||' |
    while read -r rel; do
        [ -f "${WEB}/${rel}" ] || fail "index.html loads /static/${rel}, which is not packaged"
    done
echo "ok: every /static script index.html loads is packaged"

# The branding IDs the backend writes into (docs/FRONTEND.md#branding).
for pattern in '<title>' '<span id="navbar-site-title"' '<h1 id="login-site-title"' \
               '<img id="navbar-logo"[^>]*src="' '<img id="login-logo"[^>]*src="'; do
    grep -q "${pattern}" "${WEB}/index.html" || fail "index.html lost ${pattern}"
done
echo "ok: branding IDs"

# The /app routes the backend emits (docs/FRONTEND.md#app-routes) each have a
# case in app.js's router.
[ -f "${DOC}" ] || fail "no docs/FRONTEND.md next to recipes/"
routes="$(sed -n '/<!-- app-routes:begin -->/,/<!-- app-routes:end -->/p' "${DOC}" |
          sed -n 's/^| `\/app\/\([a-z][a-z-]*\).*/\1/p')"
[ -n "${routes}" ] || fail "no app-routes table in docs/FRONTEND.md"
for segment in ${routes}; do
    grep -q "case '${segment}':" "${WEB}/js/app.js" || fail "app.js does not route /app/${segment}"
done
echo "ok: app.js routes /app/{$(echo ${routes} | tr ' ' ',')}"

# config.json support (docs/FRONTEND.md#runtime-config).
grep -q "loadRuntimeConfig" "${WEB}/js/api.js" || fail "api.js has no loadRuntimeConfig"
echo "ok: runtime config"
