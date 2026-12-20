# YutuGs Packaging Audit API v0.2

Install Python dependencies from requirements.txt and requirements-ocr.txt, then run:
`uvicorn app:app --host 127.0.0.1 --port 8765`

OpenAPI: /docs. Endpoints: /health, /v1/audit, /v1/legal-sources, /v1/rules, /v1/integrations, /v1/external-check.

OCR uses optional PaddleOCR. LLM uses YUTUGS_LLM_ENDPOINT, YUTUGS_LLM_API_KEY and YUTUGS_LLM_MODEL. Never commit keys.

Agrichacha is a browser handoff because no verifiable public API documentation was located; do not bypass login/captcha or scrape restricted data. Company credit checks require an authorized provider API. Trademark checks hand off to CNIPA and require manual review.

Seed data is source metadata and preliminary keyword rules, NOT the complete current text of every law/standard. Effective dates, amendments, exceptions and penalties need full authoritative text ingestion and legal review. This API is pre-review, not compliance certification.