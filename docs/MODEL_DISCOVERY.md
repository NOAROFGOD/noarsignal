# Workers AI model discovery (Phase 9)

Sources: Cloudflare Workers AI docs pages and pricing page, read on 2026-12-19. Re-check before production: the catalog changes.

| Model ID | Evidence I found | Context | Price (per M tokens, in/out) | Status |
|---|---|---|---|---|
| `@cf/meta/llama-3.2-11b-vision-instruct` | Official model page tags it **Vision: Yes**, zero data retention | 128k | $0.0485 / $0.676 | **Selected for MODEL_VISION** |
| `@cf/mistralai/mistral-small-3.1-24b-instruct` | Official description says it adds vision understanding | 128k | $0.351 / $0.555 | Candidate; I did NOT verify its image input format |
| `@cf/google/gemma-3-12b-it` | Appears in pricing; I did NOT verify image input | – | $0.345 / $0.556 | Not verified for vision, do not use for it |
| Moondream 3.1 | Third-party blog only (caption/detect/point) | – | $0.30 / $1.00 | Not suited: not a structured chart-analysis model |

Not verified by me: Thai-language quality of any model (irrelevant for Vision, whose JSON uses English enums; matters for Phase 10 explanations),
latency, and the exact image field the live API expects.

## You must do once
1. Accept Meta's license for Llama 3.2 Vision by sending one request with `"prompt":"agree"` (the official page documents this):
   `curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/@cf/meta/llama-3.2-11b-vision-instruct -X POST -H "Authorization: Bearer $CLOUDFLARE_AUTH_TOKEN" -d '{"prompt":"agree"}'`
   I did not do this for you: it is a license acceptance in your account.
2. Run `node scripts/list-ai-models.mjs vision` (needs your account id + API token) to confirm the ID is still in the catalog.
3. Test with a real uploaded chart: `POST /api/analysis/vision` (admin token) body `{"symbol":"XAUUSD","tf":"M5","asOfTs":<UTC close time of an M5 candle that has an uploaded chart>}`.

## Image input format (unverified)
The model page lists `prompt` plus an `image` parameter; its exact type was collapsed in the page I could read, so two styles are implemented:
`VISION_IMAGE_STYLE = "prompt_image_bytes"` (prompt + `image` as a number array, default) or `"messages_image_url"` (OpenAI-style data URI).
If step 3 returns `REJECTED ... AI_ERROR`, read the error text and switch the variable. Chart PNGs sent as a number array are large JSON; keep the EA screenshots small (`InpImageWidth/Height`, model-input cap 1.5 MB).
