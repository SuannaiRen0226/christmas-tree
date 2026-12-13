import {
  DEFAULT_DISPLAY_NAME,
  DEFAULT_SLUG,
  RESERVED_SLUGS,
  SLUG_CREATE_RE,
  checkAndIncrementRateLimit,
  cleanRawText,
  defaultMeta,
  getBearerToken,
  getClientIp,
  getSession,
  getSiteConfig,
  jsonResponse,
  normalizeMeta,
  randomHex,
  registerTreeInIndex,
  sha256Hex,
  timingSafeEqual
} from './_crypto.js';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const SESSION_TTL = 2592000; // 30 days
const DUMMY_SALT = '00112233445566778899aabbccddeeff';

function extractPureIpv6(rawIp) {
  if (typeof rawIp !== 'string') return '';
  let ip = rawIp.trim().toLowerCase();
  if (!ip || ip === 'unknown') return '';
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);
  if (!ip || ip.includes('.')) return '';
  if (!/^[0-9a-f:]+$/.test(ip)) return '';
  const halves = ip.split('::');
  if (halves.length > 2) return '';
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return '';
  if (halves.length === 2 && left.length + right.length >= 8) return '';
  const fillCount = halves.length === 2 ? (8 - left.length - right.length) : 0;
  const groups = [...left, ...Array(fillCount).fill('0'), ...right];
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return '';
  return groups.map(g => g.padStart(4, '0')).join(':');
}

function parseCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return ''; }
    }
  }
  return '';
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = new Uint8Array(saltHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const action = url.searchParams.get('action') || 'me';
  if (action !== 'me') {
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', message: '未知认证操作' }, 400);
  }
  const sess = await getSession(env.BLESSINGS, request);
  if (!sess) {
    return jsonResponse({ ok: true, authenticated: false, user: null }, 200, { 'Cache-Control': 'no-store' });
  }
  const userRecord = await env.BLESSINGS.get(`user:${sess.username.toLowerCase()}`, 'json');
  if (!userRecord) {
    await env.BLESSINGS.delete(`session:${sess.token}`);
    return jsonResponse(
      { ok: true, authenticated: false, user: null },
      200,
      {
        'Cache-Control': 'no-store',
        'Set-Cookie': 'wl_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
      }
    );
  }
  const meta = await env.BLESSINGS.get(`tree:${sess.slug}:meta`, 'json');
  const displayName = (meta && meta.displayName) || sess.displayName || DEFAULT_DISPLAY_NAME;
  return jsonResponse(
    {
      ok: true,
      authenticated: true,
      user: {
        username: sess.username,
        slug: sess.slug,
        displayName
      }
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON', message: '请求格式错误' }, 400);
  }

  const action = body && body.action;
  const kv = env.BLESSINGS;

  if (action === 'logout') {
    const token = getBearerToken(request);
    if (token) {
      await kv.delete(`session:${token}`);
    }
    return jsonResponse(
      { ok: true },
      200,
      {
        'Cache-Control': 'no-store',
        'Set-Cookie': 'wl_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
      }
    );
  }

  if (action === 'register') {
    const pureIpv6 = extractPureIpv6(getClientIp(request));
    const cookieDevRaw = cleanRawText(parseCookie(request, 'wl_reg_dev')).slice(0, 96);
    const deviceIdRaw = cleanRawText(typeof body.deviceId === 'string' ? body.deviceId : '').slice(0, 96);
    const deviceFpRaw = cleanRawText(typeof body.deviceFp === 'string' ? body.deviceFp : '').slice(0, 96);
    const cookieDev = cookieDevRaw.length >= 16 ? cookieDevRaw : '';
    const deviceId = deviceIdRaw.length >= 16 ? deviceIdRaw : '';
    const deviceFp = deviceFpRaw.length >= 16 ? deviceFpRaw : '';

    const rlSubject = pureIpv6 || deviceId || deviceFp;
    if (rlSubject) {
      const rlKey = (await sha256Hex('reg_rl:' + rlSubject)).slice(0, 32);
      const rl = await checkAndIncrementRateLimit(kv, 'auth_reg', rlKey, 20);
      if (!rl.allowed) {
        return jsonResponse({ ok: false, error: 'RATE_LIMITED', message: '注册过于频繁，请一小时后再试' }, 429);
      }
    }

    const candidateLocks = [];
    if (pureIpv6) candidateLocks.push(`reglock:ipv6:${await sha256Hex('v1:ipv6:' + pureIpv6)}`);
    if (cookieDev) candidateLocks.push(`reglock:cookie:${await sha256Hex('v1:ck:' + cookieDev)}`);
    if (deviceId) candidateLocks.push(`reglock:dev:${await sha256Hex('v1:dev:' + deviceId)}`);
    if (deviceFp) candidateLocks.push(`reglock:fp:${await sha256Hex('v1:fp:' + deviceFp)}`);

    for (const lk of candidateLocks) {
      const existingLock = await kv.get(lk);
      if (existingLock) {
        return jsonResponse(
          { ok: false, error: 'REGISTRATION_LIMIT_REACHED', message: '每台设备或每个 IPv6 地址仅可注册一次' },
          403,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    const username = cleanRawText(body.username || '');
    const password = typeof body.password === 'string' ? body.password : '';
    const rawDisplayName = cleanRawText(body.displayName || '');
    const rawSlug = cleanRawText(body.slug || '').toLowerCase();

    if (!USERNAME_RE.test(username)) {
      return jsonResponse({ ok: false, error: 'INVALID_USERNAME', message: '用户名需为 3–20 位字母、数字或下划线' }, 400);
    }
    if (password.length < 6 || password.length > 72) {
      return jsonResponse({ ok: false, error: 'INVALID_PASSWORD', message: '密码长度需在 6–72 位之间' }, 400);
    }
    if (rawDisplayName && rawDisplayName.length > 12) {
      return jsonResponse({ ok: false, error: 'INVALID_DISPLAY_NAME', message: '显示名称最多 12 字' }, 400);
    }

    const usernameLower = username.toLowerCase();
    const isClaimingDefaultTree = usernameLower === DEFAULT_SLUG;

    // R-1: derive slug from username when omitted
    const slug = rawSlug || (isClaimingDefaultTree ? DEFAULT_SLUG : usernameLower.replace(/_/g, '-'));

    if (!SLUG_CREATE_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
      return jsonResponse({ ok: false, error: 'INVALID_SLUG', message: '树路径需为 3–24 位小写字母、数字或连字符' }, 400);
    }
    if (slug === DEFAULT_SLUG && !isClaimingDefaultTree) {
      return jsonResponse({ ok: false, error: 'INVALID_SLUG', message: '该路径为默认树保留路径' }, 400);
    }

    const existingUser = await kv.get(`user:${usernameLower}`, 'json');
    if (existingUser) {
      return jsonResponse({ ok: false, error: 'USERNAME_TAKEN', message: '用户名已被注册' }, 409);
    }

    const existingMeta = await kv.get(`tree:${slug}:meta`, 'json');
    if (existingMeta && existingMeta.ownerUsername && existingMeta.ownerUsername.toLowerCase() !== usernameLower) {
      return jsonResponse({ ok: false, error: 'SLUG_TAKEN', message: '该树路径已被占用' }, 409);
    }

    const salt = randomHex(16);
    const passwordHash = await hashPassword(password, salt);
    const now = new Date().toISOString();
    const siteConfig = await getSiteConfig(kv);

    let meta;
    if (isClaimingDefaultTree && existingMeta) {
      meta = normalizeMeta(existingMeta, DEFAULT_SLUG, siteConfig);
      meta.ownerUsername = username;
      if (rawDisplayName) meta.displayName = rawDisplayName;
    } else {
      meta = defaultMeta(slug, siteConfig);
      meta.ownerUsername = username;
      meta.displayName = rawDisplayName || DEFAULT_DISPLAY_NAME;
      meta.createdAt = now;
    }

    const regCookieToken = cookieDev || randomHex(20);
    const regCookieLockKey = `reglock:cookie:${await sha256Hex('v1:ck:' + regCookieToken)}`;
    const regLockKeys = Array.from(new Set([...candidateLocks, regCookieLockKey]));

    const userRecord = {
      username,
      usernameLower,
      slug,
      salt,
      passwordHash,
      kdf: 'pbkdf2-sha256',
      iterations: 100000,
      regLockKeys,
      createdAt: now,
      schemaVersion: 1
    };

    const token = randomHex(32);
    const sessionRecord = {
      username,
      slug,
      displayName: meta.displayName,
      createdAt: now
    };

    await kv.put(`user:${usernameLower}`, JSON.stringify(userRecord));
    await kv.put(`tree:${slug}:meta`, JSON.stringify(meta));
    await kv.put(`session:${token}`, JSON.stringify(sessionRecord), { expirationTtl: SESSION_TTL });
    const lockMeta = JSON.stringify({ username: usernameLower, createdAt: now });
    for (const lk of regLockKeys) {
      await kv.put(lk, lockMeta);
    }
    await registerTreeInIndex(kv, slug);

    return jsonResponse(
      {
        ok: true,
        token,
        user: { username, slug, displayName: meta.displayName },
        meta
      },
      201,
      {
        'Cache-Control': 'no-store',
        'Set-Cookie': [
          `wl_reg_dev=${encodeURIComponent(regCookieToken)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`,
          `wl_session=${token}; Path=/; Max-Age=${SESSION_TTL}; HttpOnly; SameSite=Lax; Secure`
        ]
      }
    );
  }

  if (action === 'login') {
    const username = cleanRawText(body.username || '');
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return jsonResponse({ ok: false, error: 'MISSING_CREDENTIALS', message: '请输入用户名和密码' }, 400);
    }
    const usernameLower = username.toLowerCase();
    const ip = getClientIp(request);
    const rl = await checkAndIncrementRateLimit(kv, `auth_login:${usernameLower}`, ip, 20);
    if (!rl.allowed) {
      return jsonResponse({ ok: false, error: 'RATE_LIMITED', message: '尝试次数过多，请一小时后再试' }, 429);
    }
    const userRecord = await kv.get(`user:${usernameLower}`, 'json');
    if (!userRecord) {
      await hashPassword(password, DUMMY_SALT);
      return jsonResponse({ ok: false, error: 'INVALID_CREDENTIALS', message: '用户名或密码错误' }, 401);
    }
    const derived = await hashPassword(password, userRecord.salt);
    if (!timingSafeEqual(derived, userRecord.passwordHash)) {
      return jsonResponse({ ok: false, error: 'INVALID_CREDENTIALS', message: '用户名或密码错误' }, 401);
    }

    const meta = await kv.get(`tree:${userRecord.slug}:meta`, 'json');
    const displayName = (meta && meta.displayName) || DEFAULT_DISPLAY_NAME;
    const token = randomHex(32);
    const sessionRecord = {
      username: userRecord.username,
      slug: userRecord.slug,
      displayName,
      createdAt: new Date().toISOString()
    };
    await kv.put(`session:${token}`, JSON.stringify(sessionRecord), { expirationTtl: SESSION_TTL });

    return jsonResponse(
      {
        ok: true,
        token,
        user: { username: userRecord.username, slug: userRecord.slug, displayName }
      },
      200,
      {
        'Cache-Control': 'no-store',
        'Set-Cookie': `wl_session=${token}; Path=/; Max-Age=${SESSION_TTL}; HttpOnly; SameSite=Lax; Secure`
      }
    );
  }

  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' }, 400);
}
