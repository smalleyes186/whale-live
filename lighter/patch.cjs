/* 把重算好的 Lighter 歷史換進 index.html，其他內容一個字都不動。用法：node patch.cjs <index.html> <lt-*.json 資料夾>
   有任何一項檢查不過就停下來，網頁維持原樣 */
const fs = require('fs'), path = require('path'), [, , file, dir] = process.argv, die = m => { console.error('停止：' + m); process.exit(1); };
const html = fs.readFileSync(file, 'utf8'), A = '<script type="application/json" id="emb">', i = html.indexOf(A) + A.length, j = html.indexOf('</script>', i);
if (html.split(A).length !== 2 || j < 0) die('找不到內建資料的位置');
/* 網頁和這裡要用同一版算法、同一張幣種表 */
const eng = fs.readFileSync(path.join(__dirname, 'engine.js'), 'utf8'), lm = JSON.parse(eng.match(/const LM = (\{.*?\});/)[1]), mk = JSON.parse(fs.readFileSync(path.join(__dirname, 'markets.json')));
if (!html.includes(eng)) die('網頁裡的算法和 engine.js 不同版');
if (Object.keys(mk).length !== Object.keys(lm).length || Object.keys(mk).some(k => lm[k] !== mk[k][0])) die('幣種表和網頁不同');
const emb = JSON.parse(html.slice(i, j)), KEYS = ['last', 'lid', 'p0', 'part', 'raw', 'open', 'done', 'pos', 'feed'], day = t => new Date(t + 288e5).toISOString().slice(0, 16).replace('T', ' '), msg = []; let changed = 0;
for (const w of JSON.parse(fs.readFileSync(path.join(__dirname, 'whales.json')))) {
  const a = w.address, old = emb[a], x = JSON.parse(fs.readFileSync(path.join(dir, a.replace(':', '-') + '.json'))), o = {}; for (const k of KEYS) { if (x[k] === undefined) die(`${w.name} 缺少 ${k}`); o[k] = x[k]; }
  if (!old) die(`網頁裡沒有 ${w.name}`);
  const full = d => d.filter(t => t.whole).length, n = full(o.done), n0 = full(old.done);
  if (!(o.last >= old.last && o.lid >= old.lid)) die(`${w.name} 的新資料比網頁上的舊`);
  if (n < n0) die(`${w.name} 的完整交易變少（${n0} → ${n}）`);
  /* 未平倉的原始成交加總起來，要等於官方記錄的最後倉位 */
  for (const t of o.open) { if (!t.whole) continue; const l = o.raw.filter(r => r.coin === t.coin).at(-1), q = l.startPosition + (l.side === 'B' ? 1 : -1) * l.sz, p = o.p0[t.coin]; if (Math.abs(q - p) > Math.abs(p) * 1e-6 + 1e-9) die(`${w.name} ${t.coin} 倉位對不上（${q}，官方 ${p}）`); }
  if (JSON.stringify(old) === JSON.stringify(o)) { msg.push(`${w.name} 沒有新成交`); continue; }
  emb[a] = o; changed++; msg.push(`${w.name} 更新到 ${day(o.last)}，完整 ${n0} → ${n} 單`);
}
console.log(msg.join('\n'));
if (changed) fs.writeFileSync(file, html.slice(0, i) + JSON.stringify(emb).replace(/</g, '\\u003c') + html.slice(j));
