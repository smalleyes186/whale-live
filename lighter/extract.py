"""從 AWS 公開資料集抽出指定帳號的 Lighter 成交，只下載需要的欄位
  python extract.py new           從資料夾裡最新一天的隔天，補到官方已公布的最後一天
  python extract.py <第幾路> <共幾路> <幾天>   一次抽很多天（可以分幾路同時跑）"""
import sys,os,json,time,datetime
import pyarrow.parquet as pq,pyarrow.fs as fs,urllib.request,urllib.error,io
# 用 HTTP 分段讀取，只拿需要的欄位
class R(io.RawIOBase):
  def __init__(s,u):s.u=u;s.p=0;s.got=0;r=urllib.request.urlopen(urllib.request.Request(u,method='HEAD'),timeout=20);s.n=int(r.headers['Content-Length'])
  def seekable(s):return True
  def readable(s):return True
  def tell(s):return s.p
  def seek(s,o,w=0):s.p=o if w==0 else s.p+o if w==1 else s.n+o;return s.p
  def read(s,k=-1):
    if k<0:k=s.n-s.p
    if k<=0:return b''
    for i in range(4):
      try:b=urllib.request.urlopen(urllib.request.Request(s.u,headers={'Range':f'bytes={s.p}-{s.p+k-1}'}),timeout=40).read();break
      except Exception:
        if i==3:raise
    s.p+=len(b);s.got+=len(b);return b
  def readinto(s,b):d=s.read(len(b));b[:len(d)]=d;return len(d)
import pyarrow.parquet as pq,pyarrow as pa,pyarrow.compute as pc
IDS=pa.array(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'ids.json'))),pa.int64());DIR=os.environ['LT_DAYS']
C=['id','size','price','usdc_amount','ask_id','bid_id','timestamp','market_id','trade_type','is_maker_ask','maker_fee','taker_fee','taker_position_size_before','maker_position_size_before','ask_account_pnl','bid_account_pnl','integrator_maker_fee','integrator_taker_fee']
class Half(Exception):pass
def day(d):
  o=f'{DIR}/{d}.parquet'
  if os.path.exists(o):return
  f=R(f"https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/lighter/core/mainnet/trades/date={d}/trades.parquet");p=pq.ParquetFile(f,pre_buffer=False);out=[]
  # 官方檔案要涵蓋整天（全市場每秒都有成交），只公布一半的先不收
  k=p.schema_arrow.names.index('timestamp');s=[p.metadata.row_group(g).column(k).statistics for g in range(p.metadata.num_row_groups)];t0=int(datetime.datetime.fromisoformat(d+'T00:00:00+00:00').timestamp()*1000)
  if not s or min(x.min for x in s)>t0+6e5 or max(x.max for x in s)<t0+864e5-6e5:raise Half()
  for g in range(p.metadata.num_row_groups):
    a=p.read_row_group(g,columns=['ask_account_id','bid_account_id']);m=pc.or_(pc.is_in(a['ask_account_id'],IDS),pc.is_in(a['bid_account_id'],IDS))
    if not pc.any(m).as_py():continue
    t=p.read_row_group(g,columns=C).filter(m);b=a.filter(m)
    for c in('ask_account_id','bid_account_id'):t=t.append_column(c,b[c])
    out.append(t)
  t=pa.concat_tables(out).sort_by('id') if out else pa.table({'id':pa.array([],pa.int64())});pq.write_table(t,o+'.tmp',compression='zstd',compression_level=19);os.replace(o+'.tmp',o);return t.num_rows,f.got>>20
T0=time.time();e=datetime.datetime.now(datetime.timezone.utc).date()-datetime.timedelta(days=1);one=datetime.timedelta(days=1)
if sys.argv[1:]==['new']:
  have=sorted(x[:10] for x in os.listdir(DIR) if x.endswith('.parquet'))
  if not have:sys.exit('資料夾是空的，請先用另一種用法抽歷史')
  d=datetime.date.fromisoformat(have[-1])+one
  # 晚一兩天是正常的；落後 3 天以上就當成失敗，GitHub 才會提醒
  def wait(m):late=(e-d).days+1;print(d,m);sys.exit(f'已經落後 {late} 天，請檢查官方資料' if late>=3 else 0)
  while d<=e:
    for i in range(4):
      try:print(d,day(str(d)),f'{time.time()-T0:.0f}s',flush=True);break
      except urllib.error.HTTPError as x:
        if x.code in(403,404):wait('官方還沒公布')
        err=x
      except Half:wait('官方檔案還不完整，下次再抓')
      except Exception as x:err=x
      print(d,'失敗，重試',repr(err)[:150],flush=True);time.sleep(20*(i+1))
    else:sys.exit(f'{d} 讀不到')
    d+=one
else:
  k,n,N=map(int,sys.argv[1:4])
  for i in range(k,N,n):
    d=str(e-datetime.timedelta(days=i))
    try:print(d,day(d),f'{time.time()-T0:.0f}s',flush=True)
    except Exception as x:print(d,'失敗',repr(x)[:150],flush=True)
