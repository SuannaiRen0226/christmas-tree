import {
  DEFAULT_DISPLAY_NAME,
  MUSIC_CATALOG,
  SLUG_READ_RE,
  UNLOCK_AT,
  VALID_ORNAMENTS,
  checkAndIncrementRateLimit,
  cleanRawText,
  decryptBlessingContent,
  encryptBlessingContent,
  escapeHtml,
  getClientIp,
  getSiteAnnouncement,
  getSiteConfig,
  jsonResponse,
  loadCustomTracks,
  loadTreeBlessings,
  loadTreeMeta,
  randomHex,
  sha256Hex,
  timingSafeEqual,
  toPublicCustomTrack
} from './_crypto.js';

const BANNED_WORDS = [
  '傻逼', '操你妈', '妈的', '去死', '滚蛋', '废物', '垃圾人',
  '脑残', '白痴', '智障', '贱人', '畜生', '草泥马', '滚粗'
];

const REPEAT_RE = /(.)\1{24,}/;

function containsBannedWord(text) {
  const lower = text.toLowerCase();
  return BANNED_WORDS.some(w => lower.includes(w));
}

function toPublicItem(item) {
  return {
    id: item.id,
    treeId: item.treeId || '',
    schemaVersion: 1,
    orderNo: item.orderNo,
    slotIndex: item.slotIndex,
    nickname: escapeHtml(item.anonymous ? DEFAULT_DISPLAY_NAME : (item.nickname || DEFAULT_DISPLAY_NAME)),
    anonymous: Boolean(item.anonymous),
    ornamentType: item.ornamentType,
    contentLength: item.contentLength || 0,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt || null
  };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const kv = env.BLESSINGS;
  const serverNow = Date.now();
  const unlocked = serverNow >= UNLOCK_AT;
  const remainingMs = Math.max(0, UNLOCK_AT - serverNow);

  if (url.searchParams.get('mode') === 'landing') {
    const [siteConfig, announcement] = await Promise.all([
      getSiteConfig(kv),
      getSiteAnnouncement(kv)
    ]);
    return jsonResponse(
      {
        ok: true,
        mode: 'landing',
        siteConfig,
        musicCatalog: MUSIC_CATALOG,
        announcement,
        serverNow,
        unlockAt: UNLOCK_AT,
        unlocked,
        remainingMs
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  const slug = (url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请通过专属圣诞树链接访问' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400, { 'Cache-Control': 'no-store' });
  }

  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND', message: '这棵圣诞树还没有种下' }, 404, { 'Cache-Control': 'no-store' });
  }

  const all = await loadTreeBlessings(kv, slug);

  const claimId = url.searchParams.get('claimId');
  const claimToken = (request.headers.get('X-Claim-Token') || '').trim();
  if (claimId && claimToken) {
    if (unlocked) {
      return jsonResponse({ ok: false, error: 'ALREADY_UNLOCKED', message: '已拆封，无法再修改' }, 403, { 'Cache-Control': 'no-store' });
    }
    const target = all.find(b => b.id === claimId);
    if (!target || !target.claimTokenHash) {
      return jsonResponse({ ok: false, error: 'NOT_FOUND', message: '未找到该条祝福' }, 404, { 'Cache-Control': 'no-store' });
    }
    const tokenHash = await sha256Hex(claimToken);
    if (!timingSafeEqual(tokenHash, target.claimTokenHash)) {
      return jsonResponse({ ok: false, error: 'INVALID_CLAIM', message: '认领凭证无效' }, 403, { 'Cache-Control': 'no-store' });
    }
    let decrypted = '';
    try {
      decrypted = await decryptBlessingContent(target, slug, env);
    } catch {
      return jsonResponse({ ok: false, error: 'DECRYPT_FAILED', message: '读取加密祝福失败，请联系站主检查密钥' }, 500, { 'Cache-Control': 'no-store' });
    }
    return jsonResponse(
      {
        ok: true,
        item: {
          ...toPublicItem(target),
          rawNickname: target.anonymous ? '' : (target.nickname || ''),
          rawContent: decrypted
        }
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  const visible = all.filter(item => !item.hidden).map(toPublicItem);
  const announcement = await getSiteAnnouncement(kv);
  const customTracks = (await loadCustomTracks(kv, slug)).map(toPublicCustomTrack);

  return jsonResponse(
    {
      ok: true,
      tree: slug,
      meta: {
        ...meta,
        displayName: escapeHtml(meta.displayName || DEFAULT_DISPLAY_NAME),
        rawDisplayName: meta.displayName || DEFAULT_DISPLAY_NAME
      },
      musicCatalog: MUSIC_CATALOG,
      customTracks,
      announcement,
      serverNow,
      unlockAt: UNLOCK_AT,
      unlocked,
      remainingMs,
      totalVisible: visible.length,
      items: visible
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '请求格式错误' }, 400);
  }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请通过专属圣诞树链接访问' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400);
  }

  const kv = env.BLESSINGS;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND', message: '未找到这棵圣诞树' }, 404);
  }

  const all = await loadTreeBlessings(kv, slug);

  // F-1: clientNonce idempotency check BEFORE rate limit and append
  const clientNonce = cleanRawText((body && body.clientNonce) || '').slice(0, 80);
  if (clientNonce) {
    const existing = all.find(item => item.clientNonce && item.clientNonce === clientNonce);
    if (existing) {
      return jsonResponse({ ok: true, idempotent: true, item: toPublicItem(existing) }, 200, { 'Cache-Control': 'no-store' });
    }
  }

  const anonymous = Boolean(body && body.anonymous);
  const rawNickname = anonymous ? DEFAULT_DISPLAY_NAME : cleanRawText((body && body.nickname) || '');
  const rawContent = cleanRawText((body && body.content) || '');

  // F-25-3: Strict ornamentType validation (reject invalid values like "rocket" with 400)
  const rawOrnament = body && body.ornamentType;
  const ornamentType = (rawOrnament === undefined || rawOrnament === null || rawOrnament === '') ? 'star' : rawOrnament;
  if (typeof ornamentType !== 'string' || !VALID_ORNAMENTS.has(ornamentType)) {
    return jsonResponse({ ok: false, error: 'INVALID_ORNAMENT', message: '挂件样式无效' }, 400);
  }

  // F-2: Validate length on RAW text before HTML escaping
  if (!anonymous && (rawNickname.length < 1 || rawNickname.length > 10)) {
    return jsonResponse({ ok: false, error: 'INVALID_NICKNAME', message: '昵称需在 1–10 字之间' }, 400);
  }
  if (rawContent.length < 1 || rawContent.length > 200) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTENT', message: '祝福内容需在 1–200 字之间' }, 400);
  }
  if ((!anonymous && containsBannedWord(rawNickname)) || containsBannedWord(rawContent)) {
    return jsonResponse({ ok: false, error: 'BANNED_CONTENT', message: '内容包含不友善词汇，请调整后再寄出' }, 400);
  }
  if (REPEAT_RE.test(rawContent) || (!anonymous && REPEAT_RE.test(rawNickname))) {
    return jsonResponse({ ok: false, error: 'REPEATED_CHARS', message: '请不要输入大量重复字符' }, 400);
  }

  const ip = getClientIp(request);
  const rl = await checkAndIncrementRateLimit(kv, 'blessing', ip, 5);
  if (!rl.allowed) {
    return jsonResponse({ ok: false, error: 'RATE_LIMITED', message: '发送太频繁了，请一小时后再试' }, 429);
  }

  const id = `b_${Date.now().toString(36)}_${randomHex(4)}`;
  const maxOrder = all.reduce((m, x) => Math.max(m, x.orderNo || 0), 0);
  const orderNo = maxOrder + 1;
  const slotIndex = (orderNo - 1) % 24;
  const claimToken = randomHex(16);
  const claimTokenHash = await sha256Hex(claimToken);

  const encPayload = await encryptBlessingContent(rawContent, slug, id, env);

  const record = {
    id,
    treeId: slug,
    schemaVersion: 1,
    orderNo,
    slotIndex,
    nickname: rawNickname,
    anonymous,
    ...encPayload,
    contentLength: rawContent.length,
    ornamentType,
    createdAt: new Date().toISOString(),
    hidden: false,
    claimTokenHash,
    ...(clientNonce ? { clientNonce } : {})
  };

  all.push(record);
  await kv.put(`tree:${slug}:blessings`, JSON.stringify(all));

  return jsonResponse({ ok: true, item: toPublicItem(record), claimToken }, 201, { 'Cache-Control': 'no-store' });
}

export async function onRequestPut({ request, env }) {
  const url = new URL(request.url);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '请求格式错误' }, 400);
  }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请通过专属圣诞树链接访问' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400);
  }
  if (Date.now() >= UNLOCK_AT) {
    return jsonResponse({ ok: false, error: 'ALREADY_UNLOCKED', message: '已到拆封时间，无法再修改祝福' }, 403);
  }

  const id = cleanRawText((body && body.id) || '');
  const claimToken = cleanRawText((body && body.claimToken) || '');
  if (!id || !claimToken) {
    return jsonResponse({ ok: false, error: 'MISSING_CLAIM', message: '缺少认领凭证' }, 400);
  }

  const kv = env.BLESSINGS;
  const all = await loadTreeBlessings(kv, slug);
  const idx = all.findIndex(item => item.id === id);
  if (idx === -1) {
    return jsonResponse({ ok: false, error: 'NOT_FOUND', message: '未找到该条祝福' }, 404);
  }
  const target = all[idx];
  if (!target.claimTokenHash) {
    return jsonResponse({ ok: false, error: 'INVALID_CLAIM', message: '该祝福不支持认领修改' }, 403);
  }
  const tokenHash = await sha256Hex(claimToken);
  if (!timingSafeEqual(tokenHash, target.claimTokenHash)) {
    return jsonResponse({ ok: false, error: 'INVALID_CLAIM', message: '认领凭证无效' }, 403);
  }

  const anonymous = Boolean(body && body.anonymous);
  const rawNickname = anonymous ? DEFAULT_DISPLAY_NAME : cleanRawText((body && body.nickname) || '');
  const rawContent = cleanRawText((body && body.content) || '');

  let nextOrnamentType = target.ornamentType;
  const rawOrnament = body && body.ornamentType;
  if (rawOrnament !== undefined && rawOrnament !== null && rawOrnament !== '') {
    if (typeof rawOrnament !== 'string' || !VALID_ORNAMENTS.has(rawOrnament)) {
      return jsonResponse({ ok: false, error: 'INVALID_ORNAMENT', message: '挂件样式无效' }, 400);
    }
    nextOrnamentType = rawOrnament;
  }

  if (!anonymous && (rawNickname.length < 1 || rawNickname.length > 10)) {
    return jsonResponse({ ok: false, error: 'INVALID_NICKNAME', message: '昵称需在 1–10 字之间' }, 400);
  }
  if (rawContent.length < 1 || rawContent.length > 200) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTENT', message: '祝福内容需在 1–200 字之间' }, 400);
  }
  if ((!anonymous && containsBannedWord(rawNickname)) || containsBannedWord(rawContent)) {
    return jsonResponse({ ok: false, error: 'BANNED_CONTENT', message: '内容包含不友善词汇' }, 400);
  }
  if (REPEAT_RE.test(rawContent) || (!anonymous && REPEAT_RE.test(rawNickname))) {
    return jsonResponse({ ok: false, error: 'REPEATED_CHARS', message: '请不要输入大量重复字符' }, 400);
  }

  const encPayload = await encryptBlessingContent(rawContent, slug, target.id, env);
  const updated = {
    ...target,
    nickname: rawNickname,
    anonymous,
    ornamentType: nextOrnamentType,
    content: '',
    ...encPayload,
    contentLength: rawContent.length,
    updatedAt: new Date().toISOString()
  };
  if (updated.enc === 0) {
    delete updated.iv;
    delete updated.ciphertext;
  }

  all[idx] = updated;
  await kv.put(`tree:${slug}:blessings`, JSON.stringify(all));

  return jsonResponse({ ok: true, item: toPublicItem(updated) }, 200, { 'Cache-Control': 'no-store' });
}

export async function onRequestDelete({ request, env }) {
  const url = new URL(request.url);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '请求格式错误' }, 400);
  }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || '').toLowerCase().trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请通过专属圣诞树链接访问' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400);
  }
  if (Date.now() >= UNLOCK_AT) {
    return jsonResponse({ ok: false, error: 'ALREADY_UNLOCKED', message: '已到拆封时间，无法撤回祝福' }, 403);
  }

  const id = cleanRawText((body && body.id) || '');
  const claimToken = cleanRawText((body && body.claimToken) || '');
  if (!id || !claimToken) {
    return jsonResponse({ ok: false, error: 'MISSING_CLAIM', message: '缺少认领凭证' }, 400);
  }

  const kv = env.BLESSINGS;
  const all = await loadTreeBlessings(kv, slug);
  const idx = all.findIndex(item => item.id === id);
  if (idx === -1) {
    return jsonResponse({ ok: false, error: 'NOT_FOUND', message: '未找到该条祝福' }, 404);
  }
  const target = all[idx];
  if (!target.claimTokenHash) {
    return jsonResponse({ ok: false, error: 'INVALID_CLAIM', message: '该祝福不支持认领撤回' }, 403);
  }
  const tokenHash = await sha256Hex(claimToken);
  if (!timingSafeEqual(tokenHash, target.claimTokenHash)) {
    return jsonResponse({ ok: false, error: 'INVALID_CLAIM', message: '认领凭证无效' }, 403);
  }

  all.splice(idx, 1);
  await kv.put(`tree:${slug}:blessings`, JSON.stringify(all));
  return jsonResponse({ ok: true, deletedId: id }, 200, { 'Cache-Control': 'no-store' });
}
