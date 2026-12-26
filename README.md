# 大戶即時監看

即時顯示 Hyperliquid 和 Lighter 公開帳戶的成交，並把每筆交易還原成可回放的紀錄。資料來自兩邊的公開介面，不需要 API key。

本頁為鏈上公開數據整理，非投資建議，不含任何買賣訊號。數據可能延遲，標籤僅供參考。

## Lighter 歷史每天自動更新

`.github/workflows/lighter.yml` 每天補上前一天的 Lighter 成交，做法見 `lighter/README.md`。

## Telegram 通知

`.github/workflows/notify.yml` 排程設定每 5 分鐘查一次 Hyperliquid 大戶的新成交（GitHub 免費排程常常延後，實際可能隔好幾小時才執行一次），符合 `notify/config.json` 條件就發到 Telegram。沒設定金鑰時不會做任何事。

1. 在 Telegram 找 `@BotFather`，傳 `/newbot`，照指示取得 token，再打開你的機器人按「開始」。
2. 到 Settings → Secrets and variables → Actions，新增 `TELEGRAM_BOT_TOKEN`。
3. 到 Actions →「大戶通知」→ Run workflow，機器人會私訊你的聊天編號。
4. 把編號存成第二個 secret：`TELEGRAM_CHAT_ID`。

token 等同機器人的密碼，不要寫進檔案或貼給別人。條件在 `notify/config.json` 修改：`最低金額`（U）、`幣種`（空白代表全部）、`動作`、`大戶`。
