import {
  SLUG_READ_RE,
  checkAndIncrementRateLimit,
  cleanRawText,
  getClientIp,
  jsonResponse,
  loadTreeMeta,
  randomHex
} from './_crypto.js';

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请指定圣诞树路径' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE' }, 400);
  }

  const kv = env.BLESSINGS;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND' }, 404);
  }

  const nickname = cleanRawText((body && body.nickname) || '');
  const content = cleanRawText((body && body.content) || '');

  if (nickname.length > 10) {
    return jsonResponse({ ok: false, error: 'INVALID_NICKNAME', message: '昵称最多 10 字' }, 400);
  }
  if (content.length < 1 || content.length > 500) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTENT', message: '反馈内容需在 1–500 字之间' }, 400);
  }

  const ip = getClientIp(request);
  const rl = await checkAndIncrementRateLimit(kv, 'feedback', ip, 5);
  if (!rl.allowed) {
    return jsonResponse({ ok: false, error: 'RATE_LIMITED', message: '提交过于频繁，请一小时后再试' }, 429);
  }

  const list = (await kv.get(`tree:${slug}:feedback`, 'json')) || [];
  const item = {
    id: `fb_${Date.now().toString(36)}_${randomHex(4)}`,
    treeId: slug,
    nickname: nickname || '',
    content,
    createdAt: new Date().toISOString()
  };
  list.push(item);
  await kv.put(`tree:${slug}:feedback`, JSON.stringify(list));

  return jsonResponse({ ok: true, id: item.id, message: '已收到你的意见，仅这棵树的树主可见。' }, 201, { 'Cache-Control': 'no-store' });
}
