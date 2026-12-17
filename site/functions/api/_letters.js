import { jsonResponse, sha256Hex } from './_crypto.js';

export async function letterAction(env, meta, action, args = {}) {
  try {
    const store = env.LETTER_STORE.getByName(JSON.stringify([meta.slug, meta.createdAt]));
    const response = await store.fetch('https://letters.internal/', {
      method: 'POST',
      body: JSON.stringify({ action, slug: meta.slug, ...args })
    });
    return response.status >= 500 ? letterStoreUnavailable() : response;
  } catch {
    return letterStoreUnavailable();
  }
}

export function letterStoreUnavailable() {
  return jsonResponse({
    ok: false, error: 'LETTER_STORE_UNAVAILABLE', message: '祝福存储暂时不可用，请稍后重试'
  }, 503);
}

export async function loadLetters(env, meta) {
  const response = await letterAction(env, meta, 'list');
  return response.ok ? response.json() : null;
}

export async function blessingMutation(response) {
  const data = await response.json();
  if (!response.ok) return jsonResponse({ ok: false, ...data }, response.status);
  return data;
}

export async function takeSendSlot(env, ip) {
  try {
    const hash = await sha256Hex(ip);
    const response = await env.SEND_LIMIT.getByName(hash).fetch('https://limits.internal/');
    if (!response.ok) return null;
    return (await response.json()).allowed;
  } catch {
    return null;
  }
}
