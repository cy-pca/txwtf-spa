#!/usr/bin/env bash
# recipes/txwtf-spa/build.sh -- install the web app's files.
#
# A platform-independent recipe (platform: any): it copies web/ to
# share/txwtf-spa/web and the license to share/licenses/txwtf-spa. Nothing is
# compiled, so nothing host-specific is sourced. The source is the live
# repository checkout; read it, never write into it.
set -euo pipefail

: "${CVC_INSTALL_DIR:?}" "${CVC_SOURCE_DIR:?}"
NAME="${CVC_COMPONENT:-txwtf-spa}"
SRC="${CVC_SOURCE_DIR}/web"
[ -f "${SRC}/index.html" ] || { echo "${NAME}: no web/index.html under ${CVC_SOURCE_DIR}" >&2; exit 1; }

DEST="${CVC_INSTALL_DIR}/share/txwtf-spa/web"
rm -rf "${DEST}"
mkdir -p "${DEST}" "${CVC_INSTALL_DIR}/share/licenses/txwtf-spa"
# config.json is the deployer's (docs/FRONTEND.md#runtime-config); never ship one.
(cd "${SRC}" && tar --exclude=./config.json -cf - .) | (cd "${DEST}" && tar -xf -)
cp "${CVC_SOURCE_DIR}/LICENSE" "${CVC_INSTALL_DIR}/share/licenses/txwtf-spa/LICENSE"
echo "${NAME}: installed $(find "${DEST}" -type f | wc -l) files into share/txwtf-spa/web"
