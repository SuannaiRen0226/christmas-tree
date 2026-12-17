import { letterStoreUnavailable, loadLetters } from './_letters.js';
import {
  DEFAULT_DISPLAY_NAME,
  SLUG_READ_RE,
  UNLOCK_AT,
  decryptBlessingContent,
  escapeHtml,
  getSession,
  jsonResponse,
  loadTreeMeta
} from './_crypto.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const slug = (url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请指定圣诞树路径' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400, { 'Cache-Control': 'no-store' });
  }

  const serverNow = Date.now();
  // F-6: Strictly enforce server time unlock; locked always returns 403 LOCKED + no-store
  if (serverNow < UNLOCK_AT) {
    return jsonResponse(
      {
        ok: false,
        error: 'LOCKED',
        message: '未到平安夜 20:00 拆封时间',
        unlocked: false,
        serverNow,
        unlockAt: UNLOCK_AT,
        remainingMs: UNLOCK_AT - serverNow
      },
      403,
      { 'Cache-Control': 'no-store' }
    );
  }

  const kv = env.BLESSINGS;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND', message: '未找到这棵圣诞树' }, 404, { 'Cache-Control': 'no-store' });
  }

  // Privacy invariant: even after unlock, only the logged-in tree owner can decrypt and read content
  const sess = await getSession(kv, request);
  if (!sess) {
    return jsonResponse(
      { ok: false, error: 'OWNER_REQUIRED', message: '请先登录树主账号后再拆封阅读' },
      401,
      { 'Cache-Control': 'no-store' }
    );
  }
  if (sess.slug !== slug || sess.username.toLowerCase() !== meta.ownerUsername.toLowerCase()) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: '只有这棵树的树主本人可以拆封阅读' },
      403,
      { 'Cache-Control': 'no-store' }
    );
  }

  const all = await loadLetters(env, meta);
  if (!all) return letterStoreUnavailable();
  const visible = all.filter(item => !item.hidden);
  const items = [];
  for (const item of visible) {
    let content = '';
    try {
      content = await decryptBlessingContent(item, slug, env);
    } catch {
      content = '（解密失败，请联系站主检查密钥配置）';
    }
    items.push({
      id: item.id,
      treeId: item.treeId || slug,
      schemaVersion: 1,
      orderNo: item.orderNo,
      slotIndex: item.slotIndex,
      nickname: escapeHtml(item.anonymous ? DEFAULT_DISPLAY_NAME : (item.nickname || DEFAULT_DISPLAY_NAME)),
      anonymous: Boolean(item.anonymous),
      content: escapeHtml(content),
      ornamentType: item.ornamentType,
      createdAt: item.createdAt
    });
  }

  return jsonResponse(
    {
      ok: true,
      tree: slug,
      meta: {
        ...meta,
        displayName: escapeHtml(meta.displayName || DEFAULT_DISPLAY_NAME)
      },
      unlocked: true,
      serverNow,
      unlockAt: UNLOCK_AT,
      totalVisible: items.length,
      items
    },
    200,
    { 'Cache-Control': 'private, no-store' }
  );
}
