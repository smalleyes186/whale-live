# Lighter 大戶的歷史資料

Lighter 官方的即時查詢，每人只留最近約 3,000 張訂單；更早的取自官方放在 AWS 的免費公開資料集（不用帳號或金鑰）。

`.github/workflows/lighter.yml` 每天執行 `update.sh`，有任何一步檢查不過就停手，網頁維持原樣：

1. `extract.py new`：補抽 `days/` 還沒有的日期，每天一個檔，只留 `ids.json` 裡的帳號。官方檔案沒有涵蓋整天就先不收；落後 3 天以上會顯示失敗。
2. `fills.py`：檢查日期沒有缺、每筆成交前的倉位接得上前一筆，再轉成和 Hyperliquid 相同的成交格式。最近 3 天接不上時，會重抓一次。
3. `build.cjs`：用網頁同一套算法（`engine.js`）算出每一單。
4. `patch.cjs`：檢查算法和幣種表跟網頁同版、資料沒有變舊、完整交易沒有變少、算出的倉位等於資料集最後記錄的倉位，再換進 `index.html`。

這些檢查只用資料集本身，沒有另外查官方的即時倉位；即時倉位由網頁打開時直接向官方讀取。

## 手動更新

Actions →「更新 Lighter 歷史」→ Run workflow。

## 一次抽很多天

```bash
LT_DAYS=lighter/days python lighter/extract.py 0 1 100
```

三個數字是：第幾路（從 0 開始）、共幾路、往回幾天。

新增內建大戶不能只靠這個流程：除了 `ids.json`、`whales.json` 和重抽全部歷史，網頁裡的名單也要一起改，再重新產生 `index.html`。
