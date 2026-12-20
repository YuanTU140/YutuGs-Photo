import json,os,re,sqlite3,uuid
from pathlib import Path
from datetime import datetime,timezone
from typing import Optional
import httpx
from fastapi import FastAPI,File,Form,HTTPException,UploadFile
from fastapi.middleware.cors import CORSMiddleware
ROOT=Path(__file__).resolve().parent;DB=Path(os.getenv("YUTUGS_AUDIT_DB",str(ROOT/"audit.db")));LIMIT=int(os.getenv("YUTUGS_AUDIT_MAX_MB","30"))*1024*1024
app=FastAPI(title="YutuGs Packaging Audit API",version="0.2.0")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:1420","http://tauri.localhost","https://tauri.localhost"],allow_methods=["GET","POST"],allow_headers=["*"])
def db():
 c=sqlite3.connect(DB);c.row_factory=sqlite3.Row;c.executescript("""CREATE TABLE IF NOT EXISTS audit_reports(id TEXT PRIMARY KEY,created_at TEXT,category TEXT,filename TEXT,ocr_text TEXT,result_json TEXT);CREATE TABLE IF NOT EXISTS legal_sources(id TEXT PRIMARY KEY,title TEXT,issuer TEXT,document_no TEXT,category_json TEXT,url TEXT,effective_from TEXT,status TEXT,notes TEXT,verified_at TEXT);CREATE TABLE IF NOT EXISTS audit_rules(id TEXT PRIMARY KEY,category TEXT,title TEXT,pattern TEXT,detail TEXT,basis TEXT,suggestion TEXT,level TEXT,active INTEGER DEFAULT 1);CREATE TABLE IF NOT EXISTS external_checks(id TEXT PRIMARY KEY,created_at TEXT,kind TEXT,query TEXT,status TEXT,result_json TEXT);""");c.commit();return c
def seed():
 c=db()
 for s in json.loads((ROOT/"data/legal_sources.json").read_text("utf-8")):c.execute("INSERT OR IGNORE INTO legal_sources VALUES(?,?,?,?,?,?,?,?,?,?)",(s["id"],s["title"],s["issuer"],s["document_no"],json.dumps(s["category"],ensure_ascii=False),s["url"],s.get("effective_from"),s["status"],s["notes"],None))
 for r in json.loads((ROOT/"data/audit_rules.json").read_text("utf-8")):c.execute("INSERT OR IGNORE INTO audit_rules(id,category,title,pattern,detail,basis,suggestion,level) VALUES(?,?,?,?,?,?,?,?)",(r["id"],r["category"],r["title"],r["pattern"],r["detail"],r["basis"],r["suggestion"],r["level"]))
 c.commit();c.close()
@app.on_event("startup")
def startup():seed()
def getall(sql,args=()):
 c=db()
 try:return [dict(x) for x in c.execute(sql,args)]
 finally:c.close()
def rules(text,cat):
 aliases={"肥料包装":"肥料","农药包装":"农药","药肥包装":"药肥","食品包装":"食品","宠物饲料包装":"宠物饲料","种子包装":"种子","进出口包装":"进出口"}
 cat=aliases.get(cat,cat)
 out=[]
 for r in getall("SELECT * FROM audit_rules WHERE active=1 AND category IN (?, '通用')",(cat,)):
  terms=[x for x in r["pattern"].split("|") if x and x.lower() in text.lower()]
  if terms:out.append({"rule_id":r["id"],"level":r["level"],"title":r["title"],"detail":r["detail"]+" 命中："+", ".join(terms),"basis":r["basis"],"suggestion":r["suggestion"],"status":"待核验","evidence":{"matched_terms":terms}})
 return out
OCR=None
async def ocr(data):
 try:
  from paddleocr import PaddleOCR
  global OCR
  if OCR is None:OCR=PaddleOCR(use_angle_cls=True,lang="ch")
  import tempfile
  with tempfile.NamedTemporaryFile(suffix=".png",delete=False) as f:f.write(data);p=f.name
  try:return "\n".join(str(x[1][0]) for page in (OCR.ocr(p,cls=True) or []) for x in (page or []) if x and x[1])
  finally:Path(p).unlink(missing_ok=True)
 except ImportError:raise HTTPException(503,"未安装PaddleOCR，请安装requirements-ocr.txt。")
 except Exception as e:raise HTTPException(500,f"OCR识别失败：{e}")
def classify(t):
 for n,p in [("农药包装","农药登记证|有效成分|农药"),("种子包装","种子|发芽率|品种名称"),("宠物饲料包装","宠物饲料|成分分析保证值"),("食品包装","配料表|营养成分表|食品生产许可证"),("肥料包装","总养分|大量元素|有机质|肥料")]:
  if re.search(p,t):return n
 return "待人工分类"
async def llm(t,cat,findings):
 ep=os.getenv("YUTUGS_LLM_ENDPOINT","").strip();key=os.getenv("YUTUGS_LLM_API_KEY","").strip();model=os.getenv("YUTUGS_LLM_MODEL","")
 if not(ep and key and model):return findings
 prompt={"category":cat,"ocr_text":t,"rule_findings":findings,"instruction":"仅输出JSON {findings:[{level,title,detail,basis,suggestion,status}]}。不可编造法规、查询或处罚结论，不确定标记待核验。"}
 async with httpx.AsyncClient(timeout=90) as h:
  r=await h.post(ep.rstrip("/")+"/chat/completions",headers={"Authorization":"Bearer "+key},json={"model":model,"temperature":0.1,"messages":[{"role":"system","content":"包装合规预审助手；区分图像证据、规则命中和法律结论。"},{"role":"user","content":json.dumps(prompt,ensure_ascii=False)}]});r.raise_for_status();raw=r.json()["choices"][0]["message"]["content"]
 try:return json.loads(re.sub(r"^\s*```(?:json)?|\s*```$","",raw.strip(),flags=re.I)).get("findings",findings)
 except:return findings
@app.get("/health")
def health():return {"ok":True,"version":"0.2.0","legal_sources":len(getall("SELECT id FROM legal_sources")),"active_rules":len(getall("SELECT id FROM audit_rules WHERE active=1")),"ocr":"PaddleOCR optional","llm_configured":bool(os.getenv("YUTUGS_LLM_ENDPOINT") and os.getenv("YUTUGS_LLM_API_KEY") and os.getenv("YUTUGS_LLM_MODEL"))}
@app.get("/v1/legal-sources")
def legal_sources(category:Optional[str]=None):
 x=getall("SELECT * FROM legal_sources ORDER BY effective_from DESC")
 if category:x=[s for s in x if category in json.loads(s["category_json"]) or "通用" in json.loads(s["category_json"])]
 return {"count":len(x),"items":x}
@app.get("/v1/rules")
def rule_list(category:Optional[str]=None):return {"items":getall("SELECT * FROM audit_rules WHERE active=1"+(" AND category IN (?, '通用')" if category else ""),((category,) if category else ()))}
@app.get("/v1/integrations")
def integrations():return {"agri_check":{"url":"https://cha.191.cn/home/search/","mode":"official_web_handoff","api_configured":False,"note":"未发现可核实公开API；不绕过登录/验证码。"},"company_credit":{"mode":"authorized_provider_api","configured":bool(os.getenv("YUTUGS_COMPANY_API_URL") and os.getenv("YUTUGS_COMPANY_API_KEY")),"provider":os.getenv("YUTUGS_COMPANY_PROVIDER","未配置")},"trademark":{"url":"https://sbj.cnipa.gov.cn/sbj/sbcx/","mode":"official_manual_handoff"}}
@app.post("/v1/external-check")
async def external_check(kind:str=Form(...),query:str=Form(...)):
 if not query.strip():raise HTTPException(400,"查询内容不能为空")
 result={"kind":kind,"query":query,"status":"manual_verification_required","message":"","url":None}
 if kind in ("fertilizer_registration","pesticide_registration","seed_registration"):result.update({"provider":"农查查","url":"https://cha.191.cn/home/search/","message":"请在农查查官方页面完成查询；本程序未获得其公开API授权，不伪造查询结果。"})
 elif kind=="trademark":result.update({"provider":"国家知识产权局","url":"https://sbj.cnipa.gov.cn/sbj/sbcx/","message":"请人工核验权利人、类别、商标状态、指定商品服务及近似商标。"})
 elif kind=="company":
  ep=os.getenv("YUTUGS_COMPANY_API_URL","").strip();key=os.getenv("YUTUGS_COMPANY_API_KEY","").strip()
  if ep and key:
   async with httpx.AsyncClient(timeout=30) as h:r=await h.get(ep,params={"keyword":query},headers={"Authorization":"Bearer "+key});r.raise_for_status();result.update({"status":"provider_response_unreviewed","data":r.json(),"provider":os.getenv("YUTUGS_COMPANY_PROVIDER","configured")})
  else:result["message"]="未配置授权企业信息API。配置YUTUGS_COMPANY_API_URL、YUTUGS_COMPANY_API_KEY后启用；也可在国家企业信用信息公示系统人工核验。"
 else:raise HTTPException(400,"未知查询类型")
 c=db();c.execute("INSERT INTO external_checks VALUES(?,?,?,?,?,?)",(str(uuid.uuid4()),datetime.now(timezone.utc).isoformat(),kind,query,result["status"],json.dumps(result,ensure_ascii=False)));c.commit();c.close();return result
@app.post("/v1/legal-sources")
def add_source(x:dict):
 for k in ("title","issuer","document_no","url","status","notes"):
  if not x.get(k):raise HTTPException(400,"缺少字段："+k)
 sid="SRC-"+uuid.uuid4().hex;c=db();c.execute("INSERT INTO legal_sources VALUES(?,?,?,?,?,?,?,?,?,?)",(sid,x["title"],x["issuer"],x["document_no"],json.dumps(x.get("category",["通用"]),ensure_ascii=False),x["url"],x.get("effective_from"),x["status"],x["notes"],datetime.now(timezone.utc).isoformat()));c.commit();c.close();return {"id":sid,"saved":True}
@app.post("/v1/audit")
async def audit(image:UploadFile=File(...),category:str=Form("自动识别"),market:str=Form("中国大陆")):
 data=await image.read()
 if len(data)>LIMIT:raise HTTPException(413,"图片超出大小限制")
 if not(image.content_type or "").startswith("image/"):raise HTTPException(400,"仅支持图片")
 t=await ocr(data);cat=classify(t) if category=="自动识别" else category;f=await llm(t,cat,rules(t,cat))
 if market!="中国大陆":f.append({"level":"info","title":"目的市场规则待加载","detail":market+"的法规库尚未配置。","basis":"目的市场现行法律法规","suggestion":"加载官方法规并由当地合规人员复核。","status":"待核验"})
 limitations=["规则集是初步规则，不是完整法规/标准全文；尚未逐条收录所有强制条款、地方规则、例外及处罚条款。","农查查目前仅网页跳转，未配置授权API；企业查询需合法授权供应商；商标查询需CNIPA人工核验。","OCR不能证明真实成分、检测质量、登记资质、授权或二维码后台数据。","未命中规则不代表合规；处罚须依据现行法律和执法机关认定。"]
 payload={"category":cat,"market":market,"ocr_text":t,"findings":f,"status":"发现待核验事项" if f else "未发现规则命中（不代表合规）","limitations":limitations}
 c=db();c.execute("INSERT INTO audit_reports VALUES(?,?,?,?,?,?)",(str(uuid.uuid4()),datetime.now(timezone.utc).isoformat(),cat,image.filename or "",t,json.dumps(payload,ensure_ascii=False)));c.commit();c.close();return payload
