const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const T = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function call(path, body) {
  const r = await fetch(U + path, { method: 'POST', headers: { Authorization: 'Bearer ' + T }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error('kv: ' + (j.error || r.status));
  return j;
}
export const kv = async (...cmd) => (await call('', cmd)).result;
export const pipe = async cmds => (cmds.length ? (await call('/pipeline', cmds)).map(x => x.result) : []);
export const getJ = async (k, d = null) => { const v = await kv('GET', k); return v ? JSON.parse(v) : d; };
export const setJ = (k, v) => kv('SET', k, JSON.stringify(v));
