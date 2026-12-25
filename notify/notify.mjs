/* 查大戶新成交，符合 config.json 條件就發 Telegram。金鑰只從環境變數讀，不寫進檔案或紀錄。 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat, TG_BASE = 'https://api.telegram.org', HL_BASE = 'https://api.hyperliquid.xyz', STATE = '.state/last.json' } = process.env;
if (!token) { console.log('還沒設定 TELEGRAM_BOT_TOKEN，略過。'); process.exit(0); }
process.on('uncaughtException', e => { console.log(e.message); process.exit(1); });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function post(url, body, name) {
  for (let i = 0; ; i++) {
    let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); } catch { r = null; }
    if (r?.ok) return r.json();
    if (i >= 3 || (r && r.status < 500 && r.status !== 429)) throw Error(`${name} 失敗（${r ? 'HTTP ' + r.status : '連線不到'}）`);
    await wait(2000 * (i + 1));
  }
}
const tg = (m, b) => post(`${TG_BASE}/bot${token}/${m}`, b, 'Telegram');
if (!chat) {
  // 還沒填聊天編號：把編號私下回給傳訊息給機器人的人，不寫進公開紀錄
  const { result } = await tg('getUpdates', { timeout: 0 }), ids = new Set(result.map(x => x.message?.chat?.id).filter(Boolean));
  for (const id of ids) await tg('sendMessage', { chat_id: id, text: `你的聊天編號是 ${id}\n把它存成 GitHub 的 TELEGRAM_CHAT_ID 就完成了。` });
  if (result.length) await tg('getUpdates', { offset: result.at(-1).update_id + 1, timeout: 0 }); // 標記已讀，不重複回覆
  console.log(ids.size ? '已把聊天編號回覆到 Telegram。' : '還沒收到訊息：請先在 Telegram 傳一句話給你的機器人，再執行一次。'); process.exit(0);
}
const cfg = JSON.parse(readFileSync(new URL('./config.json', import.meta.url))), now = Date.now();
let last = {}; try { last = JSON.parse(readFileSync(STATE)); } catch {}
const fmt = (v, s) => (s ? (v < 0 ? '−' : '+') : '') + (Math.abs(v) >= 1e4 ? (Math.abs(v) / 1e4).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' 萬' : Math.round(Math.abs(v)).toLocaleString('en-US'));
const price = v => v.toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 1 } : { maximumSignificantDigits: 5 });
const time = t => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
const side = v => v > 0 ? '多' : '空', want = (cfg.幣種 || []).map(c => c.toUpperCase()), hits = [], next = { ...last }; let bad = 0;
for (const [addr, name] of Object.entries(cfg.大戶)) {
  // 最多回頭看 6 小時，避免停機後一次灌入大量舊訊息
  const from = Math.max((last[addr] ?? now - 6e5) + 1, now - 216e5);
  let rows; try { rows = await post(`${HL_BASE}/info`, { type: 'userFillsByTime', user: addr, startTime: from, aggregateByTime: true }, 'Hyperliquid'); } catch (e) { bad++; console.log(`${name}：${e.message}`); continue; }
  next[addr] = Math.max(last[addr] ?? now - 6e5, ...rows.map(x => x.time));
  // TWAP（系統分批自動下單）另外查；同一張 TWAP 累計到門檻只通知一次
  const tk = 'T' + addr, tf = Math.max((last[tk] ?? now - 6e5) + 1, now - 216e5);
  let tr = []; try { tr = (await post(`${HL_BASE}/info`, { type: 'userTwapSliceFillsByTime', user: addr, startTime: tf, aggregateByTime: true }, 'Hyperliquid')).map(x => x.fill).filter(Boolean); next[tk] = Math.max(tf - 1, ...tr.map(x => x.time)); } catch (e) { bad++; console.log(`${name}（TWAP）：${e.message}`); }
  for (const x of tr.filter(x => !/^[@#]|[/:]/.test(x.coin)).sort((a, b) => a.time - b.time || (a.side === b.side ? (a.side === 'B' ? 1 : -1) * (a.startPosition - b.startPosition) : 0))) {
    const d = x.side === 'B' ? 1 : -1, q = +x.sz, id = `W${addr}|${x.coin}|${d}`; let f = next[id];
    if (!f || x.time - f.t > 9e5) f = next[id] = { name, coin: x.coin, d, t: x.time, p0: +x.startPosition, v: 0, q: 0, pnl: 0, tw: 1 };
    f.t = x.time; f.v += q * x.px; f.q += q; f.pnl += +x.closedPnl; f.p1 = +x.startPosition + d * q; f.name = name;
  }
  for (const k of Object.keys(next)) if (k.startsWith('W') && now - next[k].t > 864e5) delete next[k];
  const g = Object.entries(next).filter(([k, f]) => k.startsWith(`W${addr}|`) && !f.said).map(([, f]) => f);
  for (const x of rows.filter(x => !/^[@#]|[/:]/.test(x.coin)).sort((a, b) => a.time - b.time)) {
    const d = x.side === 'B' ? 1 : -1, q = +x.sz, p0 = +x.startPosition;
    let f = g.findLast(f => !f.tw && f.coin === x.coin && f.d === d && x.time - f.t < 6e5);
    if (!f) g.push(f = { name, coin: x.coin, d, t: x.time, p0, v: 0, q: 0, pnl: 0 });
    f.t = x.time; f.v += q * x.px; f.q += q; f.pnl += +x.closedPnl; f.p1 = p0 + d * q;
  }
  for (const f of g) {
    const e = f.q * 1e-6, a = f.p0, b = f.p1;
    [f.k, f.act] = Math.abs(b) < e ? ['平倉', '平' + side(a)] : Math.abs(a) < e ? ['開倉', '開' + side(b)] : a * b < 0 ? ['開倉', '反手開' + side(b)] : Math.abs(b) > Math.abs(a) ? ['加倉', '加' + side(a)] : ['減倉', '減' + side(a)];
    f.c = f.coin.split(':').pop();
    if (f.v >= cfg.最低金額 && cfg.動作.includes(f.k) && (!want.length || want.includes(f.c.toUpperCase()))) { hits.push(f); if (f.tw) f.said = 1; }
  }
  await wait(200);
}
if (hits.length) {
  hits.sort((a, b) => b.v - a.v);
  const text = hits.slice(0, 15).map(f => { const t = time(f.t); return `${/^[平減]/.test(f.act) ? '⚪' : f.d > 0 ? '🟢' : '🔴'} ${f.name} ${f.act} ${f.c}${f.tw ? '（TWAP 分批進行中）' : ''}\n${fmt(f.v)} U，均價 ${price(f.v / f.q)}${Math.abs(f.pnl) >= 1 ? `，毛利 ${fmt(f.pnl, 1)} U` : ''}　${t.month}/${t.day} ${t.hour}:${t.minute}`; }).join('\n\n') + (hits.length > 15 ? `\n\n另有 ${hits.length - 15} 筆` : '') + '\n\n鏈上公開紀錄，可能延遲，非投資建議。';
  await tg('sendMessage', { chat_id: chat, text, disable_web_page_preview: true });
}
mkdirSync(STATE.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(STATE, JSON.stringify(next));
console.log(`完成：符合條件 ${hits.length} 筆${bad ? `，${bad} 位讀取失敗，下次會補查` : ''}。`);
