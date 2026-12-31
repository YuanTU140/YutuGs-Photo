import json,os,re,sqlite3,uuid
from pathlib import Path
from datetime import datetime,timezone
from typing import Optional
import httpx
from fastapi import FastAPI,File,Form,HTTPException,UploadFile
from fastapi.middleware.cors import CORSMiddleware
ROOT=Path(__file__).resolve().parent;DB=Path(os.getenv("YUTUGS_AUDIT_DB",str(ROOT/"audit.db")));LIMIT=int(os.getenv("YUTUGS_AUDIT_MAX_MB","30"))*1024*1024
app=FastAPI(title="YutuGs Packaging Audit API",version="0.2.0")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:1420","http://tauri.localhost","https://tauri.localhost"],allow_methods=["GET","POST","DELETE"],allow_headers=["*"])
def db():
 c=sqlite3.connect(DB);c.row_factory=sqlite3.Row;c.executescript("""CREATE TABLE IF NOT EXISTS audit_reports(id TEXT PRIMARY KEY,created_at TEXT,category TEXT,filename TEXT,ocr_text TEXT,result_json TEXT);CREATE TABLE IF NOT EXISTS legal_sources(id TEXT PRIMARY KEY,title TEXT,issuer TEXT,document_no TEXT,category_json TEXT,url TEXT,effective_from TEXT,status TEXT,notes TEXT,verified_at TEXT,source_type TEXT DEFAULT 'law_or_standard',standard_type TEXT DEFAULT 'unknown',effective_to TEXT,verification_level TEXT DEFAULT 'metadata_only',clauses_json TEXT DEFAULT '[]',supersedes TEXT,market TEXT DEFAULT '中国大陆',published_at TEXT,document_version TEXT,legal_status TEXT DEFAULT 'unknown',full_text_status TEXT DEFAULT 'not_collected',full_text TEXT,scope_json TEXT DEFAULT '[]',exceptions_json TEXT DEFAULT '[]',official_source INTEGER DEFAULT 0,source_checked_at TEXT,source_sha256 TEXT);CREATE TABLE IF NOT EXISTS audit_rules(id TEXT PRIMARY KEY,category TEXT,title TEXT,pattern TEXT,detail TEXT,basis TEXT,suggestion TEXT,level TEXT,active INTEGER DEFAULT 1,decision_type TEXT DEFAULT 'risk_trigger',source_ids_json TEXT DEFAULT '[]',evidence_required TEXT DEFAULT '',check_method TEXT DEFAULT 'ocr_keyword_review');CREATE TABLE IF NOT EXISTS external_checks(id TEXT PRIMARY KEY,created_at TEXT,kind TEXT,query TEXT,status TEXT,result_json TEXT);CREATE TABLE IF NOT EXISTS translation_glossary(id TEXT PRIMARY KEY,source_text TEXT,target_text TEXT,source_lang TEXT,target_lang TEXT,category TEXT,updated_at TEXT);CREATE TABLE IF NOT EXISTS translation_history(id TEXT PRIMARY KEY,created_at TEXT,source_text TEXT,translated_text TEXT,source_lang TEXT,target_lang TEXT,model_id TEXT);CREATE TABLE IF NOT EXISTS ai_model_configs(id TEXT PRIMARY KEY,name TEXT,provider TEXT,endpoint TEXT,model TEXT,api_key_env TEXT,enabled INTEGER DEFAULT 1,created_at TEXT);""")
 migrations={"legal_sources":{"source_type":"TEXT DEFAULT 'law_or_standard'","standard_type":"TEXT DEFAULT 'unknown'","effective_to":"TEXT","verification_level":"TEXT DEFAULT 'metadata_only'","clauses_json":"TEXT DEFAULT '[]'","supersedes":"TEXT","market":"TEXT DEFAULT '中国大陆'","published_at":"TEXT","document_version":"TEXT","legal_status":"TEXT DEFAULT 'unknown'","full_text_status":"TEXT DEFAULT 'not_collected'","full_text":"TEXT","scope_json":"TEXT DEFAULT '[]'","exceptions_json":"TEXT DEFAULT '[]'","official_source":"INTEGER DEFAULT 0","source_checked_at":"TEXT","source_sha256":"TEXT"},"audit_rules":{"decision_type":"TEXT DEFAULT 'risk_trigger'","source_ids_json":"TEXT DEFAULT '[]'","evidence_required":"TEXT DEFAULT ''","check_method":"TEXT DEFAULT 'ocr_keyword_review'"}}
 for table,columns in migrations.items():
  existing={row["name"] for row in c.execute("PRAGMA table_info("+table+")")}
  for name,definition in columns.items():
   if name not in existing:c.execute("ALTER TABLE "+table+" ADD COLUMN "+name+" "+definition)
 c.commit();return c
def seed():
 c=db()
 for s in json.loads((ROOT/"data/legal_sources.json").read_text("utf-8")):
  c.execute("INSERT INTO legal_sources(id,title,issuer,document_no,category_json,url,effective_from,status,notes,verified_at,source_type,standard_type,effective_to,verification_level,clauses_json,supersedes,market,published_at,document_version,legal_status,full_text_status,full_text,scope_json,exceptions_json,official_source,source_checked_at,source_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET published_at=COALESCE(legal_sources.published_at,excluded.published_at),document_version=COALESCE(legal_sources.document_version,excluded.document_version),legal_status=CASE WHEN legal_sources.legal_status='unknown' THEN excluded.legal_status ELSE legal_sources.legal_status END,full_text_status=CASE WHEN legal_sources.full_text_status='not_collected' THEN excluded.full_text_status ELSE legal_sources.full_text_status END,scope_json=CASE WHEN legal_sources.scope_json='[]' THEN excluded.scope_json ELSE legal_sources.scope_json END,exceptions_json=CASE WHEN legal_sources.exceptions_json='[]' THEN excluded.exceptions_json ELSE legal_sources.exceptions_json END,official_source=MAX(legal_sources.official_source,excluded.official_source),source_checked_at=COALESCE(legal_sources.source_checked_at,excluded.source_checked_at),source_sha256=COALESCE(legal_sources.source_sha256,excluded.source_sha256),clauses_json=CASE WHEN legal_sources.clauses_json='[]' THEN excluded.clauses_json ELSE legal_sources.clauses_json END,verification_level=CASE WHEN legal_sources.verification_level='metadata_only' THEN excluded.verification_level ELSE legal_sources.verification_level END,status=CASE WHEN legal_sources.status='metadata_recorded_fulltext_review_required' THEN excluded.status ELSE legal_sources.status END,notes=CASE WHEN legal_sources.notes LIKE '%仍须收录并核验完整现行文本%' THEN excluded.notes ELSE legal_sources.notes END",(s["id"],s["title"],s["issuer"],s["document_no"],json.dumps(s["category"],ensure_ascii=False),s["url"],s.get("effective_from"),s["status"],s["notes"],None,s.get("source_type","law_or_official_notice"),s.get("standard_type","unknown"),s.get("effective_to"),s.get("verification_level","metadata_only"),json.dumps(s.get("clauses",[]),ensure_ascii=False),s.get("supersedes"),s.get("market","中国大陆"),s.get("published_at"),s.get("document_version"),s.get("legal_status","unknown"),s.get("full_text_status","not_collected"),s.get("full_text"),json.dumps(s.get("scope",[]),ensure_ascii=False),json.dumps(s.get("exceptions",[]),ensure_ascii=False),1 if s.get("official_source") else 0,s.get("source_checked_at"),s.get("source_sha256")))
 for r in json.loads((ROOT/"data/audit_rules.json").read_text("utf-8")):
  c.execute("INSERT OR IGNORE INTO audit_rules(id,category,title,pattern,detail,basis,suggestion,level,decision_type,source_ids_json,evidence_required,check_method) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,title=excluded.title,pattern=excluded.pattern,detail=excluded.detail,basis=excluded.basis,suggestion=excluded.suggestion,level=excluded.level,decision_type=excluded.decision_type,source_ids_json=excluded.source_ids_json,evidence_required=excluded.evidence_required,check_method=excluded.check_method",(r["id"],r["category"],r["title"],r["pattern"],r["detail"],r["basis"],r["suggestion"],r["level"],r.get("decision_type","risk_trigger"),json.dumps(r.get("source_ids",[]),ensure_ascii=False),r.get("evidence_required",""),r.get("check_method","ocr_keyword_review")))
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
  if terms:out.append({"rule_id":r["id"],"level":r["level"],"title":r["title"],"detail":r["detail"]+" OCR命中词："+", ".join(terms),"basis":r["basis"],"suggestion":r["suggestion"],"status":"待核验","decision_type":r["decision_type"],"source_ids":json.loads(r["source_ids_json"] or "[]"),"evidence_required":r["evidence_required"],"check_method":r["check_method"],"evidence":{"type":"ocr_keyword_match","matched_terms":terms,"conclusion_limit":"关键词命中仅触发人工/规则核验，不单独构成违法结论。"}})
 return out
# Runtime-only secrets: desktop API keys are never written to SQLite or files.
RUNTIME_API_KEYS={}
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
def model_profiles():
 try: items=json.loads(os.getenv("YUTUGS_AI_MODELS","[]"))
 except json.JSONDecodeError: items=[]
 configured=[{"id":str(x["id"]),"name":str(x.get("name",x["id"])),"provider":str(x.get("provider","OpenAI-compatible")),"endpoint":str(x["endpoint"]),"model":str(x["model"]),"api_key_env":str(x.get("api_key_env",""))} for x in items if isinstance(x,dict) and x.get("id") and x.get("endpoint") and x.get("model") and x.get("enabled",True)]
 try:
  for x in getall("SELECT * FROM ai_model_configs WHERE enabled=1"):
   if not any(p["id"]==x["id"] for p in configured):configured.append({k:x[k] for k in ("id","name","provider","endpoint","model","api_key_env")})
 except sqlite3.Error:pass
 return configured
async def call_model(p,system,prompt):
 key=RUNTIME_API_KEYS.get(p["id"],"").strip() or (os.getenv(p["api_key_env"],"").strip() if p["api_key_env"] else "")
 if not key: raise RuntimeError("未配置API Key环境变量："+(p["api_key_env"] or "未设置"))
 async with httpx.AsyncClient(timeout=120) as h:
  r=await h.post(p["endpoint"].rstrip("/")+"/chat/completions",headers={"Authorization":"Bearer "+key},json={"model":p["model"],"temperature":0.1,"messages":[{"role":"system","content":system},{"role":"user","content":json.dumps(prompt,ensure_ascii=False)}]})
  r.raise_for_status();return r.json()["choices"][0]["message"]["content"]
async def llm(t,cat,findings,selected_models=None):
 profiles=model_profiles(); wanted=set(selected_models or []); chosen=[p for p in profiles if not wanted or p["id"] in wanted]
 if not chosen:return findings
 prompt={"category":cat,"ocr_text":t,"rule_findings":findings,"instruction":"仅输出JSON {findings:[{level,title,detail,basis,suggestion,status}]}。不可编造法规或处罚结论，不确定标记待核验。"}
 outputs=[]
 for p in chosen:
  try:
   raw=await call_model(p,"包装合规预审助手；区分图像证据、规则命中和法律结论。",prompt)
   parsed=json.loads(re.sub(r"^\\s*```(?:json)?|\\s*```$","",raw.strip(),flags=re.I))
   outputs.append({"model_id":p["id"],"model_name":p["name"],"findings":parsed.get("findings",[])})
  except Exception as ex: outputs.append({"model_id":p["id"],"model_name":p["name"],"error":str(ex),"findings":[]})
 return {"model_reviews":outputs,"consensus_note":"各模型意见独立；冲突、失败和法律适用性须人工复核。"}
@app.get("/health")
def health():return {"ok":True,"version":"0.4.0","legal_sources":len(getall("SELECT id FROM legal_sources")),"active_rules":len(getall("SELECT id FROM audit_rules WHERE active=1")),"ocr":"PaddleOCR optional","llm_configured":bool(model_profiles()),"ai_models":len(model_profiles())}
@app.get("/v1/legal-sources")
def legal_sources(category:Optional[str]=None,status:Optional[str]=None,verification_level:Optional[str]=None,legal_status:Optional[str]=None,full_text_status:Optional[str]=None,standard_type:Optional[str]=None):
 x=getall("SELECT * FROM legal_sources ORDER BY CASE WHEN effective_from IS NULL THEN 1 ELSE 0 END,effective_from DESC")
 if category:x=[s for s in x if category in json.loads(s["category_json"]) or "通用" in json.loads(s["category_json"])]
 if status:x=[s for s in x if s["status"]==status]
 if verification_level:x=[s for s in x if s["verification_level"]==verification_level]
 if legal_status:x=[s for s in x if s["legal_status"]==legal_status]
 if full_text_status:x=[s for s in x if s["full_text_status"]==full_text_status]
 if standard_type:x=[s for s in x if s["standard_type"]==standard_type]
 for s in x:
  s["categories"]=json.loads(s.pop("category_json") or "[]");s["clauses"]=json.loads(s.pop("clauses_json") or "[]");s["scope"]=json.loads(s.pop("scope_json") or "[]");s["exceptions"]=json.loads(s.pop("exceptions_json") or "[]")
 return {"count":len(x),"items":x,"notice":"元数据记录不等于已核验完整法规全文；verification_level标明核验深度。"}
@app.get("/v1/rules")
def rule_list(category:Optional[str]=None):
 rows=getall("SELECT * FROM audit_rules WHERE active=1"+(" AND category IN (?, '通用')" if category else ""),((category,) if category else ()))
 for r in rows:r["source_ids"]=json.loads(r.pop("source_ids_json") or "[]")
 return {"items":rows,"notice":"规则命中仅为预审触发器；不得单独据此认定违法或决定处罚。"}
@app.get("/v1/fertilizer/catalog")
def fertilizer_catalog():
 p=ROOT/"data/fertilizer_product_catalog.json"
 items=json.loads(p.read_text("utf-8")) if p.exists() else []
 return {"count":len(items),"items":items,"notice":"产品标准编号为待官方全文复核的建库条目；未核验前不用于自动判定合格或不合格。"}
@app.get("/v1/audit/standards")
def audit_standards(category:Optional[str]=None):
 sources=getall("SELECT id,title,issuer,document_no,category_json,url,effective_from,published_at,status,legal_status,source_type,standard_type,effective_to,verification_level,full_text_status,document_version,scope_json,exceptions_json,clauses_json,official_source,source_checked_at,notes FROM legal_sources ORDER BY effective_from DESC")
 if category:
  sources=[x for x in sources if category in json.loads(x["category_json"] or "[]") or "通用" in json.loads(x["category_json"] or "[]")]
 for x in sources:x["categories"]=json.loads(x.pop("category_json") or "[]");x["scope"]=json.loads(x.pop("scope_json") or "[]");x["exceptions"]=json.loads(x.pop("exceptions_json") or "[]");x["clauses"]=json.loads(x.pop("clauses_json") or "[]")
 ruleset=getall("SELECT id,category,title,basis,level,decision_type,source_ids_json,evidence_required,check_method FROM audit_rules WHERE active=1"+(" AND category IN (?, '通用')" if category else ""),((category,) if category else ()))
 for x in ruleset:x["source_ids"]=json.loads(x.pop("source_ids_json") or "[]")
 catalog=[]
 cp=ROOT/"data/fertilizer_product_catalog.json"
 if cp.exists():catalog=json.loads(cp.read_text("utf-8"))
 return {"category":category or "全部","sources":sources,"rules":ruleset,"fertilizer_products":catalog,"workflow":[{"id":"identify","name":"品类与市场识别"},{"id":"extract","name":"包装信息提取"},{"id":"identity","name":"产品身份与资质核验"},{"id":"review","name":"法规逐项审查"},{"id":"visual","name":"图文与版面审查"},{"id":"risk","name":"风险与法律依据判定"},{"id":"report","name":"审核报告"}],"notice":"metadata_only仅供来源索引；clause_verified仅对已核验条款提供条款依据；full_text_verified才表示全文已收录核验。OCR关键词命中是核验线索，不是违法认定。"}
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
@app.post("/v1/legal-sources/{source_id}/verification")
def verify_legal_source(source_id:str,x:dict):
 level=x.get("verification_level","metadata_only")
 if level not in ("metadata_only","clause_verified","full_text_verified"):raise HTTPException(400,"verification_level无效")
 clauses=x.get("clauses",[])
 if level=="clause_verified" and (not isinstance(clauses,list) or not clauses):raise HTTPException(400,"条款级核验必须提供clauses数组")
 full_text=x.get("full_text","")
 evidence=x.get("verification_evidence","")
 if level=="full_text_verified" and (not isinstance(full_text,str) or not full_text.strip() or not evidence.startswith("https://")):raise HTTPException(400,"全文核验必须提交完整原文和HTTPS官方核验依据")
 c=db();row=c.execute("SELECT id FROM legal_sources WHERE id=?",(source_id,)).fetchone()
 if not row:c.close();raise HTTPException(404,"法规来源不存在")
 checked=x.get("source_checked_at") or datetime.now(timezone.utc).isoformat()
 c.execute("UPDATE legal_sources SET verification_level=?,clauses_json=?,full_text=?,full_text_status=?,verified_at=?,source_checked_at=?,source_sha256=?,legal_status=COALESCE(?,legal_status),notes=CASE WHEN ? IS NULL OR ?='' THEN notes ELSE notes||'；核验依据：'||? END WHERE id=?",(level,json.dumps(clauses,ensure_ascii=False),full_text if level=="full_text_verified" else None,"full_text_verified" if level=="full_text_verified" else ("clauses_collected" if level=="clause_verified" else "not_collected"),checked,checked,x.get("source_sha256"),x.get("legal_status"),evidence,evidence,evidence,source_id))
 c.commit();c.close();return {"id":source_id,"saved":True,"verification_level":level,"verified_at":checked}
@app.post("/v1/legal-sources")
def add_source(x:dict):
 for k in ("title","issuer","document_no","url","status","notes"):
  if not x.get(k):raise HTTPException(400,"缺少字段："+k)
 sid="SRC-"+uuid.uuid4().hex;c=db();c.execute("INSERT INTO legal_sources(id,title,issuer,document_no,category_json,url,effective_from,status,notes,verified_at,source_type,standard_type,effective_to,verification_level,clauses_json,supersedes,market) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",(sid,x["title"],x["issuer"],x["document_no"],json.dumps(x.get("category",["通用"]),ensure_ascii=False),x["url"],x.get("effective_from"),x["status"],x["notes"],datetime.now(timezone.utc).isoformat(),x.get("source_type","law_or_standard"),x.get("standard_type","unknown"),x.get("effective_to"),x.get("verification_level","metadata_only"),json.dumps(x.get("clauses",[]),ensure_ascii=False),x.get("supersedes"),x.get("market","中国大陆")));c.commit();c.close();return {"id":sid,"saved":True}
@app.post("/v1/audit")
async def audit(image:UploadFile=File(...),category:str=Form("自动识别"),market:str=Form("中国大陆"),selected_models:str=Form("")):
 data=await image.read()
 if len(data)>LIMIT:raise HTTPException(413,"图片超出大小限制")
 if not(image.content_type or "").startswith("image/"):raise HTTPException(400,"仅支持图片")
 t=await ocr(data);cat=classify(t) if category=="自动识别" else category;rule_findings=rules(t,cat);ai_result=await llm(t,cat,rule_findings,[v for v in selected_models.split(",") if v.strip()]);model_reviews=ai_result.get("model_reviews",[]) if isinstance(ai_result,dict) else [];f=list(rule_findings);
 for m in model_reviews:
  if m.get("error"):f.append({"level":"info","title":m.get("model_name","AI模型")+"审核失败","detail":m["error"],"basis":"AI服务状态信息","suggestion":"检查模型连接；不影响规则引擎的独立结果。","status":"待处理"})
  for finding in m.get("findings",[]):
   finding=dict(finding);finding["level"]=finding.get("level") if finding.get("level") in ("high","medium","info") else "info";finding["basis"]="AI辅助意见，需核对原始法规及证据："+str(finding.get("basis","未提供"));finding["status"]="AI建议·待人工核验";finding["model_name"]=m.get("model_name");f.append(finding)
 if market!="中国大陆":f.append({"level":"info","title":"目的市场规则待加载","detail":market+"的法规库尚未配置。","basis":"目的市场现行法律法规","suggestion":"加载官方法规并由当地合规人员复核。","status":"待核验"})
 limitations=["规则集是初步规则，不是完整法规/标准全文；尚未逐条收录所有强制条款、地方规则、例外及处罚条款。","农查查目前仅网页跳转，未配置授权API；企业查询需合法授权供应商；商标查询需CNIPA人工核验。","OCR不能证明真实成分、检测质量、登记资质、授权或二维码后台数据。","未命中规则不代表合规；处罚须依据现行法律和执法机关认定。"]
 source_rows=getall("SELECT id,title,document_no,url,status,verification_level,notes,category_json FROM legal_sources")
 applicable_sources=[]
 for source in source_rows:
  categories=json.loads(source.pop("category_json") or "[]")
  if cat in categories or "通用" in categories:
   applicable_sources.append(source)
 workflow=[{"id":"identify","name":"品类与市场识别","status":"completed","evidence":{"category":cat,"market":market}},{"id":"extract","name":"包装信息提取","status":"completed" if t.strip() else "blocked","evidence":{"ocr_characters":len(t)}},{"id":"identity","name":"产品身份与资质核验","status":"manual_required","evidence":{"note":"证号、备案、企业资质需外部官方/授权查询，当前不自动伪造核验结果。"}},{"id":"review","name":"法规逐项审查","status":"triggered" if f else "no_rule_hit","evidence":{"triggered_rules":len(f),"source_metadata_count":len(applicable_sources)}},{"id":"visual","name":"图文与版面审查","status":"manual_required","evidence":{"note":"当前OCR文本不能替代字号、色彩、图案、版面和二维码视觉检测。"}},{"id":"risk","name":"风险与法律依据判定","status":"pending_human_review","evidence":{"note":"关键词命中和AI意见不单独构成违法认定或处罚决定。"}},{"id":"report","name":"审核报告","status":"ready"}]
 payload={"category":cat,"market":market,"ocr_text":t,"findings":f,"model_reviews":model_reviews,"applicable_sources":applicable_sources,"workflow":workflow,"status":"发现待核验事项" if f else "未发现规则命中（不代表合规）","limitations":limitations}
 c=db();c.execute("INSERT INTO audit_reports VALUES(?,?,?,?,?,?)",(str(uuid.uuid4()),datetime.now(timezone.utc).isoformat(),cat,image.filename or "",t,json.dumps(payload,ensure_ascii=False)));c.commit();c.close();return payload

@app.get("/v1/ai-models")
def ai_models():
 return {"items":[{"id":p["id"],"name":p["name"],"provider":p["provider"],"model":p["model"]} for p in model_profiles()]}
@app.get("/v1/translation/glossary")
def glossary(q:Optional[str]=None,category:Optional[str]=None):
 sql="SELECT * FROM translation_glossary"; args=[]; where=[]
 if q: where.append("(source_text LIKE ? OR target_text LIKE ?)"); args.extend(["%"+q+"%","%"+q+"%"])
 if category: where.append("(category=? OR category='通用')"); args.append(category)
 if where: sql+=" WHERE "+" AND ".join(where)
 return {"items":getall(sql+" ORDER BY source_text",args)}
@app.post("/v1/translation/glossary")
def add_glossary(x:dict):
 for k in ("source_text","target_text","source_lang","target_lang"):
  if not str(x.get(k,"")).strip(): raise HTTPException(400,"缺少字段："+k)
 gid="GL-"+uuid.uuid4().hex; c=db()
 c.execute("INSERT INTO translation_glossary VALUES(?,?,?,?,?,?,?)",(gid,x["source_text"].strip(),x["target_text"].strip(),x["source_lang"],x["target_lang"],x.get("category","通用"),datetime.now(timezone.utc).isoformat())); c.commit(); c.close()
 return {"id":gid,"saved":True}
@app.post("/v1/translate")
async def translate(x:dict):
 source=str(x.get("text","")).strip(); sl=str(x.get("source_lang","auto")); tl=str(x.get("target_lang","English")); cat=str(x.get("category","通用")); selected=x.get("model_ids") or []
 if not source: raise HTTPException(400,"待翻译文本不能为空")
 c=db(); terms=[dict(r) for r in c.execute("SELECT source_text,target_text FROM translation_glossary WHERE category IN (?, '通用') AND source_lang IN (?, 'auto') AND target_lang=?",(cat,sl,tl))]; c.close()
 chosen=[p for p in model_profiles() if not selected or p["id"] in selected]
 if not chosen: raise HTTPException(503,"未配置可用AI模型，请设置YUTUGS_AI_MODELS。")
 prompt={"text":source,"source_language":sl,"target_language":tl,"category":cat,"approved_glossary":terms,"requirements":"忠实翻译包装标签；优先采用词库译文；保留品牌、型号、登记证号、批号、网址、数字、单位和法规编号；不擅自增删警示语、功效或承诺；只返回译文。"}
 results=[]
 for p in chosen:
  try: results.append({"model_id":p["id"],"model_name":p["name"],"translation":await call_model(p,"专业包装与标签翻译引擎。",prompt)})
  except Exception as ex: results.append({"model_id":p["id"],"model_name":p["name"],"error":str(ex)})
 good=[r for r in results if r.get("translation")]
 if not good: raise HTTPException(502,"所有模型翻译失败："+json.dumps(results,ensure_ascii=False))
 primary=good[0]; c=db(); c.execute("INSERT INTO translation_history VALUES(?,?,?,?,?,?,?)",(str(uuid.uuid4()),datetime.now(timezone.utc).isoformat(),source,primary["translation"],sl,tl,primary["model_id"])); c.commit(); c.close()
 return {"source_text":source,"source_lang":sl,"target_lang":tl,"glossary_hits":terms,"results":results,"translation":primary["translation"],"note":"模型译文须人工校对，尤其是成分、单位、登记信息及警示语。"}

@app.post("/v1/ai-models")
def save_ai_model(x:dict):
 for k in ("name","endpoint","model"):
  if not str(x.get(k,"")).strip():raise HTTPException(400,"缺少字段："+k)
 if not str(x.get("api_key_env","")).strip() and not str(x.get("api_key","")).strip():raise HTTPException(400,"请填写API Key或API Key环境变量名")
 endpoint=str(x["endpoint"]).strip()
 if not endpoint.startswith("https://") and not endpoint.startswith("http://127.0.0.1"):raise HTTPException(400,"模型接口必须使用HTTPS（本机回环地址除外）")
 mid=str(x.get("id") or "MODEL-"+uuid.uuid4().hex)
 c=db();c.execute("INSERT INTO ai_model_configs(id,name,provider,endpoint,model,api_key_env,enabled,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,endpoint=excluded.endpoint,model=excluded.model,api_key_env=excluded.api_key_env,enabled=excluded.enabled",(mid,str(x["name"]),str(x.get("provider","OpenAI-compatible")),endpoint,str(x["model"]),str(x.get("api_key_env","")),1 if x.get("enabled",True) else 0,datetime.now(timezone.utc).isoformat()));c.commit();c.close()
 key=str(x.get("api_key","")).strip()
 if key:RUNTIME_API_KEYS[mid]=key
 return {"id":mid,"saved":True,"secret_storage":"API Key is kept in service memory only; only its environment-variable name is stored in SQLite."}

@app.delete("/v1/ai-models/runtime-keys")
def clear_runtime_model_keys():
 RUNTIME_API_KEYS.clear()
 return {"cleared":True}

@app.post("/v1/ai-models/{model_id}/test")
async def test_ai_model(model_id:str):
 p=next((item for item in model_profiles() if item["id"]==model_id),None)
 if not p:raise HTTPException(404,"未找到模型配置")
 key=RUNTIME_API_KEYS.get(model_id,"").strip() or (os.getenv(p["api_key_env"],"").strip() if p["api_key_env"] else "")
 if not key:raise HTTPException(400,"未提供API Key；请在当前审核中心填写，或配置对应的系统环境变量。")
 root=p["endpoint"].rstrip("/")
 try:
  async with httpx.AsyncClient(timeout=30) as h:r=await h.get(root+"/models",headers={"Authorization":"Bearer "+key})
 except httpx.HTTPError as e:raise HTTPException(502,"模型服务连接失败："+str(e))
 if not r.is_success:raise HTTPException(r.status_code,"模型服务返回HTTP "+str(r.status_code)+"："+r.text[:400])
 return {"ok":True,"message":str(p.get("provider","OpenAI兼容"))+" 模型服务接口连接正常","model":p["model"]}

@app.delete("/v1/ai-models/{model_id}")
def delete_ai_model(model_id:str):
 c=db();cur=c.execute("DELETE FROM ai_model_configs WHERE id=?",(model_id,));c.commit();c.close()
 if not cur.rowcount:raise HTTPException(404,"未找到可删除的数据库模型配置（环境变量模型不能从此删除）")
 RUNTIME_API_KEYS.pop(model_id,None)
 return {"deleted":True}
@app.get("/v1/translation/history")
def translation_history(limit:int=50):
 return {"items":getall("SELECT * FROM translation_history ORDER BY created_at DESC LIMIT ?",(max(1,min(limit,200)),))}
@app.delete("/v1/translation/glossary/{entry_id}")
def delete_glossary(entry_id:str):
 c=db();cur=c.execute("DELETE FROM translation_glossary WHERE id=?",(entry_id,));c.commit();c.close()
 if not cur.rowcount:raise HTTPException(404,"词条不存在")
 return {"deleted":True}
