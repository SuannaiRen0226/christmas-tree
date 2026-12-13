import {
  DEFAULT_SLUG,
  SLUG_READ_RE,
  checkAndIncrementRateLimit,
  cleanRawText,
  getClientIp,
  jsonResponse,
  loadTreeBlessings,
  loadTreeMeta,
  randomHex,
  sha256Hex
} from './_crypto.js';

const ALLOWED_REASONS = new Set(['不当内容', '垃圾刷屏', '冒充他人', '其他']);

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '请求格式错误' }, 400);
  }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || DEFAULT_SLUG).toLowerCase().trim();
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400);
  }

  const kv = env.BLESSINGS;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND', message: '未找到这棵圣诞树' }, 404);
  }

  const blessingId = cleanRawText((body && body.blessingId) || '');
  const reason = cleanRawText((body && body.reason) || '');
  const note = cleanRawText((body && body.note) || '');

  if (!blessingId) {
    return jsonResponse({ ok: false, error: 'MISSING_BLESSING_ID', message: '缺少祝福标识' }, 400);
  }
  if (!ALLOWED_REASONS.has(reason)) {
    return jsonResponse({ ok: false, error: 'INVALID_REASON', message: '请选择举报原因' }, 400);
  }
  if (note.length > 100) {
    return jsonResponse({ ok: false, error: 'NOTE_TOO_LONG', message: '补充说明最多 100 字' }, 400);
  }

  const blessings = await loadTreeBlessings(kv, slug);
  const target = blessings.find(b => b.id === blessingId && !b.hidden);
  if (!target) {
    return jsonResponse({ ok: false, error: 'BLESSING_NOT_FOUND', message: '未找到该条祝福' }, 404);
  }

  const ip = getClientIp(request);
  const dedupHash = await sha256Hex(`${ip}:${slug}:${blessingId}`);
  const dedupKey = `dedup:rp:${dedupHash}`;
  if (await kv.get(dedupKey)) {
    return jsonResponse({ ok: false, error: 'ALREADY_REPORTED', message: '你已经举报过这条祝福了，树主会尽快处理。' }, 409);
  }

  const rl = await checkAndIncrementRateLimit(kv, 'report', ip, 5);
  if (!rl.allowed) {
    return jsonResponse({ ok: false, error: 'RATE_LIMITED', message: '提交过于频繁，请一小时后再试' }, 429);
  }

  const reports = (await kv.get(`tree:${slug}:reports`, 'json')) || [];
  const record = {
    id: `rp_${Date.now().toString(36)}_${randomHex(4)}`,
    treeId: slug,
    blessingId,
    orderNo: target.orderNo,
    reason,
    note,
    status: 'open',
    createdAt: new Date().toISOString()
  };
  reports.push(record);
  await kv.put(`tree:${slug}:reports`, JSON.stringify(reports));
  await kv.put(dedupKey, '1', { expirationTtl: 3600 });

  return jsonResponse({ ok: true, id: record.id, message: '举报已提交给树主处理。' }, 201, { 'Cache-Control': 'no-store' });
}
