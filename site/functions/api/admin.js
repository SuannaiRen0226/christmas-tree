import {
  DEFAULT_DISPLAY_NAME,
  DEFAULT_SLUG,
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
  jsonResponse,
  listIndexedTrees,
  loadCustomTracks,
  loadTreeBlessings,
  loadTreeMeta,
  removeTreeFromIndex,
  timingSafeEqual,
  toPublicCustomTrack
} from './_crypto.js';

async function authenticate(request, env, targetSlug) {
  const kv = env.BLESSINGS;
  const sess = await getSession(kv, request);
  if (sess) {
    if (!targetSlug || sess.slug === targetSlug) {
      return { ok: true, role: 'owner', session: sess, slug: sess.slug };
    }
    const key = (request.headers.get('X-Admin-Key') || '').trim();
    if (key && env.ADMIN_KEY && timingSafeEqual(key, env.ADMIN_KEY)) {
      return { ok: true, role: 'superadmin', session: null, slug: targetSlug || DEFAULT_SLUG };
    }
    return { ok: false, status: 403, error: 'FORBIDDEN', message: '无权管理其他人的圣诞树' };
  }

  const key = (request.headers.get('X-Admin-Key') || '').trim();
  if (key && env.ADMIN_KEY && timingSafeEqual(key, env.ADMIN_KEY)) {
    return { ok: true, role: 'superadmin', session: null, slug: targetSlug || DEFAULT_SLUG };
  }

  return { ok: false, status: 401, error: 'UNAUTHORIZED', message: '请先登录树主账号或输入站主密钥' };
}

async function buildSiteOverview(kv) {
  const slugs = await listIndexedTrees(kv);
  const trees = [];
  let totalBlessings = 0;
  let totalVisible = 0;
  let totalFeedback = 0;
  let totalReports = 0;
  let totalOpenReports = 0;
  let registeredUsers = 0;

  for (const s of slugs) {
    const meta = await loadTreeMeta(kv, s);
    if (!meta) continue;
    const blessings = await loadTreeBlessings(kv, s);
    const feedback = (await kv.get(`tree:${s}:feedback`, 'json')) || [];
    const reports = (await kv.get(`tree:${s}:reports`, 'json')) || [];
    const visibleCount = blessings.filter(b => !b.hidden).length;
    const openReports = Array.isArray(reports) ? reports.filter(r => r.status !== 'resolved').length : 0;

    if (meta.ownerUsername) registeredUsers += 1;
    totalBlessings += blessings.length;
    totalVisible += visibleCount;
    totalFeedback += Array.isArray(feedback) ? feedback.length : 0;
    totalReports += Array.isArray(reports) ? reports.length : 0;
    totalOpenReports += openReports;

    trees.push({
      slug: s,
      displayName: escapeHtml(meta.displayName || DEFAULT_DISPLAY_NAME),
      ownerUsername: escapeHtml(meta.ownerUsername || ''),
      claimed: Boolean(meta.ownerUsername),
      theme: meta.theme,
      musicId: meta.musicId,
      createdAt: meta.createdAt,
      blessingCount: blessings.length,
      visibleCount,
      hiddenCount: blessings.length - visibleCount,
      feedbackCount: Array.isArray(feedback) ? feedback.length : 0,
      reportCount: Array.isArray(reports) ? reports.length : 0,
      openReportCount: openReports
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
      totalFeedback,
      totalReports,
      totalOpenReports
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

  const auth = await authenticate(request, env, requestedTree || '');
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error, message: auth.message }, auth.status, { 'Cache-Control': 'no-store' });
  }

  // F-25-5: Non-superadmin requesting scope=site must return 403
  if (scope === 'site' && auth.role !== 'superadmin') {
    return jsonResponse({ ok: false, error: 'SUPERADMIN_ONLY', message: '仅限站主访问全站数据' }, 403, { 'Cache-Control': 'no-store' });
  }

  const kv = env.BLESSINGS;

  if (auth.role === 'superadmin' && (scope === 'site' || !requestedTree)) {
    const overview = await buildSiteOverview(kv);
    return jsonResponse(
      { ok: true, role: 'superadmin', serverNow: Date.now(), unlockAt: UNLOCK_AT, ...overview },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  const slug = requestedTree || auth.slug || DEFAULT_SLUG;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) {
    return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND' }, 404, { 'Cache-Control': 'no-store' });
  }

  const all = await loadTreeBlessings(kv, slug);
  const feedback = (await kv.get(`tree:${slug}:feedback`, 'json')) || [];
  const reports = (await kv.get(`tree:${slug}:reports`, 'json')) || [];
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
        feedbackCount: Array.isArray(feedback) ? feedback.length : 0,
        reportCount: Array.isArray(reports) ? reports.length : 0,
        openReportCount: Array.isArray(reports) ? reports.filter(r => r.status !== 'resolved').length : 0
      },
      items,
      feedback: isOwner
        ? (Array.isArray(feedback) ? feedback : []).map(f => ({
            id: f.id,
            nickname: escapeHtml(f.nickname || '匿名访客'),
            content: escapeHtml(f.content || ''),
            createdAt: f.createdAt
          }))
        : [],
      reports: isOwner
        ? (Array.isArray(reports) ? reports : []).map(r => ({
            id: r.id,
            blessingId: r.blessingId,
            orderNo: r.orderNo,
            reason: escapeHtml(r.reason || ''),
            note: escapeHtml(r.note || ''),
            status: r.status || 'open',
            createdAt: r.createdAt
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
  const requestedTree = ((body && body.tree) || url.searchParams.get('tree') || '').toLowerCase().trim();
  if (requestedTree && !SLUG_READ_RE.test(requestedTree)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE' }, 400);
  }

  const auth = await authenticate(request, env, requestedTree || '');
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

  const slug = requestedTree || auth.slug || DEFAULT_SLUG;
  const meta = await loadTreeMeta(kv, slug);
  if (!meta) return jsonResponse({ ok: false, error: 'TREE_NOT_FOUND' }, 404);

  if (action === 'inspect') {
    if (auth.role !== 'owner') {
      return jsonResponse({ ok: false, error: 'OWNER_ONLY', message: '仅限本树树主本人查看祝福正文' }, 403, { 'Cache-Control': 'no-store' });
    }
    if (!body.confirmed) {
      return jsonResponse({ ok: false, error: 'CONFIRM_REQUIRED', message: '需要二次确认后才可核验单条正文' }, 400);
    }
    const id = cleanRawText(body.id || '');
    const all = await loadTreeBlessings(kv, slug);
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

  if (action === 'toggle_hide') {
    const id = cleanRawText(body.id || '');
    const all = await loadTreeBlessings(kv, slug);
    const idx = all.findIndex(b => b.id === id);
    if (idx === -1) return jsonResponse({ ok: false, error: 'NOT_FOUND' }, 404);
    const nextHidden = typeof body.hidden === 'boolean' ? body.hidden : !Boolean(all[idx].hidden);
    all[idx].hidden = nextHidden;
    await kv.put(`tree:${slug}:blessings`, JSON.stringify(all));
    return jsonResponse({ ok: true, id, hidden: nextHidden }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'delete_blessing') {
    if (auth.role !== 'owner') return jsonResponse({ ok: false, error: 'OWNER_ONLY' }, 403);
    const id = cleanRawText(body.id || '');
    const all = await loadTreeBlessings(kv, slug);
    const idx = all.findIndex(b => b.id === id);
    if (idx === -1) return jsonResponse({ ok: false, error: 'NOT_FOUND' }, 404);
    all.splice(idx, 1);
    await kv.put(`tree:${slug}:blessings`, JSON.stringify(all));
    return jsonResponse({ ok: true, deletedId: id }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'resolve_report') {
    if (auth.role !== 'owner') return jsonResponse({ ok: false, error: 'OWNER_ONLY' }, 403);
    const reportId = cleanRawText(body.reportId || '');
    const reports = (await kv.get(`tree:${slug}:reports`, 'json')) || [];
    const idx = reports.findIndex(r => r.id === reportId);
    if (idx === -1) return jsonResponse({ ok: false, error: 'NOT_FOUND' }, 404);
    reports[idx].status = 'resolved';
    reports[idx].resolvedAt = new Date().toISOString();
    await kv.put(`tree:${slug}:reports`, JSON.stringify(reports));
    return jsonResponse({ ok: true, reportId, status: 'resolved' }, 200, { 'Cache-Control': 'no-store' });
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
    if (auth.role !== 'owner') {
      return jsonResponse({ ok: false, error: 'OWNER_ONLY', message: '只有树主本人可以删除自己的树' }, 403);
    }
    const confirmSlug = cleanRawText(body.confirmSlug || '').toLowerCase();
    if (confirmSlug !== slug) {
      return jsonResponse({ ok: false, error: 'CONFIRM_MISMATCH', message: '请输入正确的树路径以确认删除' }, 400);
    }

    await deleteAllCustomMusicForTree(env, slug);
    await kv.delete(`tree:${slug}:meta`);
    await kv.delete(`tree:${slug}:blessings`);
    await kv.delete(`tree:${slug}:feedback`);
    await kv.delete(`tree:${slug}:reports`);
    if (slug === DEFAULT_SLUG) {
      await kv.delete('blessings:list');
    } else {
      await removeTreeFromIndex(kv, slug);
    }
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
    return jsonResponse({ ok: true, deletedTree: slug }, 200, { 'Cache-Control': 'no-store' });
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' }, 400);
}
