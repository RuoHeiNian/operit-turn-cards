#!/data/data/com.termux/files/usr/bin/bash
# 打包 ToolPkg。产物为 turn_cards.toolpkg，可直接在 Operit 工具箱导入。
set -euo pipefail

cd "$(dirname "$0")"

OUT="../turn_cards.toolpkg"
rm -f "$OUT"

if command -v zip >/dev/null 2>&1; then
  zip -q -r "$OUT" manifest.json dist README.md
else
  python3 - <<'PY'
import os, zipfile
with zipfile.ZipFile("../turn_cards.toolpkg", "w", zipfile.ZIP_DEFLATED) as z:
    for root, _dirs, files in os.walk("."):
        for name in files:
            p = os.path.join(root, name)
            rel = os.path.relpath(p, ".")
            if rel.startswith("..") or rel.endswith(".toolpkg") or rel.startswith("."):
                continue
            if rel.startswith("dist/") or rel == "manifest.json" or rel == "README.md":
                z.write(p, rel)
PY
fi

ls -lh "$OUT"
echo "打包完成：$OUT"
