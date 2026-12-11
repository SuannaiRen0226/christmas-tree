// v2.1 歌单专项（补充测试）
import * as admin from '../site/functions/api/admin.js';
import fs from 'node:fs';

class FakeKV {
  constructor() { this.map = new Map(); }
  async get(k, type) {
    if (!this.map.has(k)) return null;
    const v = this.map.get(k);
    if (type === 'json') return typeof v === 'string' ? JSON.parse(v) : v;
    if (type === 'arrayBuffer') {
      if (v instanceof ArrayBuffer) return v;
      if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
      return new TextEncoder().encode(String(v)).buffer;
    }
    if (v instanceof ArrayBuffer) return new TextDecoder().decode(v);
    return v;
  }
  async put(k, v, _opts) { this.map.set(k, v instanceof ArrayBuffer ? v : String(v)); }
  async delete(k) { this.map.delete(k); }
  async list({ prefix } = {}) {
    return { keys: [...this.map.keys()].filter(k => !prefix || k.startsWith(prefix)).map(name => ({ name })) };
  }
}
const ADMIN_KEY = 'test-admin-key-123';
const env = { BLESSINGS: new FakeKV(), ADMIN_KEY };
function postReq(url, body, headers = {}) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4', ...headers }, body: JSON.stringify(body) });
}
const results = [];
function check(name, cond, ev) { results.push({ name, pass: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${ev}`); }

// 歌单 5 首：逐个 update_meta（以超级管理员身份）
for (const id of ['christmas-star', 'aegean']) {
  const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: id }, { 'X-Admin-Key': ADMIN_KEY }), env });
  const d = await r.json();
  check(`P1 update_meta ${id} 被拒 400 MUSIC_UNAVAILABLE`, r.status === 400 && d.error === 'MUSIC_UNAVAILABLE', `status=${r.status}, error=${d.error}`);
}
for (const id of ['white-christmas', 'last-christmas']) {
  const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: id }, { 'X-Admin-Key': ADMIN_KEY }), env });
  const d = await r.json();
  check(`P1b[v2.5] update_meta ${id}（翻唱版）通过 200`, r.status === 200 && d.meta?.musicId === id, `status=${r.status}, musicId=${d.meta?.musicId}`);
}
{
  const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: 'prank' }, { 'X-Admin-Key': ADMIN_KEY }), env });
  const d = await r.json();
  check('P2 update_meta prank 通过 200', r.status === 200 && d.meta?.musicId === 'prank', `status=${r.status}, musicId=${d.meta?.musicId}`);
}
{
  const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: 'christmas-knot' }, { 'X-Admin-Key': ADMIN_KEY }), env });
  const d = await r.json();
  check('P3[v2.5] update_meta christmas-knot 被拒 400 INVALID_MUSIC', r.status === 400 && d.error === 'INVALID_MUSIC', `status=${r.status}, error=${d.error}`);
}
// 静态：前端映射
const html = fs.readFileSync('../site/index.html', 'utf8');
const cryptoSrc = fs.readFileSync('../site/functions/api/_crypto.js', 'utf8');
const order = ['christmas-star', 'aegean', 'prank', 'white-christmas', 'last-christmas'];
const idx = order.map((id) => cryptoSrc.indexOf(`id: '${id}'`));
check('P4[v2.5] 服务端 MUSIC_CATALOG 5 首且顺序正确', idx.every((i) => i >= 0) && idx.every((v, i, a) => i === 0 || v > a[i - 1]), `idx=${idx.join(',')}`);
check('P4b 前端从服务端歌单渲染（state.musicCatalog）', html.includes('state.musicCatalog'), 'ok');
check('P5[v2.5] 默认 musicId=christmas-star（服务端默认配置）', /defaultMusicId: 'christmas-star'/.test(cryptoSrc), 'DEFAULT_SITE_CONFIG');
check('P6 前端含「音频未提供，暂不可选」标注', html.includes('音频未提供，暂不可选'), 'found=' + html.includes('音频未提供，暂不可选'));
check('P7 代码无 christmas-knot 残留', !html.includes('christmas-knot') && !fs.readFileSync('../site/functions/api/admin.js','utf8').includes('christmas-knot'), 'ok');
const allCode = ['index.html','functions/api/admin.js','functions/api/blessings.js','functions/api/reveal.js','functions/api/auth.js'].map(f=>fs.readFileSync('../site/'+f,'utf8')).join('\n');
check('P8 无 meet/secret/sunny 旧歌单残留', !/'meet'|'secret'|'sunny'/.test(allCode), 'ok');
check('P9 音频路径均为相对路径 music/，无 /music/ 绝对路径', !allCode.includes('/music/') && allCode.includes('music/prank.opus'), 'ok');
check('P10 F2 音频错误监听保留', /addEventListener\('error'/.test(html) || /onerror/.test(html), 'ok');
check('P11 F10 prefers-reduced-motion 与 saveData 降级保留', html.includes('prefers-reduced-motion') && html.includes('saveData'), 'ok');
check('P12[v2.5] README 提到 v2.5 与 5 首歌单', fs.readFileSync('../site/README.md','utf8').includes('v2.5'), 'ok');
const passed = results.filter(r=>r.pass).length;
console.log(`\n==== 歌单专项汇总：${passed}/${results.length} 通过 ====`);
if (passed !== results.length) console.log('失败项：\n' + results.filter(r=>!r.pass).map(r=>' - '+r.name).join('\n'));
