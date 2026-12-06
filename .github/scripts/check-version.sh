#!/usr/bin/env bash
# Print the release version after checking that package.json, every
# recipes/*/recipe.yaml upstream_version and (on a tag) the tag agree.
set -euo pipefail
version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json | head -n 1)"
[ -n "${version}" ] || { echo "::error::no version in package.json" >&2; exit 1; }
for r in recipes/*/recipe.yaml; do
  rv="$(sed -n 's/^  upstream_version: "\(.*\)"$/\1/p' "${r}")"
  [ "${rv}" = "${version}" ] \
    || { echo "::error::${r} says ${rv}, package.json says ${version}" >&2; exit 1; }
done
if [ "${GITHUB_REF_TYPE:-}" = tag ] && [ "${GITHUB_REF_NAME#v}" != "${version}" ]; then
  echo "::error::tag ${GITHUB_REF_NAME} does not match version ${version}" >&2; exit 1
fi
echo "${version}"
