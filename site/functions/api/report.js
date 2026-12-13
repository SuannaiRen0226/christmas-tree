import { jsonResponse } from './_crypto.js';

export async function onRequest() {
  return jsonResponse(
    { ok: false, error: 'REPORT_DISABLED', message: '举报功能已关闭' },
    410,
    { 'Cache-Control': 'no-store' }
  );
}
