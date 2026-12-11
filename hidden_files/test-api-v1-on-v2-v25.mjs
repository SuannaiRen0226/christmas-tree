// 圣诞树 v1 接口动态测试（第一轮验收）
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-api-v1.mjs
import * as blessings from '../site/functions/api/blessings.js';
import * as reveal from '../site/functions/api/reveal.js';
import * as admin from '../site/functions/api/admin.js';
import * as auth from '../site/functions/api/auth.js';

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
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}
function adminReq(key) {
  const headers = key ? { 'X-Admin-Key': key } : {};
  return new Request('http://test/api/admin', { headers });
}

const results = [];
function check(name, cond, evidence) {
  results.push({ name, pass: !!cond, evidence });
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${evidence}`);
}

const realNow = Date.now.bind(Date);
const UNLOCK_AT = Date.parse('2026-12-24T20:00:00+08:00');

// ---------- 场景 A：提交与密封 ----------
{
  const env = makeEnv();
  const res = await blessings.onRequestPost({
    request: postReq('http://test/api/blessings', { nickname: '小满', content: '圣诞快乐，平安夜见！', ornamentType: 'star', clientNonce: 'nonce-a1' }),
    env
  });
  const data = await res.json();
  check('A1 提交合法祝福返回 201 且 ok', res.status === 201 && data.ok === true, `status=${res.status}`);

  const listRes = await blessings.onRequestGet({ request: new Request('http://test/api/blessings'), env });
  const list = await listRes.json();
  const item = list.items && list.items[0];
  check('A2 GET 列表不含 content 字段', !!item && !('content' in item), `item keys=${item ? Object.keys(item).join(',') : 'none'}`);
  check('A3 GET 列表字段为 id/orderNo/nickname/ornamentType/createdAt/slotIndex',
    !!item && ['id', 'orderNo', 'nickname', 'ornamentType', 'createdAt', 'slotIndex'].every((k) => k in item),
    `keys=${item ? Object.keys(item).join(',') : 'none'}`);
  check('A4 GET 列表报告 unlocked=false（当前未到解锁时间）', list.unlocked === false, `unlocked=${list.unlocked}`);

  // reveal 未解锁
  const rv = await reveal.onRequestGet({ request: new Request('http://test/api/reveal'), env });
  check('A5 reveal 未解锁返回 403', rv.status === 403, `status=${rv.status}`);
  check('A6 reveal 403 带 Cache-Control: no-store', (rv.headers.get('Cache-Control') || '').includes('no-store'), `cc=${rv.headers.get('Cache-Control')}`);

  // mock 时间到解锁后
  const claimN = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'nathanpass1' }), env })).json();
  Date.now = () => UNLOCK_AT + 3600_000;
  const rv2 = await reveal.onRequestGet({ request: new Request('http://test/api/reveal', { headers: { Authorization: `Bearer ${claimN.token}` } }), env });
  const rv2data = await rv2.json();
  check('A7[v2.3+] 树主登录后 reveal 返回 200 且含正文', rv2.status === 200 && rv2data.items?.[0]?.content?.includes('圣诞快乐'),
    `status=${rv2.status}, content=${rv2data.items?.[0]?.content || 'none'}`);
  check('A8[v2.3+] reveal 解锁后 Cache-Control 为 private, no-store', rv2.headers.get('Cache-Control') === 'private, no-store', `cc=${rv2.headers.get('Cache-Control')}`);
  Date.now = realNow;
}

// ---------- 场景 B：校验与请求体健壮性 ----------
{
  const env = makeEnv();
  const longNick = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '一二三四五六七八九十甲', content: '你好', ornamentType: 'star' }), env });
  check('B1 昵称超 10 字被拒 400', longNick.status === 400, `status=${longNick.status}`);

  const longContent = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '阿哲', content: '好'.repeat(201), ornamentType: 'bell' }), env });
  check('B2 正文超 200 字被拒 400', longContent.status === 400, `status=${longContent.status}`);

  const emptyNick = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '', content: '你好', ornamentType: 'star' }), env });
  check('B3 昵称为空被拒 400', emptyNick.status === 400, `status=${emptyNick.status}`);

  const badOrn = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '阿哲', content: '你好', ornamentType: 'rocket' }), env });
  check('B4 非法挂件类型被拒 400', badOrn.status === 400, `status=${badOrn.status}`);

  const badWord = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '阿哲', content: '你个傻逼', ornamentType: 'star' }), env });
  check('B5 脏词被拦截 400', badWord.status === 400, `status=${badWord.status}`);

  const repeat = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '阿哲', content: 'a'.repeat(30), ornamentType: 'star' }), env });
  check('B6 25+ 连续重复字符被拦截 400', repeat.status === 400, `status=${repeat.status}`);

  for (const [label, raw] of [['null', 'null'], ['数字 123', '123'], ['数组 []', '[]'], ['非法 JSON', '{oops']]) {
    const r = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', raw), env });
    check(`B7 blessings 对 ${label} 请求体返回 400（非 500）`, r.status === 400, `status=${r.status}`);
  }
  for (const [label, raw] of [['null', 'null'], ['数字 123', '123'], ['数组 []', '[]']]) {
    const r = await admin.onRequestPost({ request: postReq('http://test/api/admin', raw, '1.2.3.4', { 'X-Admin-Key': ADMIN_KEY }), env });
    check(`B8 admin 对 ${label} 请求体返回 400（非 500）`, r.status === 400, `status=${r.status}`);
  }
}

// ---------- 场景 C：幂等与转义 ----------
{
  const env = makeEnv();
  const payload = { nickname: '<b>小</b>', content: '带 <script>alert(1)</script> 的祝福', ornamentType: 'letter', clientNonce: 'nonce-c1' };
  const r1 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', payload), env });
  const d1 = await r1.json();
  const r2 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', payload), env });
  const d2 = await r2.json();
  const list = await (await blessings.onRequestGet({ request: new Request('http://test/api/blessings'), env })).json();
  check('C1 同 nonce 重复提交幂等（同 id、列表仍 1 条）', d1.item?.id === d2.item?.id && list.items.length === 1,
    `id1=${d1.item?.id}, id2=${d2.item?.id}, count=${list.items.length}`);
  check('C2 昵称入库已转义（&lt;b&gt;）', list.items[0]?.nickname === '&lt;b&gt;小&lt;/b&gt;', `nickname=${list.items[0]?.nickname}`);
}

// ---------- 场景 D：限流 ----------
{
  const env = makeEnv();
  let statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await blessings.onRequestPost({
      request: postReq('http://test/api/blessings', { nickname: '路人' + i, content: '第' + i + '条祝福', ornamentType: 'ball', clientNonce: 'nonce-d' + i }, '9.9.9.9'),
      env
    });
    statuses.push(r.status);
  }
  check('D1 同 IP 第 6 次提交被限流 429', statuses.slice(0, 5).every((s) => s === 201) && statuses[5] === 429,
    `statuses=${statuses.join(',')}`);
}

// ---------- 场景 E：admin 鉴权与核查 ----------
{
  const env = makeEnv();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '林屿', content: '这是密封正文内容', ornamentType: 'star', clientNonce: 'nonce-e1' }), env });
  const list = await (await blessings.onRequestGet({ request: new Request('http://test/api/blessings'), env })).json();
  const id = list.items[0].id;

  const noKey = await admin.onRequestGet({ request: adminReq(null), env });
  check('E1 admin 无口令被拒 401', noKey.status === 401, `status=${noKey.status}`);
  const wrongKey = await admin.onRequestGet({ request: adminReq('wrong-key'), env });
  check('E2 admin 错口令被拒 401', wrongKey.status === 401, `status=${wrongKey.status}`);
  const okRes = await admin.onRequestGet({ request: new Request('http://test/api/admin?tree=nathan', { headers: { 'X-Admin-Key': ADMIN_KEY } }), env });
  const okData = await okRes.json();
  check('E3 admin 对口令通过 200', okRes.status === 200, `status=${okRes.status}`);
  check('E4 admin 未解锁 GET 不含正文（只有 contentLength）', !!okData.items?.[0] && !('content' in okData.items[0]) && typeof okData.items[0].contentLength === 'number',
    `keys=${okData.items?.[0] ? Object.keys(okData.items[0]).join(',') : 'none'}`);

  const inspNo = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'inspect', id }, '1.2.3.4', { 'X-Admin-Key': ADMIN_KEY }), env });
  const inspNoData = await inspNo.json();
  check('E5[v2.3+] 超级管理口令 inspect 返回 403 OWNER_ONLY', inspNo.status === 403 && inspNoData.error === 'OWNER_ONLY',
    `status=${inspNo.status}, error=${inspNoData.error}`);
  const inspYes = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'inspect', id, confirmed: true }, '1.2.3.4', { 'X-Admin-Key': ADMIN_KEY }), env });
  const inspYesData = await inspYes.json();
  check('E6[v2.3+] 超级管理口令 inspect 带 confirmed 也返回 403 OWNER_ONLY', inspYes.status === 403 && inspYesData.error === 'OWNER_ONLY', `status=${inspYes.status}, error=${inspYesData.error}`);

  const hide = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'toggle_hide', id, hidden: true }, '1.2.3.4', { 'X-Admin-Key': ADMIN_KEY }), env });
  const afterHide = await (await blessings.onRequestGet({ request: new Request('http://test/api/blessings'), env })).json();
  check('E7 隐藏后公开列表立即消失', hide.status === 200 && afterHide.items.length === 0,
    `hideStatus=${hide.status}, visible=${afterHide.items.length}`);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n==== 动态测试汇总：${passed}/${results.length} 通过 ====`);
const failed = results.filter((r) => !r.pass);
if (failed.length) { console.log('失败项：'); failed.forEach((f) => console.log(' - ' + f.name + ' | ' + f.evidence)); }
