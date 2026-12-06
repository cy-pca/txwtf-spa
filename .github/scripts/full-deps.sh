#!/usr/bin/env bash
# Put txwtf-full's runtime dependencies into PREFIX, for its test.sh:
#   - txwtf-cp312 from cvcpkg.org (org cy-pca), the newest release in the
#     range recipes/txwtf-full/recipe.yaml declares, with its closure;
#   - txwtf-spa from SPA_BUNDLE, the bundle this run just packed.
# (cvcpkg install-deps can't scope to an org, so this uses a requirements
# file, which can.)
#
#   .github/scripts/full-deps.sh PREFIX SPA_BUNDLE
#
# Exits 0 once both are in PREFIX, 3 when no published txwtf-cp312 satisfies
# the range yet (txwtf-full can't be tested or published), 1 otherwise.
set -uo pipefail
prefix="${1:?usage: full-deps.sh PREFIX SPA_BUNDLE}"
bundle="${2:?usage: full-deps.sh PREFIX SPA_BUNDLE}"
range="$(sed -n 's/^ *- { name: txwtf-cp312, version: "\([^"]*\)" }$/\1/p' recipes/txwtf-full/recipe.yaml)"
[ -n "${range}" ] || { echo "::error::no txwtf-cp312 range in recipes/txwtf-full/recipe.yaml"; exit 1; }
[ -f "${bundle}" ] || { echo "::error::no txwtf-spa bundle at ${bundle}"; exit 1; }

work="$(mktemp -d)"
cat > "${work}/cvc-requirements.yaml" <<YAML
components:
  - name: txwtf-cp312
    org: cy-pca
    version: "${range}"
YAML
echo "txwtf-full: installing cy-pca/txwtf-cp312 ${range} into ${prefix}"
cvcpkg install --from "${work}/cvc-requirements.yaml" --prefix "${prefix}" 2>&1 | tee "${work}/install.log"
status="${PIPESTATUS[0]}"
if [ "${status}" -ne 0 ]; then
  grep -q "no candidate for 'txwtf-cp312'" "${work}/install.log" && exit 3
  exit 1
fi
mkdir -p "${prefix}"
tar -xzf "${bundle}" -C "${prefix}" share/txwtf-spa
[ -f "${prefix}/share/txwtf-spa/web/index.html" ] \
  || { echo "::error::${bundle} has no share/txwtf-spa/web/index.html"; exit 1; }
echo "txwtf-full: txwtf-spa from $(basename "${bundle}") in ${prefix}/share/txwtf-spa/web"
