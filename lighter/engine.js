/* 把 Hyperliquid 公開成交紀錄還原成「一筆筆完整交易」。瀏覽器和 Node 共用。 */
(function (root) {
  const API = 'https://api.hyperliquid.xyz/info';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function info(body) {
    for (let i = 0; ; i++) {
      let r;
      try { r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) }); }
      catch { if (i < 2) { await sleep(1500); continue; } throw Error('連不上 Hyperliquid，請檢查網路後再試。'); }
      if (r.ok) return r.json();
      if ((r.status === 429 || r.status >= 500) && i < 4) { await sleep(3000 * (i + 1)); continue; }
      throw Error(r.status === 429 ? 'Hyperliquid 查詢太頻繁，請過一分鐘再試。' : `Hyperliquid 回傳錯誤（HTTP ${r.status}）。`);
    }
  }
  /* 由官方保留的最舊紀錄往新翻頁；同一時間的零碎成交由官方合併 */
  async function fills(user, { onPage, from = 0, maxPages = 30, pace = 250, base } = {}) {
    if (isLt(user)) return ltFills(user, { onPage, from, maxPages, base });
    const seen = new Set(), out = []; out.cut = false;
    /* TWAP（系統分批自動下單）的成交不在一般成交裡，要另外查 */
    const read = async (type, from) => {
      for (let p = 0; p < maxPages; p++) {
        const got = await info({ type, user, startTime: from, aggregateByTime: true });
        if (!Array.isArray(got)) throw Error('Hyperliquid 的回應格式和預期不同。');
        const rows = got.map(x => x.fill ? { ...x.fill, tw: 1 } : x);
        let added = 0;
        for (const x of rows) { const k = x.tid + '|' + x.oid + '|' + x.time + '|' + x.side; if (!seen.has(k)) { seen.add(k); out.push(x); added++; } }
        onPage?.(out.length);
        if (rows.length < 500 || !added) return;
        if (p === maxPages - 1) out.cut = true;
        from = Math.max(...rows.map(x => x.time));
        await sleep(pace);
      }
    };
    await read('userFillsByTime', from);
    await read('userTwapSliceFillsByTime', from || (out.length ? out.reduce((a, x) => Math.min(a, x.time), Infinity) : 0));
    return out;
  }
  /* 第二個來源 Lighter：地址寫成 lt:帳號編號。資料轉成跟 Hyperliquid 一樣的格式，後面共用同一套算法 */
  const LT = 'https://mainnet.zklighter.elliot.ai/api/v1', isLt = a => /^lt:\d+$/.test(a), ltId = a => +a.slice(3);
  /* 只收兩邊都有、價格也對得上的加密貨幣（編號 → Hyperliquid 幣名）；股票、指數、原物料和同名不同幣的不列入 */
  const LM = {"4":"kPEPE","9":"AVAX","24":"HYPE","78":"PYTH","43":"TRX","79":"SKY","7":"XRP","20":"BERA","32":"SEI","120":"LIT","221":"CASHCAT","12":"GRAM","49":"EIGEN","39":"ADA","77":"XMR","41":"VIRTUAL","134":"JTO","94":"MEGA","44":"SYRUP","48":"PAXG","16":"SUI","2":"SOL","95":"MET","27":"AAVE","91":"MON","68":"MORPHO","33":"KAITO","36":"CRV","103":"FIL","23":"POPCAT","83":"ASTER","69":"VVV","42":"SPX","72":"WLFI","71":"XPL","130":"SKR","119":"XLM","85":"STBL","19":"kFLOKI","101":"CC","18":"kBONK","231":"PONS","76":"LINEA","90":"ZEC","63":"MNT","65":"AERO","64":"ETHFI","61":"GMX","118":"STABLE","14":"POL","26":"JUP","37":"PENDLE","11":"DOT","6":"WLD","8":"LINK","15796":"ALGO","40":"S","163":"CHIP","50":"ARB","127":"DASH","60":"ZRO","3":"DOGE","46":"LDO","171":"BIO","5":"WIF","45":"PUMP","62":"DYDX","1":"BTC","17":"kSHIB","0":"ETH","53":"ZORA","59":"HBAR","67":"TIA","52":"GRASS","30":"UNI","102":"ICP","14072":"INJ","38":"ONDO","47":"PENGU","66":"USELESS","55":"OP","104":"STRK","10":"NEAR","144":"AZTEC","5628":"XTEN","58":"BCH","56":"ZK","35":"LTC","84":"0G","88":"2Z","31":"APT","21":"FARTCOIN","13":"TAO","82":"AVNT","29":"ENA","15":"TRUMP","131":"AXS","25":"BNB"};
  /* 官方上限是每個 IP 每分鐘 60 次，自己先控制在 45 次內；同一個瀏覽器開好幾個分頁時一起算 */
  const QK = 'ltq', shared = typeof window !== 'undefined'; let mem = [];
  const used = () => { const t = Date.now(); let a = mem; if (shared) try { a = JSON.parse(root.localStorage.getItem(QK)) || []; } catch { } return a.filter(x => x > t - 6e4 && x <= t); };
  const mark_ = () => { const a = [...used(), Date.now()]; mem = a; if (shared) try { root.localStorage.setItem(QK, JSON.stringify(a)); } catch { } };
  /* 還要等多久才輪得到下一次查詢 */
  const ltWait = () => { const a = used(); return a.length < 45 ? 0 : a[a.length - 45] + 60100 - Date.now(); };
  async function lt(path, q) {
    for (let i = 0; ; i++) {
      for (let w; (w = ltWait()) > 0;) await sleep(Math.min(w, 5e3) + Math.random() * 200); mark_();
      let r;
      try { r = await fetch(`${LT}/${path}?${new URLSearchParams(q)}`, { signal: AbortSignal.timeout(25000) }); }
      catch { if (i < 2) { await sleep(1500); continue; } throw Error('連不上 Lighter，請檢查網路後再試。'); }
      if (r.ok) return r.json();
      if ((r.status === 429 || r.status >= 500) && i < 3) { await sleep(5000 * (i + 1)); continue; }
      throw Error(r.status === 429 ? 'Lighter 查詢太頻繁，請過一分鐘再試。' : `Lighter 回傳錯誤（HTTP ${r.status}）。`);
    }
  }
  const ltAcc = async a => { const x = (await lt('account', { by: 'index', value: ltId(a), active_only: true })).accounts?.[0]; if (!x) throw Error('Lighter 沒有這個帳號。'); return x; };
  /* total_funding_paid_out 是「付給他」的錢：正數＝他收到（用逐時資金費率紀錄核對過） */
  const ltPos = P => Object.values(P || {}).filter(p => LM[p.market_id] && +p.position).map(p => { const q = Math.abs(+p.position); return { coin: LM[p.market_id], szi: p.sign * q, in: +p.avg_entry_price, val: Math.abs(+p.position_value), pnl: +p.unrealized_pnl, lev: Math.round(100 / +p.initial_margin_fraction) || null, liq: +p.liquidation_price > 0 && +p.liquidation_price < 20 * Math.abs(+p.position_value) / q ? +p.liquidation_price : null, fund: +p.total_funding_paid_out || 0 }; });
  /* 官方把同一張訂單的零碎成交合併成一筆。不同訂單會交錯成交，所以成交前倉位改用累加重算 */
  async function ltFills(a, { onPage, from = 0, maxPages = 12, base } = {}) {
    const all = new Map(), out = []; out.cut = false; out.gap = []; let cursor = '';
    for (let p = 0; ; p++) {
      if (p === maxPages) { out.cut = true; break; }
      const j = await lt('aggregatedTrades', { account_index: ltId(a), market_type: 'perp', limit: 1000, ...(from ? { start_timestamp: Math.max(1737072000000, Math.floor(from)) } : {}), ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(j.trades)) throw Error('Lighter 的回應格式和預期不同。');
      for (const x of j.trades) { x.fee = (+x.fee || 0) + (+x.integrator_fee || 0); out.top = Math.max(out.top || 0, +x.last_trade_id); if (!LM[x.market_id] || (base && +x.last_trade_id <= base.lid)) continue;
        /* 跨在內建紀錄邊界上的訂單：扣掉已經算過的部分 */
        if (base && +x.first_trade_id <= base.lid) { const q = base.part[x.order_id + x.role]; if (!q || !(x.size - q[0] > x.size * 1e-9)) continue; const usd = x.usd_amount - q[1]; x.size -= q[0]; x.average_price = usd / x.size; x.pnl = (+x.pnl || 0) - q[2]; x.fee -= q[3]; x.half = 1; }
        all.set([x.order_id, x.type, x.role].join('|'), x); }
      onPage?.(all.size); cursor = j.next_cursor; if (!cursor || !j.trades.length) break; await sleep(400);
    }
    const by = {}; for (const x of all.values()) (by[x.market_id] ??= []).push(x);
    for (const L of Object.values(by)) {
      L.sort((p, q) => p.last_trade_id - q.last_trade_id);
      const d = x => (x.is_ask ? -1 : 1) * x.size, run = []; let s = 0; for (const x of L) { run.push(s); s += d(x); }
      /* 找一張前後都沒有跟別張重疊的訂單當基準；都重疊就用最新一張 */
      let k = -1, hi = 0; const lo = Array(L.length + 1).fill(Infinity); for (let i = L.length - 1; i >= 0; i--) lo[i] = Math.min(lo[i + 1], +L[i].first_trade_id);
      for (let i = 0; i < L.length; i++) { if (!L[i].half && +L[i].first_trade_id > hi && lo[i + 1] > +L[i].last_trade_id) k = i; hi = Math.max(hi, +L[i].last_trade_id); }
      const b0 = base?.p0[LM[L[0].market_id]] || 0; if (k < 0 && !(base && L.some(x => x.half))) k = L.length - 1;
      const off = k < 0 ? b0 : +L[k].position_size_before - run[k];
      /* 跟內建紀錄接不起來：中間有官方已刪除的成交 */
      if (base && Math.abs(off - b0) > Math.max(1e-9, Math.abs(b0) * 1e-6)) out.gap.push(LM[L[0].market_id]);
      L.forEach((x, i) => { let p0 = run[i] + off; if (Math.abs(p0) < x.size * 1e-6 + 1e-9) p0 = 0; out.push({ coin: LM[x.market_id], px: +x.average_price, sz: +x.size, side: x.is_ask ? 'A' : 'B', time: x.last_timestamp, startPosition: +p0.toPrecision(12), closedPnl: +x.pnl || 0, fee: x.fee, oid: x.order_id + x.role, tid: +x.last_trade_id, ...(x.type === 'liquidation' && x.role === 'taker' ? { liquidation: { liquidatedUser: a }, user: a } : {}) }); });
    }
    return out.sort((p, q) => p.tid - q.tid);
  }
  /* 即時推送的逐筆成交 */
  const ltFill = (a, x) => {
    const id = ltId(a), ask = x.ask_account_id === id, maker = ask === x.is_maker_ask, g = maker ? 'maker' : 'taker', d = ask ? -1 : 1, sz = +x.size, px = +x.price, p0 = +x[g + '_position_size_before'] || 0, q = p0 * d < 0 ? Math.min(sz, Math.abs(p0)) : 0, avg = p0 ? Math.abs(+x[g + '_entry_quote_before'] / p0) : 0;
    return { coin: LM[x.market_id], px, sz, side: ask ? 'A' : 'B', time: x.timestamp, startPosition: p0, closedPnl: q && avg ? (px - avg) * q * Math.sign(p0) : 0, fee: +x.usd_amount * ((+x[g + '_fee'] || 0) + (+x['integrator_' + g + '_fee'] || 0)) / 1e6, oid: (ask ? x.ask_id_str : x.bid_id_str) + g, tid: x.trade_id };
  };
  const ltFillsOf = (a, T) => Object.values(T || {}).flat().filter(x => LM[x.market_id] && (x.ask_account_id === ltId(a) || x.bid_account_id === ltId(a))).map(x => ltFill(a, x)).sort((p, q) => p.tid - q.tid);
  /* 斷線後補查：往回讀到上次看過的那筆為止；接不到就標記 cut，由呼叫的人改用整段重讀 */
  async function ltSince(a, tid) {
    const T = []; let cursor = '', hit = !tid;
    for (let p = 0; p < 6 && !hit; p++) { const j = await lt('trades', { account_index: ltId(a), market_type: 'perp', sort_by: 'timestamp', sort_dir: 'desc', limit: 100, ...(cursor ? { cursor } : {}) }), t = j.trades || []; T.push(...t.filter(x => x.trade_id > tid)); cursor = j.next_cursor; hit = t.some(x => x.trade_id <= tid); if (!cursor || !t.length) break; }
    T.cut = !hit; return T;
  }
  const ltMerge = (L, P) => { const c = new Set(Object.keys(P || {}).map(i => LM[i])); return [...L.filter(p => !c.has(p.coin)), ...ltPos(P)]; };
  /* 含可當擔保品的代幣；用官方強平價反推核對過 */
  const ltMoney = x => +x.cross_asset_value || +x.collateral + x.positions.reduce((s, p) => s + +p.unrealized_pnl, 0);
  async function ltReal(a) {
    /* 第三欄是帳戶總值＝累計轉入 − 累計轉出 + 損益，跟官方 total_asset_value 對得上 */
    const now = Math.floor(Date.now() / 1e3), get = async (resolution, start, n) => ((await lt('pnl', { by: 'index', value: ltId(a), resolution, start_timestamp: start, end_timestamp: now, count_back: n })).pnl || []).map(x => [x.timestamp * 1e3, x.trade_pnl, x.inflow - x.outflow + x.trade_pnl]);
    const d = await get('1d', 0, 1000), h = await get('1h', now - 6 * 86400, 144), x = await ltAcc(a), all = h.length > 1 ? [...d.filter(p => p[0] < h[0][0]), ...h] : d, m = all.filter(p => p[0] >= (now - 31 * 86400) * 1e3);
    if (all.length < 2 || m.length < 2) return null;
    const val = L => L.map(p => [p[0], p[2]]), vm = val(m), va = val(all); if (d.length < 1000) all.unshift([d[0][0] - 864e5, 0]);
    return { m: { ...sum(m), a: vm }, all: { ...sum(all), a: va }, av: ltMoney(x) };
  }
  /* 用錢包地址找 Lighter 帳號；一個錢包可以有好幾個子帳號，取倉位最大的那個 */
  async function ltFind(addr) {
    let j; try { j = await lt('account', { by: 'l1_address', value: addr, active_only: true }); } catch (e) { if (/HTTP 4/.test(e.message)) return null; throw e; }
    const v = x => x.positions.reduce((s, p) => s + Math.abs(+p.position_value), 0), A = (j.accounts || []).sort((p, q) => v(q) - v(p) || q.collateral - p.collateral); return A.length ? { address: 'lt:' + A[0].index, n: A.length } : null;
  }
  /* 只收加密貨幣合約：主市場。名稱含冒號的是股票、指數、原物料等擴充市場 */
  const isPerp = c => !/^[@#]|[/:]/.test(c);
  function trades(all) {
    const by = {};
    all.filter(x => isPerp(x.coin)).forEach((x, i) => (by[x.coin] ??= []).push({ ...x, i }));
    const done = [], open = [];
    for (const [coin, list] of Object.entries(by)) {
      // 同一毫秒的多筆成交用 startPosition 串接順序
      list.sort((a, b) => a.time - b.time || a.i - b.i);
      const seq = []; let pos = null;
      for (let i = 0; i < list.length;) {
        let j = i; while (j < list.length && list[j].time === list[i].time) j++;
        const g = list.slice(i, j);
        while (g.length) {
          let k = pos == null ? 0 : g.findIndex(x => Math.abs(+x.startPosition - pos) <= Math.max(1e-9, Math.abs(pos) * 1e-7));
          if (k < 0) k = 0;
          const x = g.splice(k, 1)[0]; pos = +x.startPosition + (x.side === 'B' ? 1 : -1) * x.sz; seq.push(x);
        }
        i = j;
      }
      let t = null, expect = null;
      const start = (x, side, whole) => t = { coin, side, whole, t0: x.time, inSz: 0, inVal: 0, outSz: 0, outVal: 0, gross: 0, fee: 0, max: 0, liq: false, m: [], al: 0, ah: 0, li: x.time };
      const close = x => { t.t1 = x.time; done.push(t); t = null; };
      for (const x of seq) {
        const p0 = +x.startPosition, px = +x.px, sz = +x.sz, d = x.side === 'B' ? 1 : -1, eps = sz * 1e-6 + 1e-12;
        let p1 = p0 + d * sz; if (Math.abs(p1) < eps) p1 = 0;
        if (t && expect != null && Math.abs(p0 - expect) > Math.max(eps, Math.abs(p0) * 1e-6)) t.whole = false;      // 中間有缺漏
        if (Math.abs(p0) < eps) start(x, d, true); else if (!t) start(x, Math.sign(p0), false);                      // 紀錄開始前就有的倉
        const mark = (o, q) => { const l = o.m.at(-1); if (l && l[1] === d && x.time - l[0] < 60000) { l[2] = (l[2] * l[3] + px * q) / (l[3] + q); l[3] += q; } else o.m.push([x.time, d, px, q]); };
        const cost = +x.fee || 0, flip = p0 * p1 < 0;
        if (d === t.side) { if (Math.abs(p0) > eps && t.inSz && x.time - t.li > 3e5) (px - t.avg) * d < 0 ? t.al++ : t.ah++; t.li = x.time; t.avg = Math.abs(p0) > eps && t.inSz ? (t.avg * Math.abs(p0) + px * sz) / Math.abs(p1) : px; t.inSz += sz; t.inVal += sz * px; t.fee += cost; mark(t, sz); }
        else {
          const q = Math.min(sz, Math.abs(p0)); t.outSz += q; t.outVal += q * px; t.gross += +x.closedPnl; t.fee += cost * q / sz; mark(t, q);
          if (x.liquidation && x.liquidation.liquidatedUser?.toLowerCase() === x.user) t.liq = true;
          /* 反手後剩下的倉位和價位都是已知的，所以新的一單是完整的 */
          if (flip) { close(x); start(x, d, true); const r = sz - q; t.avg = px; t.inSz = r; t.inVal = r * px; t.fee = cost * r / sz; mark(t, r); }
        }
        t.max = Math.max(t.max, Math.abs(p1) * px); expect = p1;
        if (p1 === 0) close(x);
      }
      if (t) { t.t1 = null; open.push(t); }
    }
    /* 進出場太零碎時，把時間相近的同方向成交合併，最多約 150 個點 */
    const thin = t => { let m = t.m, w = 6e4; while (m.length > 150 && w < 864e5) { w *= 3; const o = []; for (const x of m) { const l = o.at(-1); if (l && l[1] === x[1] && x[0] - l[0] < w) { l[2] = (l[2] * l[3] + x[2] * x[3]) / (l[3] + x[3]); l[3] += x[3]; } else o.push([...x]); } m = o; } return m.map(x => [x[0], x[1], +x[2].toPrecision(7), +x[3].toPrecision(7)]); };
    const fin = t => ({ coin: t.coin, side: t.side, t0: t.t0, t1: t.t1, in: t.inSz ? t.inVal / t.inSz : null, out: t.outSz ? t.outVal / t.outSz : null, max: t.max, pnl: t.gross - t.fee, fee: t.fee, liq: t.liq, whole: t.whole, al: t.al, ah: t.ah, m: thin(t) });
    return { done: done.map(fin).sort((a, b) => a.t1 - b.t1), open: open.map(fin) };
  }
  const BUCKETS = [['10 分鐘內', 6e5], ['10 分鐘到 6 小時', 216e5], ['6 小時到 3 天', 2592e5], ['3 天以上', Infinity]];
  function stats(list) {
    const s = { n: list.length, pnl: 0, fee: 0, win: 0, winSum: 0, lossSum: 0, loss: 0, liq: 0, hold: 0, dd: 0, best: null, worst: null, coins: {}, long: { n: 0, pnl: 0 }, short: { n: 0, pnl: 0 }, buckets: BUCKETS.map(([k]) => ({ k, n: 0, pnl: 0 })) };
    let top = 0;
    for (const t of list) {
      s.pnl += t.pnl; s.fee += t.fee; if (t.liq) s.liq++;
      if (t.pnl > 0) { s.win++; s.winSum += t.pnl; } else { s.loss++; s.lossSum -= t.pnl; }
      top = Math.max(top, s.pnl); s.dd = Math.max(s.dd, top - s.pnl);
      const h = t.t1 - t.t0, b = s.buckets[BUCKETS.findIndex(([, m]) => h <= m)]; b.n++; b.pnl += t.pnl;
      const c = s.coins[t.coin] ??= { n: 0, pnl: 0 }; c.n++; c.pnl += t.pnl;
      const d = t.side > 0 ? s.long : s.short; d.n++; d.pnl += t.pnl;
      if (!s.best || t.pnl > s.best.pnl) s.best = t; if (!s.worst || t.pnl < s.worst.pnl) s.worst = t;
    }
    const hs = list.map(t => t.t1 - t.t0).sort((a, b) => a - b); s.hold = hs[hs.length >> 1] || 0;
    s.rate = s.n ? s.win / s.n : 0; s.rr = s.win && s.loss && s.lossSum ? (s.winSum / s.win) / (s.lossSum / s.loss) : null;
    return s;
  }
  /* K 線：依持倉長短選週期；較舊的小週期官方已不提供，就往上換 */
  const IV = [['1m', 6e4], ['3m', 18e4], ['5m', 3e5], ['15m', 9e5], ['30m', 18e5], ['1h', 36e5], ['2h', 72e5], ['4h', 144e5], ['8h', 288e5], ['1d', 864e5]];
  async function candles(t, per = 90) {
    const end = t.t1 || Date.now(), h = Math.max(end - t.t0, 6e4);
    for (let i = Math.max(0, IV.findIndex(([, ms]) => h / ms <= per)); i < IV.length; i++) {
      const [iv, ms] = IV[i], pad = Math.max(24 * ms, h * .3), a = t.t0 - pad, b = Math.min(Date.now(), end + pad);
      if ((Date.now() - a) / ms > 4900) continue;
      const r = await info({ type: 'candleSnapshot', req: { coin: t.coin, interval: iv, startTime: Math.floor(a), endTime: Math.floor(b) } });
      if (Array.isArray(r) && r.length > 8) return { iv, ms, k: r.map(x => [x.t, +x.o, +x.h, +x.l, +x.c]) };
    }
    return null;
  }
  async function positions(user) {
    if (isLt(user)) { const x = await ltAcc(user); return { all: true, list: ltPos(x.positions), eq: { v: ltMoney(x), m: 'l' } }; }
    const [s, sp] = await Promise.all([info({ type: 'clearinghouseState', user }), info({ type: 'spotClearinghouseState', user }).catch(() => null)]);
    return { all: true, list: parsePos(s).list, eq: sp && money(sp, [s]) };
  }
  /* 真正拿來撐倉位的錢。多數大戶用「統一帳戶」，保證金放在現貨那邊的 USDC，合約帳戶的數字只是其中一小部分；用官方強平價反推核對過。
     u＝統一帳戶（USDC 總額）、p＝組合保證金（官方認列的抵押額）、d＝一般帳戶（合約帳戶淨值）、l＝Lighter */
  const money = (sp, S) => {
    const av = sp.tokenToAvailableAfterMaintenance?.find(x => x[0] === 0);
    if (!av) return { v: +S[0].marginSummary.accountValue, m: 'd' };
    if (sp.portfolioMarginEnabled) return { v: +av[1] + S.reduce((t, s) => t + +s.crossMaintenanceMarginUsed, 0), m: 'p' };
    return { v: +(sp.balances.find(b => b.token === 0)?.total || 0), m: 'u' };
  };
  /* 提走：離開交易所的 USDC（提到鏈上錢包）。跟別的錢包之間轉入轉出另外算，不當成提走或存入；自己現貨、合約之間互轉不算 */
  const CORE = '0x2000000000000000000000000000000000000000', GATE = ['0x6b9e773128f453f5c2c60935ee2de2cbc5390a24', CORE];
  async function outs(user) {
    if (isLt(user)) {
      const l1 = (await ltAcc(user)).l1_address, page = async (path, key, more) => {
        const L = []; let cursor = ''; L.cut = false;
        for (let p = 0; ; p++) {
          if (p === 14) { L.cut = true; break; }
          const j = await lt(path, { account_index: ltId(user), ...more, ...(cursor ? { cursor } : {}) }), W = j[key] || [];
          for (const x of W) if (x.asset_id === 3 && !/fail|cancel|reject/i.test(x.status)) L.push([x.timestamp, +x.amount]);
          if (!W.length || !j.cursor || j.cursor === cursor) break; cursor = j.cursor;
        }
        return L.sort((a, b) => a[0] - b[0]);
      };
      const out = await page('withdraw/history', 'withdraws'), dep = await page('deposit/history', 'deposits', { l1_address: l1 }).catch(() => null);
      return { out, in: dep, moved: [], got: [], cut: out.cut, icut: !!dep?.cut };
    }
    const seen = new Set(), o = { out: [], in: [], moved: [], got: [], cut: false }; let from = 0;
    for (let p = 0; ; p++) {
      if (p === 10) { o.cut = true; break; }
      const L = await info({ type: 'userNonFundingLedgerUpdates', user, startTime: from }); let n = 0;
      for (const x of L) {
        const d = x.delta, k = x.time + x.hash + JSON.stringify(d); if (seen.has(k)) continue; seen.add(k); n++;
        const a = d.user?.toLowerCase(), b = d.destination?.toLowerCase(), v = +(d.usdc ?? d.usdcValue ?? d.amount ?? 0), usd = (d.token ?? 'USDC') === 'USDC';
        if (d.type === 'withdraw') o.out.push([x.time, v]); else if (d.type === 'deposit') o.in.push([x.time, v]);
        else if (usd && b && a !== b && ['send', 'spotTransfer', 'internalTransfer', 'subAccountTransfer'].includes(d.type)) { if (a === user) { if (b === CORE) o.out.push([x.time, v]); else o.moved.push([x.time, v]); } else if (GATE.includes(a)) o.in.push([x.time, v]); else if (b === user) o.got.push([x.time, v]); }
      }
      if (L.length < 500 || !n) break; from = Math.max(...L.map(x => x.time)); await sleep(250);
    }
    o.out.sort((a, b) => a[0] - b[0]); return o;
  }
  const parsePos = s => ({ value: +s.marginSummary.accountValue, list: s.assetPositions.map(({ position: p }) => ({ coin: p.coin, szi: +p.szi, in: +p.entryPx, val: +p.positionValue, pnl: +p.unrealizedPnl, lev: p.leverage.value, liq: p.liquidationPx ? +p.liquidationPx : null, fund: -p.cumFunding.sinceOpen })) });
  /* 官方帳戶損益曲線：含未平倉、資金費率、手續費與所有子市場。全期取樣稀疏，尾段換成月／週／日的較密資料 */
  const drop = h => { let pk = h[0], best = { v: 0, a: h[0], b: h[0] }; for (const x of h) { if (x[1] > pk[1]) pk = x; if (pk[1] - x[1] > best.v) best = { v: pk[1] - x[1], a: pk, b: x }; } return best; };
  const sum = h => ({ h, pnl: h.at(-1)[1] - h[0][1], dd: drop(h), off: Math.max(...h.map(x => x[1])) - h.at(-1)[1] });
  async function real(user) {
    if (isLt(user)) return ltReal(user);
    const p = Object.fromEntries(await info({ type: 'portfolio', user })), of = k => (p[k]?.pnlHistory || []).map(([t, v]) => [t, +v]);
    const join = (h, ks) => { for (const k of ks) { const s = of(k); if (s.length < 2 || !h.length) continue; const d = h.at(-1)[1] - s.at(-1)[1]; h = [...h.filter(x => x[0] < s[0][0]), ...s.map(([t, v]) => [t, v + d])]; } return h; };
    const m = join(of('perpMonth'), ['perpWeek', 'perpDay']), all = join(of('perpAllTime'), ['perpMonth', 'perpWeek', 'perpDay']);
    /* 官方統計的整個帳戶總值，含現貨、質押、金庫 */
    const vh = k => (p[k]?.accountValueHistory || []).map(([t, v]) => [t, +v]), tail = (h, ks) => { for (const k of ks) { const s = vh(k); if (s.length > 1 && h.length) h = [...h.filter(x => x[0] < s[0][0]), ...s]; } return h; };
    const av = +(p.perpDay?.accountValueHistory?.at(-1)?.[1] ?? p.perpAllTime?.accountValueHistory?.at(-1)?.[1] ?? 0);
    return m.length > 1 && all.length > 1 ? { m: { ...sum(m), a: tail(vh('month'), ['week', 'day']) }, all: { ...sum(all), a: tail(vh('allTime'), ['month', 'week', 'day']) }, av } : null;
  }
  const api = { money, outs, isLt, ltWait, ltPos, ltMerge, ltFillsOf, ltSince, ltFind, real, drop, isPerp, dexs: () => [''], parsePos, info, fills, trades, stats, candles, positions, sleep };
  if (typeof module !== 'undefined') module.exports = api; else root.Whale = api;
})(this);
