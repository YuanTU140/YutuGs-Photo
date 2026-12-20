# YutuGs Packaging Audit API v0.2

Install Python dependencies from requirements.txt and requirements-ocr.txt, then run:
`uvicorn app:app --host 127.0.0.1 --port 8765`

OpenAPI: /docs. Endpoints: /health, /v1/audit, /v1/legal-sources, /v1/rules, /v1/integrations, /v1/external-check.

OCR uses optional PaddleOCR. LLM uses YUTUGS_LLM_ENDPOINT, YUTUGS_LLM_API_KEY and YUTUGS_LLM_MODEL. Never commit keys.

Agrichacha is a browser handoff because no verifiable public API documentation was located; do not bypass login/captcha or scrape restricted data. Company credit checks require an authorized provider API. Trademark checks hand off to CNIPA and require manual review.

Seed data is source metadata and preliminary keyword rules, NOT the complete current text of every law/standard. Effective dates, amendments, exceptions and penalties need full authoritative text ingestion and legal review. This API is pre-review, not compliance certification.
## 多模型AI与包装翻译

设置 `YUTUGS_AI_MODELS` 为 JSON 数组，每项包含 `id`、`name`、`endpoint`（OpenAI-compatible chat completions API基础地址）、`model`、`api_key_env`（API Key对应环境变量名）及可选 `provider`、`enabled`。可配置多个服务商/模型。API Key 只从环境变量读取，不写入SQLite或Git。示例：

```json
[{"id":"model-a","name":"模型A","endpoint":"https://api.example.com/v1","model":"model-a","api_key_env":"MODEL_A_API_KEY","enabled":true},{"id":"model-b","name":"模型B","endpoint":"https://api.example.org/v1","model":"model-b","api_key_env":"MODEL_B_API_KEY","enabled":true}]
```

新增接口：`GET /v1/ai-models`、`POST /v1/translate`、`GET/POST /v1/translation/glossary`。SQLite保存专业词库和翻译历史。审核接口可通过 `selected_models` 选择多个模型并返回独立意见。翻译多模型结果按配置顺序返回，首个成功译文作为主译文，不表示模型达成共识。所有AI译文和审核意见均须人工复核。
