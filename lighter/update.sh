#!/bin/bash
# 每天自動更新 Lighter 大戶的歷史（由 .github/workflows/lighter.yml 執行）：補抽新的日期 → 整份重算 → 檢查 → 換進 index.html
set -euo pipefail
cd "$(dirname "$0")/.."; T=$(mktemp -d); IDS=$(tr -d '[] \n' < lighter/ids.json | tr ',' ' ')
export LT_DAYS=$PWD/lighter/days LT_OUT=$T LT_STRICT=1 OUT=$T/web; mkdir -p "$OUT"
python lighter/extract.py new
# 倉位接不上（代碼 3）：官方可能事後補檔，把最近 3 天丟掉重抓一次；還是接不上就停手
python lighter/fills.py $IDS || { [ $? = 3 ]; (cd "$LT_DAYS" && ls | tail -3 | xargs rm --); python lighter/extract.py new; python lighter/fills.py $IDS; }
node lighter/build.cjs $IDS
node lighter/patch.cjs index.html "$OUT"
