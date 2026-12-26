#!/bin/sh
# Run from the repository root. Only the optional installation uses the registry.
set -eu
home=$(mktemp -d /tmp/orca-pi-XXXXXXXX)
trap 'rm -rf "$home"' EXIT
prefix=${1:-"$home/public-pi"}
if [ "$#" = 0 ]; then
  npm install --prefix "$prefix" --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.12.0
fi
test -x "$prefix/node_modules/.bin/pi"
env -i ORCA_PI_FIXTURE_HOME="$home" ORCA_BACKGROUND_LAUNCH=1 HOME="$home" \
  PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" \
  node_modules/.bin/tsx config/scripts/native-pi/verify.mjs "$prefix"
