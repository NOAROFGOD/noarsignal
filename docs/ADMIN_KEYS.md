# Admin: license key management

UI: **Admin Keys** page (admin sessions only; hidden for members). API (admin only, JSON, same-origin for cookie sessions):
- `GET /api/admin/keys` · `POST /api/admin/keys {name, note, days|null, count 1-20}` · `POST /api/admin/keys/update {key, name?, note?, expires?: "YYYY-MM-DD"|null}` · `POST /api/admin/keys/delete {key}` · `GET /api/admin/audit`
Keys live in the existing KV `KEYS` namespace as `key:<KEY>` (metadata: name, note, created, activated, expires), exactly what login reads. Every create/update/delete is written to `audit_log` with the key masked.
- Deleting a key or setting a past expiry signs its users out within ~20 s (session cache window).
- KV `list` is eventually consistent (up to ~60 s across regions): the page updates its own list immediately, "Reload" may lag briefly.
