# YutuGs 独立包装审核服务（预览版）

## 启动
```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pip install -r requirements-ocr.txt
uvicorn app:app --host 127.0.0.1 --port 8765
```
健康检查：`http://127.0.0.1:8765/health`

## AI 模型（OpenAI 兼容接口）
设置环境变量 `YUTUGS_LLM_ENDPOINT`（接口基础地址）、`YUTUGS_LLM_API_KEY`、`YUTUGS_LLM_MODEL`。未配置时只运行 OCR 和初步规则扫描，不会伪称已启用大模型。

## 数据库
首次启动自动建立 SQLite 数据库，保存审核记录和法规来源元数据表。法规表目前为空，需经过核验的法规数据导入后才可用于正式法规判断。

## 重要边界
当前为开发预览：规则覆盖不完整，自动分类/OCR 可能出错；未连接农查查、企业资质、商标授权和官方法规更新源。结果不能作为行政处罚决定、法律意见或产品上市许可。
