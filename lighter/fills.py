"""AWS 公開資料 → 每位大戶的成交清單（格式同 Hyperliquid）：LT_DAYS=<每日檔資料夾> LT_OUT=<輸出資料夾> python fills.py <帳號…>"""
import sys,os,json,glob,datetime
import pyarrow.parquet as pq,pyarrow as pa,pyarrow.compute as pc
D=os.environ['LT_DAYS'];O=os.environ.get('LT_OUT',D);here=os.path.dirname(os.path.abspath(__file__));M=json.load(open(here+'/markets.json'))  # 編號 → [幣名,數量小數位,價格小數位]
days=sorted(glob.glob(D+'/*.parquet'));names=[os.path.basename(x)[:10] for x in days]
# 一定要連續：從最新一天往回，遇到缺天就停
i=len(names)-1
while i>0 and (datetime.date.fromisoformat(names[i])-datetime.date.fromisoformat(names[i-1])).days==1:i-=1
if i and os.environ.get('LT_STRICT'):sys.exit(f'缺少 {names[i]} 前一天的資料，不更新，以免歷史變短')
days=days[i:];print('使用',names[i],'到',names[-1],len(days),'天')
T=pa.concat_tables([t for t in(pq.read_table(x) for x in days) if t.num_rows])
for a in map(int,sys.argv[1:]):
    t=T.filter(pc.or_(pc.equal(T['ask_account_id'],a),pc.equal(T['bid_account_id'],a))).sort_by('id').to_pylist();out=[];lid=t[-1]['id'] if t else 0
    for x in t:
        m=M.get(str(x['market_id']))
        if not m or x['ask_account_id']==x['bid_account_id']:continue
        ask=x['ask_account_id']==a;g='maker' if ask==x['is_maker_ask'] else 'taker';s=10**m[1]
        out.append([m[0],x['price']/10**m[2],x['size']/s,'A' if ask else 'B',x['timestamp'],x[g+'_position_size_before']/s,((x['ask_account_pnl'] if ask else x['bid_account_pnl']) or 0)/1e6,x['usdc_amount']/1e6*((x[g+'_fee'] or 0)+(x['integrator_'+g+'_fee'] or 0))/1e6,str(x['ask_id'] if ask else x['bid_id'])+g,x['id']])
    # 每筆的「成交前倉位」要接得上前一筆；接不上代表官方檔案缺了一段
    pos={};end=int(datetime.datetime.fromisoformat(names[-1]+'T00:00:00+00:00').timestamp()*1000)
    for c,_,q,s,tm,p0,*_r in out:
        if c in pos and abs(pos[c]-p0)>1e-6*max(q,abs(p0))+1e-9:
            print(a,c,'倉位接不上',datetime.datetime.fromtimestamp(tm/1000,datetime.timezone.utc),pos[c],'→',p0)
            # 最近 3 天的先停手等官方補檔；更早的照收，網頁會把那一單標成紀錄不完整
            if os.environ.get('LT_STRICT') and tm>end-2*864e5:print('最近的資料有缺，先不更新');sys.exit(3)
        pos[c]=p0+(q if s=='B' else -q)
    json.dump({'from':names[i],'to':names[-1],'lid':lid,'f':out},open(f'{O}/lt-{a}.json','w'));print(a,len(out),'筆')
