#!/usr/bin/env bash
# Build the .zip to upload to the Chrome Web Store.
#
#   ./store/package-extension.sh
#
# Ships only what the extension needs at runtime. Tests, fixtures, the icon
# generator and node_modules are all excluded — the store package should contain
# nothing that is not executed in the browser.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

version="$(python3 -c "import json; print(json.load(open('extension/manifest.json'))['version'])")"
out="store/real-mrp-$version.zip"

rm -f "$out"
mkdir -p store

cd extension
zip -q -r "../$out" . \
  --exclude \
    'node_modules/*' \
    'tests/*' \
    'icons/make-icons.py' \
    'package.json' \
    'package-lock.json' \
    'README.md' \
    '.*' \
    '*/.*'
cd "$root"

echo "$out"
unzip -l "$out" | tail -n +4 | head -n -2 | awk '{ printf "  %s\n", $4 }'

# A quick sanity check on what came out: everything the manifest names must be
# inside the zip, and nothing developer-only should have crept in.
python3 - "$out" <<'PY'
import json, sys, zipfile

names = set(zipfile.ZipFile(sys.argv[1]).namelist())
manifest = json.load(open("extension/manifest.json"))

referenced = [
    manifest["background"]["service_worker"],
    manifest["action"]["default_popup"],
    manifest["options_page"],
    *manifest["content_scripts"][0]["js"],
    *manifest["icons"].values(),
    *manifest["action"]["default_icon"].values(),
    "popup.css",
]
missing = sorted({p for p in referenced if p not in names})
if missing:
    sys.exit("FAIL: the package is missing " + ", ".join(missing))

unwanted = sorted(n for n in names if n.startswith(("tests/", "node_modules/")) or n.endswith((".py", "package.json")))
if unwanted:
    sys.exit("FAIL: the package contains developer-only files: " + ", ".join(unwanted))

print(f"\nOK: {len(names)} files, everything the manifest references is present.")
PY
