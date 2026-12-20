"""Standalone packaging-audit API. OCR/LLM adapters are optional and configured by environment."""
from __future__ import annotations
import json, os, re, sqlite3, uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import httpx
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

ROOT=Path(__file__).resolve().parent
DB=Path(os.getenv("YUTUGS_AUDIT_DB",str(ROOT/"audit.db")))
MAX_BYTES=int(os.getenv("YUTUGS_AUDIT_MAX_MB","30"))*1024*1024
app=FastAPI(title="YutuGs Packaging Audit API",version="0.1.0")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:1420","http://tauri.localhost","https://tauri.localhost"],allow_methods=["GET","POST"],allow_headers=["*"])

def db():
    con=sqlite3.connect(DB);con.row_factory=sqlite3.Row
    con.execute("""CREATE TABLE IF NOT EXISTS audit_reports(id TEXT PRIMARY KEY,created_at TEXT,category TEXT,filename TEXT,ocr_text TEXT,result_json TEXT)""")
    con.execute("""CREATE TABLE IF NOT EXISTS legal_sources(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,issuer TEXT,doc_no TEXT,effective_date TEXT,expiry_date TEXT,status TEXT,source_url TEXT,verified_at TEXT,content TEXT)""")
    con.commit();return con

def scan_rules(text:str,category:str)->list[dict[str,str]]:
    findings=[]
    def add(level,title,detail,basis,suggestion):
        findings.append({"level":level,"title":title,"detail":detail,"basis":basis,"suggestion":suggestion})
    if category in ("肥料包装","药肥包装","自动识别"):
        terms=["最高","第一","唯一","国家级产品","专家推荐","特供","专供","免检","独家配方","神奇","填补国内空白","霸王","之王"]
        for term in terms:
            if term in text:add("medium",f"宣传用语待核验：{term}",f"识别到可能涉及夸大或误导宣传的词语“{term}”。需结合上下文和证据判断。","《中华人民共和国广告法》及肥料标签相关规定（具体条款需按现行文本核验）","删除无法证明或可能造成误导的表述，保留可验证、与登记/备案资料一致的描述。")
        if category!="药肥包装" and re.search(r"防病|治病|杀虫|杀菌|除草",text):
            add("high","疑似农药功能表述","非药肥类别包装中出现病虫害防治类用语，需核实产品属性和登记情况。","《农药管理条例》及肥料、农药标签管理规定（需核验适用条款）","核实产品登记属性；不得以肥料名义宣传未经批准的农药功能。")
        if not re.search(r"(登记证号|备案号|登记号)",text):
            add("info","登记/备案信息未识别","OCR 文本中未识别到登记或备案编号，可能是漏识别或该产品适用其他管理方式。","肥料登记、备案管理相关规定","核对产品类别及适用登记/备案要求，人工确认编号及有效状态。")
    elif category=="农药包装":
        for label in ["有效成分","含量","剂型","使用范围","使用方法","注意事项","生产日期"]:
            if label not in text:add("medium",f"未识别到标签项目：{label}",f"OCR 文本中未检出“{label}”，不能据此认定包装缺失。","《农药标签和说明书管理办法》及现行公告","放大检查对应区域，并与核准标签/说明书逐项比对。")
    elif category=="宠物饲料包装":
        for label in ["原料组成","成分分析保证值","净含量","生产日期","保质期","贮存条件"]:
            if label not in text:add("medium",f"未识别到标签项目：{label}",f"OCR 文本中未检出“{label}”。","《宠物饲料标签规定》","核对标签原图及产品类别，补充适用的强制标示内容。")
    elif category=="食品包装":
        for label in ["配料表","净含量","生产日期","保质期"]:
            if label not in text:add("medium",f"未识别到标签项目：{label}",f"OCR 文本中未检出“{label}”。","食品安全国家标准预包装食品标签相关规定","结合食品类别、豁免情形及新旧标准过渡期人工复核。")
    return findings

async def ocr_image(data:bytes)->str:
    try:
        from paddleocr import PaddleOCR
        global OCR_ENGINE
        if OCR_ENGINE is None: OCR_ENGINE=PaddleOCR(use_angle_cls=True,lang="ch")
        import tempfile
        with tempfile.NamedTemporaryFile(suffix=".png",delete=False) as f:f.write(data);path=f.name
        try:
            result=OCR_ENGINE.ocr(path,cls=True)
            return "\n".join(str(line[1][0]) for page in (result or []) for line in (page or []) if line and line[1])
        finally:Path(path).unlink(missing_ok=True)
    except ImportError:
        raise HTTPException(503,"OCR 引擎未安装。请安装 requirements-ocr.txt 中的 PaddleOCR 依赖后重试。")
    except Exception as exc:
        raise HTTPException(500,f"OCR 识别失败：{exc}")
OCR_ENGINE=None

async def llm_review(text:str,category:str,findings:list[dict[str,str]])->list[dict[str,str]]:
    endpoint=os.getenv("YUTUGS_LLM_ENDPOINT","").strip();key=os.getenv("YUTUGS_LLM_API_KEY","").strip();model=os.getenv("YUTUGS_LLM_MODEL","")
    if not(endpoint and key and model):return findings
    prompt={"category":category,"ocr_text":text,"preliminary_findings":findings,"instruction":"审查包装文字，输出 JSON 对象 {findings:[{level,title,detail,basis,suggestion}]}。不得编造法规条文；不能确认的事项标记待核验。"}
    async with httpx.AsyncClient(timeout=90) as client:
        response=await client.post(endpoint.rstrip("/")+"/chat/completions",headers={"Authorization":f"Bearer {key}"},json={"model":model,"temperature":0.1,"messages":[{"role":"system","content":"你是包装标签合规预审助手。只基于输入证据，不得虚构法律依据、登记查询或处罚决定。"},{"role":"user","content":json.dumps(prompt,ensure_ascii=False)}]})
        response.raise_for_status();content=response.json()["choices"][0]["message"]["content"]
    try:
        parsed=json.loads(re.sub(r"^\s*```(?:json)?|\`\`\`\s*$","",content.strip(),flags=re.I))
        return parsed.get("findings",findings)
    except Exception:return findings

@app.get("/health")
def health():
    con=db();sources=con.execute("SELECT COUNT(*) FROM legal_sources").fetchone()[0];con.close()
    return {"ok":True,"service":"YutuGs Packaging Audit API","ocr":"paddleocr optional","llm_configured":bool(os.getenv("YUTUGS_LLM_ENDPOINT") and os.getenv("YUTUGS_LLM_API_KEY") and os.getenv("YUTUGS_LLM_MODEL")),"legal_source_records":sources}

@app.post("/v1/audit")
async def audit(image:UploadFile=File(...),category:str=Form("自动识别")):
    data=await image.read()
    if len(data)>MAX_BYTES:raise HTTPException(413,"图片超过上传大小限制")
    if not (image.content_type or "").startswith("image/"):raise HTTPException(400,"仅支持图片文件")
    ocr=await ocr_image(data)
    actual=category
    if actual=="自动识别":
        actual="农药包装" if re.search("农药登记证|有效成分|农药",ocr) else "肥料包装" if re.search("总养分|大量元素|有机质|肥料",ocr) else "食品包装" if re.search("配料表|营养成分表",ocr) else "宠物饲料包装" if "宠物饲料" in ocr else "待人工分类"
    findings=await llm_review(ocr,actual,scan_rules(ocr,actual))
    limitations=["本版本规则扫描为初步预审，不是完整法规库；法规版本、生效日期、地方规则和标准全文尚需持续导入并核验。","本服务未连接农查查、企业资质或商标授权数据库；登记备案、企业资质、授权、实验室指标不能仅凭图片判定。","处罚条款及处罚金额未自动生成，必须核对现行法律、事实证据及执法权限。"]
    status="发现待核验事项" if findings else "未发现规则命中（不代表合规）"
    payload={"category":actual,"ocr_text":ocr,"findings":findings,"status":status,"limitations":limitations}
    con=db();con.execute("INSERT INTO audit_reports VALUES(?,?,?,?,?,?)",(str(uuid.uuid4()),datetime.now(timezone.utc).isoformat(),actual,image.filename or "",ocr,json.dumps(payload,ensure_ascii=False)));con.commit();con.close()
    return payload
