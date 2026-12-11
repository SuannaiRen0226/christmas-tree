// R-1 专项（v2.4 第七轮）：注册不传 slug 时 slug 应由用户名派生；nathan 认领优先
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-r1-v24.mjs
import * as auth from '../site/functions/api/auth.js';
import * as blessings from '../site/functions/api/blessings.js';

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
function postReq(url, body, ip = '1.2.3.4') {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body) });
}
function getReq(url) { return new Request(url); }
const results = [];
function check(name, cond, ev) { results.push({ name, pass: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${ev}`); }

// R1.1：不传 slug 注册 lin_2026 → 201，slug=lin-2026
{
  const env = makeEnv();
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'lin_2026', password: 'password123' }), env });
  const d = await r.json();
  check('R1.1 不传 slug 注册 lin_2026 返回 201 且 slug=lin-2026', r.status === 201 && d.user?.slug === 'lin-2026', `status=${r.status}, slug=${d.user?.slug}`);
  const tree = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=lin-2026'), env })).json();
  check('R1.2 派生树可访问，meta.slug=lin-2026', tree.meta?.slug === 'lin-2026', `slug=${tree.meta?.slug}`);
}

// R1.3：下划线转连字符，多下划线与大小写
{
  const env = makeEnv();
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'Xiao_Zhou_88', password: 'password123' }), env });
  const d = await r.json();
  check('R1.3 注册 Xiao_Zhou_88 不传 slug → slug=xiao-zhou-88', r.status === 201 && d.user?.slug === 'xiao-zhou-88', `status=${r.status}, slug=${d.user?.slug}`);
}

// R1.4：显式传 slug 仍优先使用传入值
{
  const env = makeEnv();
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'bob_2026', password: 'password123', slug: 'my-tree' }), env });
  const d = await r.json();
  check('R1.4 显式 slug=my-tree 优先于派生', r.status === 201 && d.user?.slug === 'my-tree', `status=${r.status}, slug=${d.user?.slug}`);
}

// R1.5：非 nathan 用户显式抢 slug=nathan 仍被拒
{
  const env = makeEnv();
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'mallory', password: 'password123', slug: 'nathan' }), env });
  const d = await r.json();
  check('R1.5 非 nathan 用户显式 slug=nathan 被拒 400', r.status === 400, `status=${r.status}, error=${d.error}`);
}

// R1.6：nathan 不传 slug 认领默认树，已有祝福数不变
{
  const env = makeEnv();
  await env.BLESSINGS.put('tree:nathan:meta', JSON.stringify({ slug: 'nathan', ownerUsername: '', displayName: '…', theme: 'dusk-blue', topStar: 'star4', lightColor: 'warm', snowLevel: 'normal', musicId: 'christmas-star', createdAt: '2026-12-01T00:00:00.000Z', schemaVersion: 1 }));
  await env.BLESSINGS.put('tree:nathan:blessings', JSON.stringify([
    { id: 'seed-1', treeId: 'nathan', schemaVersion: 1, orderNo: 1, slotIndex: 0, nickname: '旧友甲', content: '认领前祝福一', ornamentType: 'star', createdAt: 1000, hidden: false },
    { id: 'seed-2', treeId: 'nathan', schemaVersion: 1, orderNo: 2, slotIndex: 1, nickname: '旧友乙', content: '认领前祝福二', ornamentType: 'bell', createdAt: 2000, hidden: false }
  ]));
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'nathanpass1' }), env });
  const d = await r.json();
  check('R1.6 注册 nathan 不传 slug 返回 201 认领 slug=nathan', r.status === 201 && d.user?.slug === 'nathan', `status=${r.status}, slug=${d.user?.slug}`);
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('R1.7 认领后已有 2 条祝福不变', list.items?.length === 2, `count=${list.items?.length}`);
}

const passed = results.filter(r => r.pass).length;
console.log(`\n==== R-1 专项汇总：${passed}/${results.length} 通过 ====`);
if (passed !== results.length) console.log('失败项：\n' + results.filter(r => !r.pass).map(r => ' - ' + r.name).join('\n'));
