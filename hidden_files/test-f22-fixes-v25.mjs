// v2.2 修复轮 F-1 至 F-6 逐项验证（补充测试）
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-f22-fixes.mjs
import * as auth from '../site/functions/api/auth.js';
import * as blessings from '../site/functions/api/blessings.js';
import * as reveal from '../site/functions/api/reveal.js';
import * as admin from '../site/functions/api/admin.js';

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
function makeEnv() { return { BLESSINGS: new FakeKV(), ADMIN_KEY }; }
function postReq(url, body, ip = '1.2.3.4', extraHeaders = {}) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extraHeaders }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
function getReq(url, extraHeaders = {}) { return new Request(url, { headers: extraHeaders }); }
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const adminKey = (k) => ({ 'X-Admin-Key': k });
const results = [];
function check(name, cond, ev) { results.push({ name, pass: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${ev}`); }
const realNow = Date.now.bind(Date);
const UNLOCK_AT = Date.parse('2026-12-24T20:00:00+08:00');

// F-1：同 nonce 两次提交只增 1 条，第二次 200、同 id、带 idempotent
{
  const env = makeEnv();
  const r1 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿甲', content: '第一条', ornamentType: 'star', clientNonce: 'f1-nonce-001' }, '9.9.9.1'), env });
  const d1 = await r1.json();
  const r2 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿甲', content: '第一条', ornamentType: 'star', clientNonce: 'f1-nonce-001' }, '9.9.9.1'), env });
  const d2 = await r2.json();
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('F-1 首次提交 201', r1.status === 201, `status=${r1.status}`);
  check('F-1 重复 nonce 第二次 200 且同 id、idempotent=true', r2.status === 200 && d2.item?.id === d1.item?.id && d2.idempotent === true, `status=${r2.status}, id1=${d1.item?.id}, id2=${d2.item?.id}, idempotent=${d2.idempotent}`);
  check('F-1 列表只增 1 条', list.items.length === 1, `count=${list.items.length}`);
}

// F-2：昵称 <b>小</b>（原文 8 字）提交 201，读取时转义
{
  const env = makeEnv();
  const r = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '<b>小</b>', content: '平安夜快乐', ornamentType: 'bell', clientNonce: 'f2-nonce-001' }, '9.9.9.2'), env });
  const d = await r.json();
  check('F-2 昵称 <b>小</b> 提交 201（按原文 8 字校验）', r.status === 201, `status=${r.status}, error=${d.error || '-'}`);
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('F-2 读取时 nickname 转义为 &lt;b&gt;小&lt;/b&gt;', list.items[0]?.nickname === '&lt;b&gt;小&lt;/b&gt;', `nickname=${list.items[0]?.nickname}`);
  // 24 个重复字符通过、25 个被拒（附加不变式）
  const ok24 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿乙', content: '啊'.repeat(24), ornamentType: 'star', clientNonce: 'f2-nonce-24' }, '9.9.9.2'), env });
  const bad25 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿丙', content: '啊'.repeat(25), ornamentType: 'star', clientNonce: 'f2-nonce-25' }, '9.9.9.2'), env });
  const bad25d = await bad25.json();
  check('F-2 附加：24 个重复字符通过 201', ok24.status === 201, `status=${ok24.status}`);
  check('F-2 附加[v2.5]：25 个重复字符被拒 400 REPEATED_CHARS', bad25.status === 400 && bad25d.error === 'REPEATED_CHARS', `status=${bad25.status}, error=${bad25d.error}`);
}

// F-3：toggle_hide 两次调用取反，无 UNKNOWN_ACTION
{
  const env = makeEnv();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿丁', content: '待隐藏', ornamentType: 'star', clientNonce: 'f3-nonce-001' }, '9.9.9.3'), env });
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  const id = list.items[0].id;
  const h1 = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'toggle_hide', id }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const d1 = await h1.json();
  const h2 = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'toggle_hide', id }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const d2 = await h2.json();
  check('F-3 首次 toggle_hide 200 且 hidden=true', h1.status === 200 && d1.hidden === true, `status=${h1.status}, hidden=${d1.hidden}`);
  check('F-3 再次 toggle_hide 200 且 hidden=false，无 UNKNOWN_ACTION', h2.status === 200 && d2.hidden === false && d2.error !== 'UNKNOWN_ACTION', `status=${h2.status}, hidden=${d2.hidden}`);
  const pub = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('F-3 取反后公开列表恢复可见', pub.items.length === 1, `count=${pub.items.length}`);
}

// F-4：inspect 顶层带 content（不嵌套在 item 下）
{
  const env = makeEnv();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿戊', content: '密封正文F4', ornamentType: 'ball', clientNonce: 'f4-nonce-001' }, '9.9.9.4'), env });
  const list = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=nathan', adminKey(ADMIN_KEY)), env })).json();
  const id = list.items[0].id;
  const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'inspect', id, confirmed: true }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const d = await r.json();
  check('F-4[v2.3+] 超级管理口令 inspect 返回 403 OWNER_ONLY', r.status === 403 && d.error === 'OWNER_ONLY', `status=${r.status}, error=${d.error}`);
  check('F-4[v2.3+] 超级管理口令 inspect 不泄露正文', !('content' in d), `keys=${Object.keys(d).join(',')}`);
}

// F-5：无凭证 401、非树主 403
{
  const env = makeEnv();
  const noAuth = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=nathan'), env });
  const noAuthData = await noAuth.json();
  check('F-5 无凭证 GET /api/admin 返回 401 UNAUTHORIZED', noAuth.status === 401 && noAuthData.error === 'UNAUTHORIZED', `status=${noAuth.status}, error=${noAuthData.error}`);
  const badKey = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=nathan', adminKey('wrong-key')), env });
  check('F-5 错误口令返回 401', badKey.status === 401, `status=${badKey.status}`);
  const reg = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'eve', password: 'evepass123' }), env })).json();
  const cross = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=nathan', bearer(reg.token)), env });
  const crossData = await cross.json();
  check('F-5 树主 eve 访问他人树 nathan 返回 403 FORBIDDEN', cross.status === 403 && crossData.error === 'FORBIDDEN', `status=${cross.status}, error=${crossData.error}`);
}

// F-6：解锁前 no-store + LOCKED；解锁后 public, max-age=15, s-maxage=30
{
  const env = makeEnv();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿己', content: '解锁正文F6', ornamentType: 'star', clientNonce: 'f6-nonce-001' }, '9.9.9.6'), env });
  const locked = await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=nathan'), env });
  const lockedData = await locked.json();
  check('F-6 未解锁 reveal 403 LOCKED 且 Cache-Control: no-store', locked.status === 403 && lockedData.error === 'LOCKED' && locked.headers.get('Cache-Control') === 'no-store', `status=${locked.status}, error=${lockedData.error}, cc=${locked.headers.get('Cache-Control')}`);
  const claimN = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'nathanpass1' }), env })).json();
  Date.now = () => UNLOCK_AT + 3600_000;
  const open = await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=nathan', bearer(claimN.token)), env });
  const openData = await open.json();
  check('F-6[v2.3+] 树主登录后 reveal 200 且 Cache-Control: private, no-store', open.status === 200 && open.headers.get('Cache-Control') === 'private, no-store', `status=${open.status}, cc=${open.headers.get('Cache-Control')}`);
  check('F-6 解锁后正文可读且带 totalVisible 顶层字段', openData.items?.[0]?.content === '解锁正文F6' && typeof openData.totalVisible === 'number', `content=${openData.items?.[0]?.content}, totalVisible=${openData.totalVisible}`);
  Date.now = realNow;
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n==== F-1 至 F-6 逐项汇总：${passed}/${results.length} 通过 ====`);
if (passed !== results.length) process.exitCode = 1;
