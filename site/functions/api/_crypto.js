// Shared server-side helpers (underscore prefix: not routed as an HTTP endpoint by Cloudflare Pages Functions)

export const UNLOCK_AT = Date.parse('2026-12-24T20:00:00+08:00');
export const DEFAULT_SLUG = 'nathan';
export const DEFAULT_DISPLAY_NAME = '…';
export const SLUG_READ_RE = /^[a-z0-9-]{1,24}$/;
export const SLUG_CREATE_RE = /^[a-z0-9-]{3,24}$/;
export const RESERVED_SLUGS = new Set([
  'api', 'admin', 'auth', 'login', 'register', 'music', 'assets', 't'
]);

export const MUSIC_CATALOG = [
  { id: 'christmas-star', title: '圣诞星', artist: '周杰伦', available: true, isDefault: true, cover: false, duration: '3:03' },
  { id: 'prank', title: '恶作剧', artist: '林依晨', available: true, isDefault: false, cover: false, duration: '3:47' },
  { id: 'jingle-bells', title: 'Jingle Bells', artist: 'Joe Williams', available: true, isDefault: false, cover: false, duration: '3:49' }
];

export const VALID_THEMES = new Set(['dusk-blue', 'midnight-pine', 'frost-mist']);
export const VALID_TOP_STARS = new Set(['classic', 'north-star', 'moon']);
export const VALID_LIGHT_COLORS = new Set(['warm-gold', 'ice-white', 'amber']);
export const VALID_SNOW_LEVELS = new Set(['gentle', 'normal', 'off']);
export const VALID_ORNAMENTS = new Set(['star', 'bell', 'letter', 'ball']);

export const DEFAULT_SITE_CONFIG = {
  defaultTheme: 'dusk-blue',
  defaultMusicId: 'christmas-star'
};

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8'
  });
  if (extraHeaders instanceof Headers) {
    extraHeaders.forEach((v, k) => headers.append(k, v));
  } else if (extraHeaders && typeof extraHeaders === 'object') {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, String(item));
      } else {
        headers.set(k, String(v));
      }
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function cleanRawText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isMusicAvailable(musicId) {
  const entry = MUSIC_CATALOG.find(m => m.id === musicId);
  return Boolean(entry && entry.available);
}

export function isKnownMusic(musicId) {
  return MUSIC_CATALOG.some(m => m.id === musicId);
}

export function isCustomMusicId(musicId) {
  return typeof musicId === 'string' && /^custom:u_[a-z0-9_]+$/i.test(musicId);
}

export async function loadCustomTracks(kv, slug) {
  try {
    const raw = await kv.get(`tree:${slug}:custom_music`, 'json');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function toPublicCustomTrack(t) {
  return {
    id: t.id,
    musicId: t.musicId || `custom:${t.id}`,
    title: escapeHtml(t.title || '自传音乐'),
    rawTitle: t.title || '自传音乐',
    ext: t.ext || '',
    size: t.size || 0,
    createdAt: t.createdAt || null
  };
}

export async function deleteAllCustomMusicForTree(env, slug) {
  const kv = env.BLESSINGS;
  const tracks = await loadCustomTracks(kv, slug);
  for (const t of tracks) {
    try {
      if (t.storage === 'r2' && env.MUSIC_UPLOADS && t.storageKey) {
        await env.MUSIC_UPLOADS.delete(t.storageKey);
      } else if (t.storageKey) {
        await kv.delete(t.storageKey);
      }
    } catch { /* best-effort cleanup */ }
  }
  await kv.delete(`tree:${slug}:custom_music`);
}

export async function getSiteConfig(kv) {
  try {
    const raw = await kv.get('site:config', 'json');
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SITE_CONFIG };
    const defaultTheme = VALID_THEMES.has(raw.defaultTheme) ? raw.defaultTheme : DEFAULT_SITE_CONFIG.defaultTheme;
    const defaultMusicId = isKnownMusic(raw.defaultMusicId) ? raw.defaultMusicId : DEFAULT_SITE_CONFIG.defaultMusicId;
    return { defaultTheme, defaultMusicId };
  } catch {
    return { ...DEFAULT_SITE_CONFIG };
  }
}

export async function getSiteAnnouncement(kv) {
  try {
    const raw = await kv.get('site:announcement', 'json');
    if (raw && typeof raw.text === 'string' && raw.text.trim()) {
      return { text: raw.text.trim(), updatedAt: raw.updatedAt || null };
    }
    return null;
  } catch {
    return null;
  }
}

export function defaultMeta(slug = DEFAULT_SLUG, siteConfig = DEFAULT_SITE_CONFIG) {
  return {
    slug,
    ownerUsername: '',
    displayName: DEFAULT_DISPLAY_NAME,
    theme: VALID_THEMES.has(siteConfig.defaultTheme) ? siteConfig.defaultTheme : 'dusk-blue',
    topStar: 'classic',
    lightColor: 'warm-gold',
    snowLevel: 'normal',
    musicId: isKnownMusic(siteConfig.defaultMusicId) ? siteConfig.defaultMusicId : 'christmas-star',
    createdAt: new Date().toISOString(),
    schemaVersion: 1
  };
}

export function normalizeMeta(raw, slug = DEFAULT_SLUG, siteConfig = DEFAULT_SITE_CONFIG) {
  const base = defaultMeta(slug, siteConfig);
  if (!raw || typeof raw !== 'object') return base;
  const dn = cleanRawText(raw.displayName || '');
  const validMusic = isKnownMusic(raw.musicId) || isCustomMusicId(raw.musicId);
  return {
    slug,
    ownerUsername: typeof raw.ownerUsername === 'string' ? raw.ownerUsername : '',
    displayName: dn ? dn.slice(0, 12) : DEFAULT_DISPLAY_NAME,
    theme: VALID_THEMES.has(raw.theme) ? raw.theme : base.theme,
    topStar: VALID_TOP_STARS.has(raw.topStar) ? raw.topStar : base.topStar,
    lightColor: VALID_LIGHT_COLORS.has(raw.lightColor) ? raw.lightColor : base.lightColor,
    snowLevel: VALID_SNOW_LEVELS.has(raw.snowLevel) ? raw.snowLevel : base.snowLevel,
    musicId: validMusic ? raw.musicId : base.musicId,
    createdAt: raw.createdAt || base.createdAt,
    schemaVersion: 1
  };
}

export async function loadTreeMeta(kv, slug) {
  const raw = await kv.get(`tree:${slug}:meta`, 'json');
  if (raw) {
    const siteConfig = await getSiteConfig(kv);
    return normalizeMeta(raw, slug, siteConfig);
  }
  if (slug === DEFAULT_SLUG) {
    const siteConfig = await getSiteConfig(kv);
    return defaultMeta(DEFAULT_SLUG, siteConfig);
  }
  return null;
}

export async function loadTreeBlessings(kv, slug) {
  const list = await kv.get(`tree:${slug}:blessings`, 'json');
  if (Array.isArray(list)) return list;
  if (slug === DEFAULT_SLUG) {
    const legacy = await kv.get('blessings:list', 'json');
    if (Array.isArray(legacy)) return legacy;
  }
  return [];
}

export async function registerTreeInIndex(kv, slug) {
  if (!slug) return;
  const list = (await kv.get('site:trees', 'json')) || [];
  const set = new Set(Array.isArray(list) ? list : []);
  set.add(DEFAULT_SLUG);
  set.add(slug);
  await kv.put('site:trees', JSON.stringify(Array.from(set)));
}

export async function removeTreeFromIndex(kv, slug) {
  if (!slug) return;
  const list = (await kv.get('site:trees', 'json')) || [];
  const next = (Array.isArray(list) ? list : []).filter(s => s !== slug);
  await kv.put('site:trees', JSON.stringify(next));
}

export async function listIndexedTrees(kv) {
  const set = new Set([DEFAULT_SLUG]);
  try {
    const list = await kv.get('site:trees', 'json');
    if (Array.isArray(list)) {
      for (const s of list) {
        if (typeof s === 'string' && SLUG_READ_RE.test(s)) set.add(s);
      }
    }
  } catch { /* ignore */ }
  try {
    if (typeof kv.list === 'function') {
      let cursor;
      for (let page = 0; page < 50; page++) {
        const listed = await kv.list(cursor ? { prefix: 'tree:', cursor } : { prefix: 'tree:' });
        if (listed && Array.isArray(listed.keys)) {
          for (const k of listed.keys) {
            const m = /^tree:([a-z0-9-]+):meta$/.exec(k.name);
            if (m) set.add(m[1]);
          }
        }
        if (!listed || listed.list_complete !== false || !listed.cursor) break;
        cursor = listed.cursor;
      }
    }
  } catch { /* ignore */ }
  return Array.from(set);
}

export function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

export async function checkAndIncrementRateLimit(kv, bucketPrefix, ip, limit = 5) {
  const hourBucket = Math.floor(Date.now() / 3600000);
  const key = `ratelimit:${bucketPrefix}:${ip}:${hourBucket}`;
  const current = parseInt((await kv.get(key)) || '0', 10) || 0;
  if (current >= limit) {
    return { allowed: false, current };
  }
  await kv.put(key, String(current + 1), { expirationTtl: 3600 });
  return { allowed: true, current: current + 1 };
}

export function getBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const tk = auth.slice(7).trim();
    if (tk) return tk;
  }
  const cookie = request.headers.get('Cookie') || '';
  if (cookie) {
    for (const part of cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      if (part.slice(0, idx).trim() === 'wl_session') {
        try {
          const val = decodeURIComponent(part.slice(idx + 1).trim());
          if (/^[a-f0-9]{32,128}$/i.test(val)) return val;
        } catch {
          return '';
        }
      }
    }
  }
  return '';
}

export async function getSession(kv, request) {
  const token = getBearerToken(request);
  if (!token) return null;
  try {
    const sess = await kv.get(`session:${token}`, 'json');
    if (!sess || !sess.username) return null;
    return { ...sess, token };
  } catch {
    return null;
  }
}

// --- Crypto Helpers ---

function bytesToBase64(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes) {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function randomHex(byteLength = 16) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function sha256Hex(str) {
  const data = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function importBlessingKey(envKeyRaw) {
  if (!envKeyRaw || typeof envKeyRaw !== 'string' || !envKeyRaw.trim()) {
    return null;
  }
  const trimmed = envKeyRaw.trim();
  let keyBytes = null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    keyBytes = hexToBytes(trimmed);
  } else {
    try {
      const decoded = base64ToBytes(trimmed);
      if (decoded.length === 32) keyBytes = decoded;
    } catch { /* fall through to SHA-256 derivation */ }
  }
  if (!keyBytes) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(trimmed));
    keyBytes = new Uint8Array(hash);
  }
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptBlessingContent(plaintext, slug, blessingId, env) {
  const key = await importBlessingKey(env && env.BLESSING_KEY);
  if (!key) {
    return { enc: 0, content: plaintext };
  }
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aad = new TextEncoder().encode(`v2.5:${slug}:${blessingId}`);
  const data = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    data
  );
  return {
    enc: 1,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    content: ''
  };
}

export async function decryptBlessingContent(item, slug, env) {
  if (!item || typeof item !== 'object') return '';
  if (!item.enc || item.enc === 0) {
    return typeof item.content === 'string' ? item.content : '';
  }
  const key = await importBlessingKey(env && env.BLESSING_KEY);
  if (!key) {
    throw new Error('MISSING_BLESSING_KEY');
  }
  const iv = base64ToBytes(item.iv);
  const ciphertext = base64ToBytes(item.ciphertext);
  const aad = new TextEncoder().encode(`v2.5:${slug}:${item.id}`);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    ciphertext
  );
  return new TextDecoder().decode(decrypted);
}
