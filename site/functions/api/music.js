import {
  DEFAULT_SLUG,
  SLUG_READ_RE,
  cleanRawText,
  getSession,
  jsonResponse,
  loadCustomTracks,
  loadTreeMeta,
  randomHex
} from './_crypto.js';

const MAX_CUSTOM_TRACKS = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXT_MIME = {
  mp3: new Set(['audio/mpeg', 'audio/mp3']),
  m4a: new Set(['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac']),
  opus: new Set(['audio/opus', 'audio/ogg', 'application/ogg']),
  ogg: new Set(['audio/ogg', 'application/ogg', 'audio/opus']),
  wav: new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'])
};

const CANONICAL_MIME = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  wav: 'audio/wav'
};

function getExt(filename) {
  const m = /\.([a-z0-9]+)$/i.exec(filename || '');
  return m ? m[1].toLowerCase() : '';
}

function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const spec = rangeHeader.slice(6).split(',')[0].trim();
  const [startStr, endStr] = spec.split('-');
  let start = startStr ? parseInt(startStr, 10) : 0;
  let end = endStr ? parseInt(endStr, 10) : totalSize - 1;
  if (Number.isNaN(start)) {
    const suffix = parseInt(endStr, 10);
    if (Number.isNaN(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  }
  if (Number.isNaN(end) || end >= totalSize) end = totalSize - 1;
  if (start < 0 || start > end || start >= totalSize) return null;
  return { start, end, length: end - start + 1 };
}

// GET /api/music?tree=<slug>&id=<trackId> -> stream original audio (supports Range / 206)
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const slug = (url.searchParams.get('tree') || DEFAULT_SLUG).toLowerCase().trim();
  const trackId = cleanRawText(url.searchParams.get('id') || '');
  if (!SLUG_READ_RE.test(slug) || !trackId) {
    return jsonResponse({ ok: false, error: 'INVALID_PARAMS' }, 400);
  }

  const kv = env.BLESSINGS;
  const tracks = await loadCustomTracks(kv, slug);
  const track = tracks.find(t => t.id === trackId);
  if (!track) {
    return jsonResponse({ ok: false, error: 'TRACK_NOT_FOUND' }, 404);
  }

  const contentType = track.mime || CANONICAL_MIME[track.ext] || 'application/octet-stream';
  const rangeHeader = request.headers.get('Range');

  if (track.storage === 'r2' && env.MUSIC_UPLOADS) {
    const parsed = parseRangeHeader(rangeHeader, track.size);
    if (rangeHeader && !parsed) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${track.size}` }
      });
    }
    const obj = parsed
      ? await env.MUSIC_UPLOADS.get(track.storageKey, { range: { offset: parsed.start, length: parsed.length } })
      : await env.MUSIC_UPLOADS.get(track.storageKey);
    if (!obj) {
      return jsonResponse({ ok: false, error: 'AUDIO_MISSING' }, 404);
    }
    const headers = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600'
    };
    if (parsed) {
      headers['Content-Range'] = `bytes ${parsed.start}-${parsed.end}/${track.size}`;
      headers['Content-Length'] = String(parsed.length);
      return new Response(obj.body, { status: 206, headers });
    }
    headers['Content-Length'] = String(obj.size || track.size);
    return new Response(obj.body, { status: 200, headers });
  }

  // KV fallback playback
  const buf = await kv.get(track.storageKey, 'arrayBuffer');
  if (!buf) {
    return jsonResponse({ ok: false, error: 'AUDIO_MISSING' }, 404);
  }
  const totalSize = buf.byteLength;
  const parsed = parseRangeHeader(rangeHeader, totalSize);
  if (rangeHeader && !parsed) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${totalSize}` }
    });
  }
  if (parsed) {
    const slice = buf.slice(parsed.start, parsed.end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
        'Content-Length': String(parsed.length),
        'Cache-Control': 'private, max-age=3600'
      }
    });
  }
  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': String(totalSize),
      'Cache-Control': 'private, max-age=3600'
    }
  });
}

// POST /api/music?tree=<slug> -> owner uploads custom audio (<=10MB, max 3 per tree)
export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  const kv = env.BLESSINGS;
  const sess = await getSession(kv, request);
  if (!sess) {
    return jsonResponse({ ok: false, error: 'UNAUTHORIZED', message: '请先登录树主账号' }, 401, { 'Cache-Control': 'no-store' });
  }

  const slug = (url.searchParams.get('tree') || sess.slug || DEFAULT_SLUG).toLowerCase().trim();
  if (!SLUG_READ_RE.test(slug)) {
    return jsonResponse({ ok: false, error: 'INVALID_TREE', message: '树路径无效' }, 400);
  }
  if (sess.slug !== slug) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: '只能给自己的圣诞树上传歌曲' }, 403);
  }

  // Early Content-Length guard (allow small multipart overhead)
  const contentLength = parseInt(request.headers.get('Content-Length') || '0', 10);
  if (contentLength > MAX_FILE_BYTES + 131072) {
    return jsonResponse({ ok: false, error: 'FILE_TOO_LARGE', message: '单个音频文件不能超过 10MB' }, 413);
  }

  const tracks = await loadCustomTracks(kv, slug);
  if (tracks.length >= MAX_CUSTOM_TRACKS) {
    return jsonResponse({ ok: false, error: 'MAX_CUSTOM_TRACKS', message: '每棵树最多上传 3 首自传歌曲' }, 400);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_FORM_DATA', message: '上传数据格式错误' }, 400);
  }

  const file = formData.get('file');
  if (!file || typeof file === 'string') {
    return jsonResponse({ ok: false, error: 'MISSING_FILE', message: '请选择要上传的音频文件' }, 400);
  }

  if (file.size > MAX_FILE_BYTES) {
    return jsonResponse({ ok: false, error: 'FILE_TOO_LARGE', message: '单个音频文件不能超过 10MB' }, 413);
  }
  if (file.size === 0) {
    return jsonResponse({ ok: false, error: 'EMPTY_FILE', message: '音频文件不能为空' }, 400);
  }

  const ext = getExt(file.name);
  const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
  const allowedMimes = ALLOWED_EXT_MIME[ext];
  const isNeutralMime = rawMime === '' || rawMime === 'application/octet-stream';
  if (!allowedMimes || (!isNeutralMime && !allowedMimes.has(rawMime))) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AUDIO_TYPE', message: '仅支持 mp3 / m4a / opus / ogg / wav 音频文件' },
      400
    );
  }

  const buf = await file.arrayBuffer();
  if (buf.byteLength > MAX_FILE_BYTES) {
    return jsonResponse({ ok: false, error: 'FILE_TOO_LARGE', message: '单个音频文件不能超过 10MB' }, 413);
  }
  const headText = new TextDecoder().decode(new Uint8Array(buf.slice(0, 64))).trimStart().toLowerCase();
  if (headText.startsWith('<!doc') || headText.startsWith('<html') || headText.startsWith('<script') || headText.startsWith('<?xml')) {
    return jsonResponse({ ok: false, error: 'INVALID_AUDIO_TYPE', message: '仅支持有效音频文件' }, 400);
  }

  const rawTitle = cleanRawText(String(formData.get('title') || ''));
  const fallbackTitle = cleanRawText((file.name || '').replace(/\.[^.]+$/, ''));
  const title = (rawTitle || fallbackTitle || '自传音乐').slice(0, 24);

  const trackId = `u_${Date.now().toString(36)}_${randomHex(4)}`;
  const mime = CANONICAL_MIME[ext] || rawMime;
  let storage = 'kv';
  let storageKey = `music_blob:${slug}:${trackId}`;

  if (env.MUSIC_UPLOADS) {
    storage = 'r2';
    storageKey = `music/${slug}/${trackId}.${ext}`;
    await env.MUSIC_UPLOADS.put(storageKey, buf, {
      httpMetadata: { contentType: mime }
    });
  } else {
    await kv.put(storageKey, buf);
  }

  const entry = {
    id: trackId,
    musicId: `custom:${trackId}`,
    title,
    ext,
    mime,
    size: buf.byteLength,
    storage,
    storageKey,
    createdAt: new Date().toISOString()
  };

  tracks.push(entry);
  await kv.put(`tree:${slug}:custom_music`, JSON.stringify(tracks));

  return jsonResponse(
    {
      ok: true,
      track: {
        id: entry.id,
        musicId: entry.musicId,
        title: entry.title,
        ext: entry.ext,
        size: entry.size,
        storage: entry.storage,
        createdAt: entry.createdAt
      }
    },
    201,
    { 'Cache-Control': 'no-store' }
  );
}

// DELETE /api/music?tree=<slug>&id=<trackId> -> owner deletes custom audio & storage blob
export async function onRequestDelete({ request, env }) {
  const url = new URL(request.url);
  const kv = env.BLESSINGS;
  const sess = await getSession(kv, request);
  if (!sess) {
    return jsonResponse({ ok: false, error: 'UNAUTHORIZED' }, 401);
  }

  let body = {};
  try {
    body = await request.json();
  } catch { /* query params allowed */ }

  const slug = ((body && body.tree) || url.searchParams.get('tree') || sess.slug || DEFAULT_SLUG).toLowerCase().trim();
  const trackId = cleanRawText((body && body.id) || url.searchParams.get('id') || '');
  if (!SLUG_READ_RE.test(slug) || !trackId) {
    return jsonResponse({ ok: false, error: 'INVALID_PARAMS' }, 400);
  }
  if (sess.slug !== slug) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403);
  }

  const tracks = await loadCustomTracks(kv, slug);
  const idx = tracks.findIndex(t => t.id === trackId);
  if (idx === -1) {
    return jsonResponse({ ok: false, error: 'TRACK_NOT_FOUND' }, 404);
  }

  const [removed] = tracks.splice(idx, 1);
  if (removed.storage === 'r2' && env.MUSIC_UPLOADS) {
    await env.MUSIC_UPLOADS.delete(removed.storageKey);
  } else if (removed.storageKey) {
    await kv.delete(removed.storageKey);
  }
  await kv.put(`tree:${slug}:custom_music`, JSON.stringify(tracks));

  // If currently selected music was deleted, reset to default christmas-star
  const meta = await loadTreeMeta(kv, slug);
  if (meta && meta.musicId === removed.musicId) {
    meta.musicId = 'christmas-star';
    await kv.put(`tree:${slug}:meta`, JSON.stringify(meta));
  }

  return jsonResponse({ ok: true, deletedId: trackId }, 200, { 'Cache-Control': 'no-store' });
}
