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
let usual = {}; try { const j = JSON.parse(readFileSync(new URL('./usual.json', import.meta.url))); if (now - j.at < 45 * 864e5) usual = j.whales; } catch {}
const ratio = (addr, coin, v) => { const w = usual[addr]; return w ? v / (w.c[coin] || w.m) : null; };
const DUST = 1000, side = v => v > 0 ? '多' : '空', want = (cfg.幣種 || []).map(c => c.toUpperCase()), hits = [], next = { ...last }; let bad = 0;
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
  // 一次開倉從第一筆算起，15 分鐘內的同向加碼都算同一次（跟網頁相同）；跨好幾輪檢查也記得
  const ok = x => !/^[@#]|[/:]/.test(x.coin), O = c => `O${addr}|${c}`;
  for (const x of [...rows, ...tr].filter(ok).sort((a, b) => a.time - b.time || (a.coin === b.coin && a.side === b.side ? (a.side === 'B' ? 1 : -1) * (a.startPosition - b.startPosition) : 0))) {
    const d = x.side === 'B' ? 1 : -1, q = +x.sz, p0 = +x.startPosition, p1 = p0 + d * q, k = O(x.coin), o = next[k];
    const n = Math.abs(p1), v = n * x.px, zero = Math.abs(p0) < q * 1e-6, dust = Math.abs(p0) * x.px < DUST, flip = !zero && p0 * p1 < 0;
    if (o && (zero || flip || n < q * 1e-6 || x.time - o.t > 9e5)) delete next[k];
    const c = next[k];
    if (n < q * 1e-6) continue;
    // 新開倉：從空手、反手，或原本只剩 1,000 U 以下的零頭
    if (zero || flip || (!c && dust && d * p1 > 0)) next[k] = { t: x.time, sd: Math.sign(p1), q: n, v, flip: flip && !dust };
    else if (c && d !== c.sd) { c.q = n; c.v = v; if (c.sq) c.sq = Math.min(c.sq, n); if (v < DUST) delete next[k]; } // 減倉只調低比較基準
    else if (c) { c.t = x.time; c.q = n; c.v = v; }
  }
  for (const k of Object.keys(next)) if (/^[WO]/.test(k) && now - next[k].t > 864e5) delete next[k];
  const g = Object.entries(next).filter(([k, f]) => k.startsWith(`W${addr}|`) && !f.said).map(([, f]) => f);
  for (const x of rows.filter(x => !/^[@#]|[/:]/.test(x.coin)).sort((a, b) => a.time - b.time)) {
    const d = x.side === 'B' ? 1 : -1, q = +x.sz, p0 = +x.startPosition;
    let f = g.findLast(f => !f.tw && f.coin === x.coin && f.d === d && x.time - f.t < 6e5 && Math.abs(p0) >= q * 1e-6);
    if (!f) g.push(f = { name, coin: x.coin, d, t: x.time, p0, v: 0, q: 0, pnl: 0 });
    f.t = x.time; f.v += q * x.px; f.q += q; f.pnl += +x.closedPnl; f.p1 = p0 + d * q;
  }
  for (const f of g) {
    const e = f.q * 1e-6, pr = f.v / f.q, A = Math.abs(f.p0) * pr, B = Math.abs(f.p1) * pr, a = A < DUST && B >= DUST ? 0 : f.p0, b = B < DUST && A >= DUST ? 0 : f.p1;
    [f.k, f.act] = Math.abs(b) < e ? ['平倉', '平' + side(a)] : Math.abs(a) < e ? ['開倉', '開' + side(b)] : a * b < 0 ? ['開倉', '反手開' + side(b)] : Math.abs(b) > Math.abs(a) ? ['加倉', '加' + side(a)] : ['減倉', '減' + side(a)];
    f.c = f.coin.split(':').pop();
    // 先小筆試單、後面才加大：還沒通知過的開倉，加到門檻時仍算開倉
    const o = next[O(f.coin)], fresh = o && o.sd === f.d && Math.sign(b) === o.sd && ['開倉', '加倉'].includes(f.k), size = fresh && !o.said ? Math.max(f.v, o.v) : f.v;
    if (fresh && !o.said && size >= cfg.最低金額) { f.k = '開倉'; f.act = (o.flip ? '反手開' : '開') + side(b); }
    if (size >= cfg.最低金額 && cfg.動作.includes(f.k) && (!want.length || want.includes(f.c.toUpperCase()))) { hits.push(Object.assign(Object.create(null), f, { addr, open: fresh })); if (f.tw) f.said = 1; if (fresh && f.k === '開倉') { o.said = 1; o.sq = o.q; o.r = ratio(addr, f.coin, o.v); } }
  }
  await wait(200);
}
/* 開倉多附兩項：跟他平常比多大（usual.json，上線時算好）、名單上其他人目前同向或反向 */
const times = r => r >= 1.3 ? `平常的 ${r < 10 ? +r.toFixed(1) : Math.round(r)} 倍` : r >= .75 ? '跟平常差不多' : r >= .1 ? `平常的 ${Math.round(r * 10)} 成` : '不到平常的 1 成';
const big = (addr, coin, v) => { const w = usual[addr]; return w ? times(ratio(addr, coin, v)) + (w.c[coin] ? '' : '（跟全部幣種比）') : '紀錄不足，沒辦法跟平常比'; };
// 已通知過的開倉，後來明顯變大就再說（用顆數比，價格漲跌不算）；同一輪已有這個幣的加倉通知就併進去
for (const [k, o] of Object.entries(next)) {
  if (!k.startsWith('O') || !o.said || o.q < o.sq * 1.1) continue;
  const [addr, coin] = k.slice(1).split('|'), f = hits.find(f => f.addr === addr && f.coin === coin && f.d === o.sd), r = ratio(addr, coin, o.v), big = r == null || r >= 1.3;
  if (!cfg.大戶[addr] || !((big && o.r != null && o.r < 1.3) || (big && o.q >= o.sq * 2) || (now - o.t > 9e4 && o.q >= o.sq * 1.3))) continue;
  if (f) f.open = 1; else if (cfg.動作.includes('開倉')) hits.push({ name: cfg.大戶[addr], addr, coin, c: coin, d: o.sd, t: o.t, v: o.v, q: 0, pnl: 0, p1: o.sd, act: `${side(o.sd)}單變大`, open: 1, up: 1 }); else continue;
  o.sq = o.q; o.r = r;
}
const pos = {};
if (hits.some(f => f.open)) for (const addr of Object.keys(cfg.大戶)) {
  try { pos[addr] = (await post(`${HL_BASE}/info`, { type: 'clearinghouseState', user: addr }, 'Hyperliquid')).assetPositions.map(x => x.position).filter(p => +p.positionValue >= 1000); } catch (e) { console.log(`持倉：${e.message}`); }
  await wait(100);
}
const extra = f => {
  if (!f.open) return '';
  const o = next[`O${f.addr}|${f.coin}`], sd = f.d, own = pos[f.addr]?.find(p => p.coin === f.coin && p.szi * sd > 0);
  // 官方倉位可能慢幾秒：剛成交的先用成交推算，其他以官方倉位為準
  const v = own ? +own.positionValue : !pos[f.addr] || Date.now() - f.t < 15e3 ? o?.v || 0 : 0;
  if (!v) return '\n查詢時已經平倉';
  const A = [], B = []; let none = 0, miss = 0;
  for (const addr of Object.keys(cfg.大戶)) { if (addr === f.addr) continue; if (!pos[addr]) { miss++; continue; } const p = pos[addr].find(p => p.coin === f.coin); p ? (p.szi * sd > 0 ? A : B).push(+p.positionValue) : none++; }
  const n = L => `${L.length} 位`, m = L => L.length ? `（${fmt(L.reduce((x, y) => x + y, 0))}）` : '', any = A.length + B.length;
  return `\n目前倉位 ${fmt(v)} U，${big(f.addr, f.coin, v)}\n${any ? `其他大戶 ${n(A)}同向${m(A)}、${n(B)}反向${m(B)}` : none ? `其他大戶${miss ? '讀到的' : ''}都沒有 ${f.c} 倉位` : '其他大戶的持倉這次沒讀到'}${miss && (any || none) ? `，${miss} 位沒讀到` : ''}`;
};
if (hits.length) {
  hits.sort((a, b) => b.v - a.v);
  const text = hits.slice(0, 15).map(f => { const t = time(f.t); return `${/^[平減]/.test(f.act) ? '⚪' : f.d > 0 ? '🟢' : '🔴'} ${f.name} ${f.act} ${f.c}${f.tw ? '（TWAP 分批下單）' : ''}${f.up ? '' : `\n${fmt(f.v)} U，均價 ${price(f.v / f.q)}`}${Math.abs(f.pnl) >= 1 ? `，毛利 ${fmt(f.pnl, 1)} U` : ''}${f.up ? '　最近加倉 ' : '　'}${t.month}/${t.day} ${t.hour}:${t.minute}${extra(f)}`; }).join('\n\n') + (hits.length > 15 ? `\n\n另有 ${hits.length - 15} 筆` : '') + '\n\n鏈上公開紀錄，可能延遲，非投資建議。';
  await tg('sendMessage', { chat_id: chat, text, disable_web_page_preview: true });
}
mkdirSync(STATE.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(STATE, JSON.stringify(next));
console.log(`完成：符合條件 ${hits.length} 筆${bad ? `，${bad} 位讀取失敗，下次會補查` : ''}。`);
