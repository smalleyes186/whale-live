/* 成交清單 → 網頁用的歷史：每一單、目前未平倉的原始成交、接續用的邊界資料。用法：LT_OUT=<成交清單資料夾> OUT=<輸出資料夾> node build.cjs <帳號…> */
const fs = require('fs'), path = require('path'), W = require(fs.existsSync(path.join(__dirname, 'engine.js')) ? './engine.js' : '../engine.js'), D = process.env.LT_OUT || process.env.LT_DAYS;
for (const id of process.argv.slice(2)) {
  const j = JSON.parse(fs.readFileSync(`${D}/lt-${id}.json`)), part = {}, p0 = {};
  if (process.env.CUT) { j.f = j.f.filter(x => x[4] < +process.env.CUT); j.lid = j.f.at(-1)[9]; }  // 測試用：假裝內建紀錄停在某一刻
  /* 同一張訂單連續成交的合成一筆 */
  const f = []; for (const [coin, px, sz, side, time, startPosition, closedPnl, fee, oid, tid] of j.f) {
    const l = f.at(-1), e = startPosition + (side === 'B' ? 1 : -1) * sz;
    if (l && l.oid === oid && l.coin === coin && l.side === side && time - l.time < 6e4 && l.startPosition * startPosition >= 0 && (startPosition || !l.startPosition)) { l.px = (l.px * l.sz + px * sz) / (l.sz + sz); l.sz += sz; l.closedPnl += closedPnl; l.fee += fee; l.time = time; l.tid = tid; }
    else f.push({ coin, px, sz, side, time, startPosition, closedPnl, fee, oid, tid });
    p0[coin] = Math.abs(e) < sz * 1e-6 ? 0 : +e.toPrecision(12);
    const q = part[oid] ??= [0, 0, 0, 0, 0]; q[0] += sz; q[1] += sz * px; q[2] += closedPnl; q[3] += fee; q[4] = time;
  }
  const r = W.trades(f), last = j.f.at(-1)[4], keep = last - 4 * 864e5, n = v => +v.toPrecision(12);
  /* 未平倉的原始成交：5 分鐘內同向的合成一筆，保留第一筆的時間，檔案才不會太大 */
  const open = r.open, raw = []; for (const x of f) { if (!open.some(t => t.whole && t.coin === x.coin && x.time >= t.t0)) continue; let l; for (let i = raw.length - 1; i >= 0 && !l; i--) if (raw[i].coin === x.coin) l = raw[i];
    if (l && l.side === x.side && x.time - l.time < 3e5 && l.startPosition * x.startPosition > 0) { l.px = (l.px * l.sz + x.px * x.sz) / (l.sz + x.sz); l.sz += x.sz; l.closedPnl += x.closedPnl; l.fee += x.fee; l.tid = x.tid; } else raw.push({ ...x }); }
  for (const x of raw) { x.px = +x.px.toPrecision(8); x.sz = n(x.sz); x.closedPnl = +x.closedPnl.toFixed(2); x.fee = +x.fee.toFixed(3); delete x.oid; x.oid = 'h' + x.tid; }
  /* 最近 7 天的動態（1 分鐘內同向合成一筆，規則跟網頁一樣），最多 200 筆 */
  const fd = []; for (const x of f) { if (x.time < last - 7 * 864e5) continue; const d = x.side === 'B' ? 1 : -1; let g; for (let i = fd.length - 1; i >= 0 && x.time - fd[i][2] < 6e4 + 36e5 && !g; i--) if (fd[i][0] === x.coin && fd[i][1] === d && x.time - fd[i][2] < 6e4) g = fd[i];
    if (g && Math.abs(x.startPosition) < x.sz * 1e-6 && x.time > g[2]) g = null; const p1 = x.startPosition + d * x.sz;
    if (!g) fd.push(g = [x.coin, d, x.time, x.time, x.startPosition, p1, 0, 0, 0]); g[2] = x.time; g[5] = p1; g[6] += x.sz * x.px; g[7] += x.sz; g[8] += x.closedPnl; }
  const feed = fd.slice(-200).map(g => [...g.slice(0, 4), n(g[4]), Math.abs(g[5]) < g[7] * 1e-6 ? 0 : n(g[5]), +g[6].toFixed(1), n(g[7]), +g[8].toFixed(2)]);
  const o = { address: 'lt:' + id, from: j.from, to: j.to, last, lid: j.lid, p0, part: Object.fromEntries(Object.entries(part).filter(([, q]) => q[4] > keep).map(([k, q]) => [k, [n(q[0]), n(q[1]), +q[2].toFixed(4), +q[3].toFixed(4)]])), pos: { list: [] }, raw, open, done: r.done, feed };
  fs.writeFileSync(path.join(process.env.OUT || path.join(__dirname, '../data'), `lt-${id}.json`), JSON.stringify(o));
  const ok = r.done.filter(t => t.whole), s = W.stats(ok), d90 = ok.filter(t => t.t1 > Date.now() - 7776e6).length, hold = s.hold / 36e5;
  console.log(id, '成交', j.f.length, '合併', f.length, '｜完整', ok.length, '不完整', r.done.length - ok.length, '近90天', d90, '勝', Math.round(s.rate * 100) + '%', '淨', Math.round(s.pnl / 1e4) + '萬', '抱', hold.toFixed(1) + '時', '中位大小', Math.round((ok.map(t => t.max).sort((a, b) => a - b)[ok.length >> 1] || 0) / 1e4) + '萬', '｜未平', open.map(t => (t.side > 0 ? '多' : '空') + t.coin + (t.whole ? '' : '?')).join(' '), 'raw', raw.length, 'part', Object.keys(o.part).length, 'KB', fs.statSync(path.join(process.env.OUT || path.join(__dirname, '../data'), `lt-${id}.json`)).size >> 10);
}
