import { blessingMutation, letterAction, letterStoreUnavailable, loadLetters } from './_letters.js';
import {
  DEFAULT_DISPLAY_NAME,
  MUSIC_CATALOG,
  SLUG_READ_RE,
  UNLOCK_AT,
  VALID_LIGHT_COLORS,
  VALID_SNOW_LEVELS,
  VALID_THEMES,
  VALID_TOP_STARS,
  cleanRawText,
  decryptBlessingContent,
  deleteAllCustomMusicForTree,
  escapeHtml,
  getSession,
  getSiteAnnouncement,
  getSiteConfig,
  isCustomMusicId,
  isKnownMusic,
  isMusicAvailable,
  isSiteAdmin,
  jsonResponse,
  listIndexedTrees,
  loadCustomTracks,
  loadTreeMeta,
  removeTreeFromIndex,
  timingSafeEqual,
  toPublicCustomTrack
} from './_crypto.js';

async function authenticate(request, env, targetSlug, siteScope) {
  const session = await getSession(env.BLESSINGS, request);
  const key = (request.headers.get('X-Admin-Key') || '').trim();
  const validKey = Boolean(key && env.ADMIN_KEY && timingSafeEqual(key, env.ADMIN_KEY));
  const admin = validKey || isSiteAdmin(env, session?.username);
  if (siteScope && admin) return { ok: true, role: 'superadmin' };
  if (session && (!targetSlug || session.slug === targetSlug)) {
    return { ok: true, role: 'owner', session, slug: session.slug };
  }
  if (admin) return { ok: true, role: 'superadmin' };
  if (session) return { ok: false, status: 403, error: 'FORBIDDEN', message: '无权管理其他人的圣诞树' };
  return { ok: false, status: 401, error: 'UNAUTHORIZED', message: '请先登录树主账号或输入站主密钥' };
}

async function buildSiteOverview(env) {
  const kv = env.BLESSINGS;
  const slugs = await listIndexedTrees(kv);
  const trees = [];
  let totalBlessings = 0;
  let totalVisible = 0;
  let totalFeedback = 0;
  let registeredUsers = 0;

  for (const s of slugs) {
    const meta = await loadTreeMeta(kv, s);
    if (!meta) continue;
    const counts = await letterAction(env, meta, 'stats');
    if (!counts.ok) return null;
    const { total, visible: visibleCount } = await counts.json();
    const feedback = (await kv.get(`tree:${s}:feedback`, 'json')) || [];

    if (meta.ownerUsername) registeredUsers += 1;
    totalBlessings += total;
    totalVisible += visibleCount;
    totalFeedback += Array.isArray(feedback) ? feedback.length : 0;

    trees.push({
      slug: s,
      displayName: escapeHtml(meta.displayName || DEFAULT_DISPLAY_NAME),
      ownerUsername: escapeHtml(meta.ownerUsername || ''),
      claimed: Boolean(meta.ownerUsername),
      theme: meta.theme,
      musicId: meta.musicId,
      createdAt: meta.createdAt,
      blessingCount: total,
      visibleCount,
      hiddenCount: total - visibleCount,
      feedbackCount: Array.isArray(feedback) ? feedback.length : 0
    });
  }

  const rankings = [...trees]
    .sort((a, b) => b.blessingCount - a.blessingCount)
    .slice(0, 10)
    .map((t, i) => ({ rank: i + 1, slug: t.slug, displayName: t.displayName, blessingCount: t.blessingCount }));

  const siteConfig = await getSiteConfig(kv);
  const announcement = await getSiteAnnouncement(kv);

  return {
    stats: {
      totalTrees: trees.length,
      registeredUsers,
      totalBlessings,
      totalVisible,
      totalFeedback
    },
    rankings,
    trees,
    siteConfig,
    announcement,
    musicCatalog: MUSIC_CATALOG
  };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope') || '';
  const requestedTree = (url.searchParams.get('tree') || '').toLowerCase().trim();

  if (requestedTree && !SLUG_READ_RE.test(requestedTree)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE' }, 400);
  }

  const auth = await authenticate(request, env, requestedTree, scope === 'site');
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error, message: auth.message }, auth.status, { 'Cache-Control': 'no-store' });
  }

  // F-25-5: Non-superadmin requesting scope=site must return 403
  if (scope === 'site' && auth.role !== 'superadmin') {
    return jsonResponse({ ok: false, error: 'SUPERADMIN_ONLY', message: '仅限站主访问全站数据' }, 403, { 'Cache-Control': 'no-store' });
  }

  const kv = env.BLESSINGS;

  if (auth.role === 'superadmin' && (scope === 'site' || !requestedTree)) {
    const overview = await buildSiteOverview(env);
    if (!overview) return letterStoreUnavailable();
    return jsonResponse(
      { ok: true, role: 'superadmin', serverNow: Date.now(), unlockAt: UNLOCK_AT, ...overview },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  const slug = requestedTree || auth.slug || '';
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请指定圣诞树路径' }, 400, { 'Cache-Control': 'no-store' });
  }
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND' }, 404, { 'Cache-Control': 'no-store' });
  }

  if (auth.role === 'owner' && auth.session.username.toLowerCase() !== meta.ownerUsername.toLowerCase()) {
    return jsonResponse({ ok: false, error: 'OWNER_ONLY' }, 403);
  }
  const all = await loadLetters(env, meta);
  if (!all) return letterStoreUnavailable();
  const feedback = (await kv.get(`tree:${slug}:feedback`, 'json')) || [];
  const customTracks = (await loadCustomTracks(kv, slug)).map(toPublicCustomTrack);

  const items = all.map(b => ({
    id: b.id,
    orderNo: b.orderNo,
    slotIndex: b.slotIndex,
    nickname: escapeHtml(b.anonymous ? DEFAULT_DISPLAY_NAME : (b.nickname || DEFAULT_DISPLAY_NAME)),
    anonymous: Boolean(b.anonymous),
    ornamentType: b.ornamentType,
    contentLength: b.contentLength || 0,
    enc: b.enc === 1 ? 1 : 0,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt || null,
    hidden: Boolean(b.hidden)
  }));

  const isOwner = auth.role === 'owner';

  return jsonResponse(
    {
      ok: true,
      role: auth.role,
      tree: slug,
      meta: {
        ...meta,
        displayName: escapeHtml(meta.displayName || DEFAULT_DISPLAY_NAME),
        rawDisplayName: meta.displayName || DEFAULT_DISPLAY_NAME
      },
      musicCatalog: MUSIC_CATALOG,
      customTracks: isOwner ? customTracks : [],
      serverNow: Date.now(),
      unlockAt: UNLOCK_AT,
      stats: {
        total: all.length,
        visible: all.filter(b => !b.hidden).length,
        hidden: all.filter(b => b.hidden).length,
        feedbackCount: Array.isArray(feedback) ? feedback.length : 0
      },
      items: isOwner ? items : [],
      feedback: isOwner
        ? (Array.isArray(feedback) ? feedback : []).map(f => ({
            id: f.id,
            nickname: escapeHtml(f.nickname || '匿名访客'),
            content: escapeHtml(f.content || ''),
            createdAt: f.createdAt
          }))
        : []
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
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const action = body && body.action;
  const requestedTree = cleanRawText(body?.tree || url.searchParams.get('tree')).toLowerCase();
  if (requestedTree && !SLUG_READ_RE.test(requestedTree)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE' }, 400);
  }

  const siteAction = action === 'set_announcement' || action === 'set_site_defaults';
  const auth = await authenticate(request, env, requestedTree, siteAction);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error, message: auth.message }, auth.status, { 'Cache-Control': 'no-store' });
  }

  const kv = env.BLESSINGS;

  if (action === 'set_announcement') {
    if (auth.role !== 'superadmin') return jsonResponse({ ok: false, error: 'SUPERADMIN_ONLY' }, 403);
    const text = cleanRawText((body && body.text) || '');
    if (text.length > 120) return jsonResponse({ ok: false, error: 'ANNOUNCEMENT_TOO_LONG', message: '公告最多 120 字' }, 400);
    if (!text) {
      await kv.delete('site:announcement');
      return jsonResponse({ ok: true, announcement: null }, 200, { 'Cache-Control': 'no-store' });
    }
    const ann = { text, updatedAt: new Date().toISOString() };
    await kv.put('site:announcement', JSON.stringify(ann));
    return jsonResponse({ ok: true, announcement: ann }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'set_site_defaults') {
    if (auth.role !== 'superadmin') return jsonResponse({ ok: false, error: 'SUPERADMIN_ONLY' }, 403);
    const current = await getSiteConfig(kv);
    const next = { ...current };
    if (body.defaultTheme !== undefined) {
      if (!VALID_THEMES.has(body.defaultTheme)) return jsonResponse({ ok: false, error: 'INVALID_THEME' }, 400);
      next.defaultTheme = body.defaultTheme;
    }
    if (body.defaultMusicId !== undefined) {
      if (!isKnownMusic(body.defaultMusicId)) return jsonResponse({ ok: false, error: 'INVALID_MUSIC' }, 400);
      if (body.defaultMusicId !== 'christmas-star' && !isMusicAvailable(body.defaultMusicId)) {
        return jsonResponse({ ok: false, error: 'MUSIC_UNAVAILABLE', message: '该曲目暂无音频，不可设为默认' }, 400);
      }
      next.defaultMusicId = body.defaultMusicId;
    }
    await kv.put('site:config', JSON.stringify(next));
    return jsonResponse({ ok: true, siteConfig: next }, 200, { 'Cache-Control': 'no-store' });
  }

  const slug = requestedTree || auth.slug || '';
  if (!slug) {
    return jsonResponse({ ok: false, error: 'MISSING_TREE', message: '请指定圣诞树路径' }, 400, { 'Cache-Control': 'no-store' });
  }
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND' }, 404);
  if (auth.role !== 'owner' || auth.session.username.toLowerCase() !== meta.ownerUsername.toLowerCase()) {
    return jsonResponse({ ok: false, error: 'OWNER_ONLY', message: '仅限本树树主本人操作' }, 403);
  }

  if (action === 'inspect') {
    const serverNow = Date.now();
    if (serverNow < UNLOCK_AT) {
      return jsonResponse(
        {
          ok: false,
          error: 'LOCKED',
          message: '未到平安夜 20:00 拆封时间，任何人都无法提前读取正文',
          unlocked: false,
          serverNow,
          unlockAt: UNLOCK_AT,
          remainingMs: UNLOCK_AT - serverNow
        },
        403,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!body.confirmed) {
      return jsonResponse({ ok: false, error: 'CONFIRM_REQUIRED', message: '需要二次确认后才可核验单条正文' }, 400);
    }
    const id = cleanRawText(body.id || '');
    const all = await loadLetters(env, meta);
    if (!all) return letterStoreUnavailable();
    const target = all.find(b => b.id === id);
    if (!target) return jsonResponse({ ok: false, error: 'NOT_FOUND' }, 404);
    let decrypted = '';
    try {
      decrypted = await decryptBlessingContent(target, slug, env);
    } catch {
      return jsonResponse({ ok: false, error: 'DECRYPT_FAILED', message: '服务端缺少或无法匹配解密密钥' }, 500);
    }
    return jsonResponse(
      {
        ok: true,
        id: target.id,
        orderNo: target.orderNo,
        nickname: escapeHtml(target.anonymous ? DEFAULT_DISPLAY_NAME : (target.nickname || DEFAULT_DISPLAY_NAME)),
        ornamentType: target.ornamentType,
        content: escapeHtml(decrypted),
        createdAt: target.createdAt,
        hidden: Boolean(target.hidden)
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (action === 'toggle_hide' || action === 'delete_blessing') {
    const id = cleanRawText(body.id || '');
    const hidden = typeof body.hidden === 'boolean' ? body.hidden : undefined;
    const result = await blessingMutation(await letterAction(
      env, meta, action === 'toggle_hide' ? 'hide' : 'delete', { id, hidden }
    ));
    if (result instanceof Response) return result;
    if (action === 'toggle_hide') return jsonResponse({ ok: true, id, hidden: result.item.hidden });
    return jsonResponse({ ok: true, deletedId: id });
  }

  if (action === 'resolve_report') {
    return jsonResponse({ ok: false, error: 'REPORT_DISABLED', message: '举报功能已关闭' }, 410, { 'Cache-Control': 'no-store' });
  }

  if (action === 'update_meta') {
    const next = { ...meta };
    // F-25-4: Reject non-string displayName with 400 (no String() coercion)
    if (body.displayName !== undefined) {
      if (typeof body.displayName !== 'string') {
        return jsonResponse({ ok: false, error: 'INVALID_DISPLAY_NAME', message: '显示名称必须为字符串' }, 400);
      }
      const dn = cleanRawText(body.displayName);
      if (dn.length < 1 || dn.length > 12) {
        return jsonResponse({ ok: false, error: 'INVALID_DISPLAY_NAME', message: '显示名称需在 1–12 字之间' }, 400);
      }
      next.displayName = dn;
    }
    if (body.theme !== undefined) {
      if (!VALID_THEMES.has(body.theme)) return jsonResponse({ ok: false, error: 'INVALID_THEME' }, 400);
      next.theme = body.theme;
    }
    if (body.topStar !== undefined) {
      if (!VALID_TOP_STARS.has(body.topStar)) return jsonResponse({ ok: false, error: 'INVALID_TOP_STAR' }, 400);
      next.topStar = body.topStar;
    }
    if (body.lightColor !== undefined) {
      if (!VALID_LIGHT_COLORS.has(body.lightColor)) return jsonResponse({ ok: false, error: 'INVALID_LIGHT_COLOR' }, 400);
      next.lightColor = body.lightColor;
    }
    if (body.snowLevel !== undefined) {
      if (!VALID_SNOW_LEVELS.has(body.snowLevel)) return jsonResponse({ ok: false, error: 'INVALID_SNOW_LEVEL' }, 400);
      next.snowLevel = body.snowLevel;
    }
    if (body.musicId !== undefined) {
      if (isCustomMusicId(body.musicId)) {
        const customTracks = await loadCustomTracks(kv, slug);
        const exists = customTracks.some(t => (t.musicId || `custom:${t.id}`) === body.musicId);
        if (!exists) {
          return jsonResponse({ ok: false, error: 'CUSTOM_TRACK_NOT_FOUND', message: '未找到该自传歌曲' }, 400);
        }
        next.musicId = body.musicId;
      } else {
        if (!isKnownMusic(body.musicId)) {
          return jsonResponse({ ok: false, error: 'INVALID_MUSIC' }, 400);
        }
        if (!isMusicAvailable(body.musicId)) {
          return jsonResponse({ ok: false, error: 'MUSIC_UNAVAILABLE', message: '该曲目音频未提供，暂不可选' }, 400);
        }
        next.musicId = body.musicId;
      }
    }

    await kv.put(`tree:${slug}:meta`, JSON.stringify(next));
    return jsonResponse(
      { ok: true, meta: { ...next, displayName: escapeHtml(next.displayName), rawDisplayName: next.displayName } },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (action === 'delete_tree') {
    const confirmSlug = cleanRawText(body.confirmSlug || '').toLowerCase();
    if (confirmSlug !== slug) {
      return jsonResponse({ ok: false, error: 'CONFIRM_MISMATCH', message: '请输入正确的树路径以确认删除' }, 400);
    }

    const retired = await blessingMutation(await letterAction(env, meta, 'retire'));
    if (retired instanceof Response) return retired;
    await deleteAllCustomMusicForTree(env, slug);
    await kv.delete(`tree:${slug}:blessings`);
    await kv.delete(`tree:${slug}:feedback`);
    await kv.delete(`tree:${slug}:reports`);
    await removeTreeFromIndex(kv, slug);
    await kv.delete(`tree:${slug}:meta`);
    if (auth.session && auth.session.username) {
      const uname = auth.session.username.toLowerCase();
      const userRec = await kv.get(`user:${uname}`, 'json');
      if (userRec && Array.isArray(userRec.regLockKeys)) {
        for (const lk of userRec.regLockKeys) {
          if (typeof lk === 'string' && lk.startsWith('reglock:')) {
            await kv.delete(lk);
          }
        }
      }
      await kv.delete(`user:${uname}`);
    }
    if (auth.session && auth.session.token) {
      await kv.delete(`session:${auth.session.token}`);
    }
    return jsonResponse(
      { ok: true, deletedTree: slug },
      200,
      {
        'Cache-Control': 'no-store',
        'Set-Cookie': 'wl_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
      }
    );
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' }, 400);
}
