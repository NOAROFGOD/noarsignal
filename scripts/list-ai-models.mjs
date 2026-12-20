// Lists the live Workers AI catalog so you can verify model IDs and capabilities yourself.
// Usage: CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node scripts/list-ai-models.mjs [search-term]
// Uses the Workers AI "models/search" REST endpoint. UNVERIFIED from the build sandbox (no network): if it errors,
// run `npx wrangler ai models` or read https://developers.cloudflare.com/workers-ai/models/ and look for the "Vision" tag.
const { CLOUDFLARE_ACCOUNT_ID: acc, CLOUDFLARE_API_TOKEN: tok } = process.env;
if (!acc || !tok) { console.error('set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN'); process.exit(1); }
const q = process.argv[2] ? `?search=${encodeURIComponent(process.argv[2])}&per_page=100` : '?per_page=100';
const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/ai/models/search${q}`, { headers: { authorization: `Bearer ${tok}` } });
const j = await r.json();
if (!r.ok || !j.success) { console.error('request failed', r.status, JSON.stringify(j.errors ?? j).slice(0, 300)); process.exit(1); }
for (const m of j.result) console.log(`${m.name}\t${m.task?.name ?? ''}\t${(m.properties ?? []).map((p) => `${p.property_id}=${typeof p.value === 'string' ? p.value : JSON.stringify(p.value)}`).join(' ')}`);
