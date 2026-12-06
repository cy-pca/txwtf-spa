#!/usr/bin/env bash
# recipes/txwtf-full/build.sh -- write the bundle's one file.
#
# txwtf-full has no files of its own; its depends.runtime installs
# txwtf-cp312 and txwtf-spa. cvcpkg needs every package to own at least one
# file, so this writes share/txwtf-full/BUNDLE, which says what the bundle is
# and how to serve the web app.
set -euo pipefail

: "${CVC_INSTALL_DIR:?}"
DIR="${CVC_INSTALL_DIR}/share/txwtf-full"
mkdir -p "${DIR}"
cat > "${DIR}/BUNDLE" <<TXT
txwtf-full ${CVC_VERSION:-}
A TX.WTF server with its web app, installed into one prefix:
  txwtf-cp312  the backend (bin/txwtf)
  txwtf-spa    the web app (share/txwtf-spa/web)
Serve the web app at /app with:
  TXWTF_WEB_DIR=<prefix>/share/txwtf-spa/web
https://github.com/cy-pca/txwtf-spa
TXT
echo "txwtf-full: wrote share/txwtf-full/BUNDLE"
