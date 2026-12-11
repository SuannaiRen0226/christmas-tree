// 圣诞树 v2 接口动态测试（第三轮验收）
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-api-v2.mjs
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
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}
function getReq(url, extraHeaders = {}) {
  return new Request(url, { headers: extraHeaders });
}
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const adminKey = (k) => ({ 'X-Admin-Key': k });

const results = [];
function check(name, cond, evidence) {
  results.push({ name, pass: !!cond, evidence });
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${evidence}`);
}

const realNow = Date.now.bind(Date);
const UNLOCK_AT = Date.parse('2026-12-24T20:00:00+08:00');

// ---------- 场景 T1：注册 / 登录 / 登出 ----------
let aliceToken = '';
{
  const env = makeEnv();
  const reg = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'alice', password: 'secret123' }), env });
  const regData = await reg.json();
  check('T1.1 注册 alice 返回 201 且签发 token、slug=alice', reg.status === 201 && regData.ok === true && typeof regData.token === 'string' && regData.token.length === 64 && regData.user?.slug === 'alice',
    `status=${reg.status}, slug=${regData.user?.slug}, tokenLen=${regData.token?.length}`);
  aliceToken = regData.token;

  const treeRes = await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=alice'), env });
  const treeData = await treeRes.json();
  check('T1.2 注册后自动创建树，GET ?tree=alice 返回 200 且 meta.slug=alice', treeRes.status === 200 && treeData.meta?.slug === 'alice',
    `status=${treeRes.status}, meta=${JSON.stringify(treeData.meta?.slug)}`);

  const stored = JSON.parse(await env.BLESSINGS.get('user:alice'));
  check('T1.3 密码以加盐哈希存储（非明文、有 salt、哈希 64  hex）', stored.passwordHash !== 'secret123' && typeof stored.salt === 'string' && stored.salt.length === 32 && /^[0-9a-f]{64}$/.test(stored.passwordHash),
    `saltLen=${stored.salt?.length}, hashPrefix=${stored.passwordHash?.slice(0, 8)}`);

  const dup = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'alice', password: 'otherpass1' }), env });
  check('T1.4 重复注册同用户名被拒 409', dup.status === 409, `status=${dup.status}`);

  const dupSlug = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'alice2', password: 'otherpass1', slug: 'alice' }), env });
  check('T1.5 注册占用中的 slug 被拒 409', dupSlug.status === 409, `status=${dupSlug.status}`);

  const reserved = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'otherpass1' }), env });
  const reservedData = await reserved.json();
  check('T1.6[v2.3+] 注册 nathan 认领默认树 201', reserved.status === 201 && reservedData.user?.slug === 'nathan', `status=${reserved.status}, slug=${reservedData.user?.slug}`);

  const shortUser = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'ab', password: 'otherpass1' }), env });
  check('T1.7 用户名 2 位被拒 400', shortUser.status === 400, `status=${shortUser.status}`);
  const badUser = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'a b', password: 'otherpass1' }), env });
  check('T1.8 用户名含空格被拒 400', badUser.status === 400, `status=${badUser.status}`);
  const weakPw = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'bob', password: '12345' }), env });
  check('T1.9 密码 5 位被拒 400', weakPw.status === 400, `status=${weakPw.status}`);
  const shortSlug = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'carol', password: 'otherpass1', slug: 'x' }), env });
  check('T1.10 slug 1 位被拒 400', shortSlug.status === 400, `status=${shortSlug.status}`);

  const badLogin = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'login', username: 'alice', password: 'wrongpass' }), env });
  check('T1.11 登录错密码被拒 401', badLogin.status === 401, `status=${badLogin.status}`);
  const noUser = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'login', username: 'ghost', password: 'whatever1' }), env });
  check('T1.12 登录不存在用户被拒 401', noUser.status === 401, `status=${noUser.status}`);

  const login = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'login', username: 'alice', password: 'secret123' }), env });
  const loginData = await login.json();
  check('T1.13 登录对密码返回 200 且签发新 token', login.status === 200 && loginData.ok === true && typeof loginData.token === 'string' && loginData.token !== aliceToken,
    `status=${login.status}`);

  const me = await auth.onRequestGet({ request: getReq('http://test/api/auth', bearer(loginData.token)), env });
  const meData = await me.json();
  check('T1.14 持有效 token 校验返回 authenticated=true、slug=alice', meData.authenticated === true && meData.user?.slug === 'alice',
    `authenticated=${meData.authenticated}, slug=${meData.user?.slug}`);
  const meBad = await auth.onRequestGet({ request: getReq('http://test/api/auth', bearer('00'.repeat(24))), env });
  const meBadData = await meBad.json();
  check('T1.15 持无效 token 校验返回 authenticated=false', meBadData.authenticated === false, `authenticated=${meBadData.authenticated}`);

  const logout = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'logout' }, '1.2.3.4', bearer(loginData.token)), env });
  const meAfter = await auth.onRequestGet({ request: getReq('http://test/api/auth', bearer(loginData.token)), env });
  const meAfterData = await meAfter.json();
  check('T1.16 登出后 token 失效', logout.status === 200 && meAfterData.authenticated === false,
    `logoutStatus=${logout.status}, authenticated=${meAfterData.authenticated}`);

  const badJson = await auth.onRequestPost({ request: postReq('http://test/api/auth', 'null'), env });
  check('T1.17 auth 对 null 请求体返回 400（非 500）', badJson.status === 400, `status=${badJson.status}`);
  const unknown = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'dance', username: 'alice', password: 'secret123' }), env });
  check('T1.18 未知 action 返回 400', unknown.status === 400, `status=${unknown.status}`);
}

// ---------- 场景 T2：树隔离 ----------
{
  const env = makeEnv();
  const rcRes = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'carol', password: 'carolpass1' }), env });
  const rdRes = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'dave', password: 'davepass1' }), env });
  const rc = await rcRes.json(); const rd = await rdRes.json();
  check('T2.0 carol 与 dave 注册成功', rcRes.status === 201 && rdRes.status === 201, `carol=${rcRes.status}, dave=${rdRes.status}`);
  const carolToken = rc.token; const daveToken = rd.token;

  const p1 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=carol', { nickname: '卡卡', content: '给 carol 的祝福', ornamentType: 'star', clientNonce: 'n-carol-1' }, '10.0.0.1'), env });
  const p2 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=dave', { nickname: '戴戴', content: '给 dave 的祝福', ornamentType: 'bell', clientNonce: 'n-dave-1' }, '10.0.0.2'), env });
  check('T2.1 两树各自提交祝福均 201', p1.status === 201 && p2.status === 201, `carol=${p1.status}, dave=${p2.status}`);

  const lc = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  const ld = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=dave'), env })).json();
  const ln = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings'), env })).json();
  check('T2.2 GET carol 只含 carol 的 1 条', lc.items.length === 1 && lc.items[0].nickname === '卡卡', `count=${lc.items.length}`);
  check('T2.3 GET dave 只含 dave 的 1 条', ld.items.length === 1 && ld.items[0].nickname === '戴戴', `count=${ld.items.length}`);
  check('T2.4 GET 缺省（nathan）不串入其他树内容', ln.items.length === 0, `count=${ln.items.length}`);
  check('T2.5 列表项带 treeId 与 schemaVersion: 1', lc.items[0].treeId === 'carol' && lc.items[0].schemaVersion === 1,
    `treeId=${lc.items[0].treeId}, schema=${lc.items[0].schemaVersion}`);

  const ghost = await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nosuchtree'), env });
  check('T2.6 GET 不存在的树返回 404', ghost.status === 404, `status=${ghost.status}`);
  const ghostPost = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nosuchtree', { nickname: '幽灵', content: '你好', ornamentType: 'star' }, '10.0.0.3'), env });
  check('T2.7 POST 不存在的树返回 404', ghostPost.status === 404, `status=${ghostPost.status}`);

  const rc1 = await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=carol'), env });
  const rc2 = await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=dave'), env });
  check('T2.8 reveal 未解锁时两树都 403', rc1.status === 403 && rc2.status === 403, `carol=${rc1.status}, dave=${rc2.status}`);

  Date.now = () => UNLOCK_AT + 3600_000;
  const u1 = await (await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=carol', bearer(carolToken)), env })).json();
  const u2 = await (await reveal.onRequestGet({ request: getReq('http://test/api/reveal?tree=dave', bearer(daveToken)), env })).json();
  check('T2.9 解锁后 reveal carol 只返回自己的正文', u1.items.length === 1 && u1.items[0].content === '给 carol 的祝福', `count=${u1.items.length}`);
  check('T2.10 解锁后 reveal dave 只返回自己的正文', u2.items.length === 1 && u2.items[0].content === '给 dave 的祝福', `count=${u2.items.length}`);
  Date.now = realNow;
}

// ---------- 场景 T3：管理双轨与 update_meta ----------
{
  const env = makeEnv();
  const rc = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'carol', password: 'carolpass1' }), env })).json();
  const rd = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'dave', password: 'davepass1' }), env })).json();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=carol', { nickname: '卡卡', content: '密封正文 carol', ornamentType: 'star', clientNonce: 'n-t3-1' }, '10.1.0.1'), env });
  const carolList = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  const itemId = carolList.items[0].id;

  const own = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=carol', bearer(rc.token)), env });
  const ownData = await own.json();
  check('T3.1 树主 Session 管理自己的树 200', own.status === 200, `status=${own.status}`);
  check('T3.2 管理列表未解锁时不含正文', !!ownData.items?.[0] && !('content' in ownData.items[0]), `keys=${ownData.items?.[0] ? Object.keys(ownData.items[0]).join(',') : 'none'}`);

  const cross = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=dave', bearer(rc.token)), env });
  check('T3.3 树主 Session 管别人的树被拒 403', cross.status === 403, `status=${cross.status}`);

  const noAuth = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=carol'), env });
  check('T3.4 无任何凭证管理被拒 401', noAuth.status === 401, `status=${noAuth.status}`);

  const superGet = await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=dave', adminKey(ADMIN_KEY)), env });
  check('T3.5 超级管理员 ADMIN_KEY 可管理任意树 200', superGet.status === 200, `status=${superGet.status}`);

  const badTheme = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', theme: 'hot-pink' }, '1.2.3.4', bearer(rc.token)), env });
  check('T3.6 update_meta 非法主题值被拒 400', badTheme.status === 400, `status=${badTheme.status}`);
  const goodTheme = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', theme: 'midnight-pine', topStar: 'moon', lightColor: 'ice-white', snowLevel: 'off' }, '1.2.3.4', bearer(rc.token)), env });
  const goodThemeData = await goodTheme.json();
  check('T3.7 update_meta 合法预设通过且写回 meta', goodTheme.status === 200 && goodThemeData.meta?.theme === 'midnight-pine' && goodThemeData.meta?.topStar === 'moon' && goodThemeData.meta?.lightColor === 'ice-white' && goodThemeData.meta?.snowLevel === 'off',
    `status=${goodTheme.status}, meta=${JSON.stringify(goodThemeData.meta)}`);
  const badMusic = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', musicId: 'meet' }, '1.2.3.4', bearer(rc.token)), env });
  check('T3.8 update_meta 未提供音频的 musicId 被拒 400', badMusic.status === 400, `status=${badMusic.status}`);
  const goodMusic = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', musicId: 'prank' }, '1.2.3.4', bearer(rc.token)), env });
  check('T3.9 update_meta musicId=prank 通过', goodMusic.status === 200, `status=${goodMusic.status}`);
  const badLight = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', lightColor: 'rainbow' }, '1.2.3.4', bearer(rc.token)), env });
  check('T3.10 update_meta 非法灯色被拒 400', badLight.status === 400, `status=${badLight.status}`);

  const inspNo = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: itemId }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  check('T3.11[v2.3+] 超级管理员 inspect 返回 403 OWNER_ONLY', inspNo.status === 403 && (await inspNo.json()).error === 'OWNER_ONLY', `status=${inspNo.status}`);
  const inspYes = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: itemId, confirmed: true }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const inspYesData = await inspYes.json();
  check('T3.12[v2.3+] 超级管理员 inspect 带 confirmed 也返回 403 OWNER_ONLY', inspYes.status === 403 && inspYesData.error === 'OWNER_ONLY', `status=${inspYes.status}, error=${inspYesData.error}`);

  const hide = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'toggle_hide', id: itemId, hidden: true }, '1.2.3.4', bearer(rc.token)), env });
  const afterHide = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  check('T3.13 树主隐藏后公开列表立即消失', hide.status === 200 && afterHide.items.length === 0, `hide=${hide.status}, visible=${afterHide.items.length}`);
  const unhide = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'toggle_hide', id: itemId, hidden: false }, '1.2.3.4', bearer(rc.token)), env });
  const afterUnhide = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  check('T3.14 树主恢复后公开列表重新出现', unhide.status === 200 && afterUnhide.items.length === 1, `unhide=${unhide.status}, visible=${afterUnhide.items.length}`);
}

// ---------- 场景 T4：v1 旧键回退兼容 ----------
{
  const env = makeEnv();
  const legacy = [
    { id: 'legacy-1', treeId: 'nathan', schemaVersion: 1, orderNo: 1, slotIndex: 0, nickname: '旧友甲', content: '旧键祝福一', ornamentType: 'star', createdAt: 1000, hidden: false },
    { id: 'legacy-2', treeId: 'nathan', schemaVersion: 1, orderNo: 2, slotIndex: 1, nickname: '旧友乙', content: '旧键祝福二', ornamentType: 'bell', createdAt: 2000, hidden: false }
  ];
  await env.BLESSINGS.put('blessings:list', JSON.stringify(legacy));

  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings'), env })).json();
  check('T4.1 缺省 tree=nathan 的 GET 能读到旧键 2 条', list.items.length === 2, `count=${list.items.length}`);
  check('T4.2 旧键读出的列表不含 content', list.items.every((x) => !('content' in x)), `keys=${list.items[0] ? Object.keys(list.items[0]).join(',') : 'none'}`);

  const claimN = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'nathanpass1' }), env })).json();
  Date.now = () => UNLOCK_AT + 3600_000;
  const rv = await (await reveal.onRequestGet({ request: getReq('http://test/api/reveal', bearer(claimN.token)), env })).json();
  check('T4.3[v2.3+] 树主登录后 reveal 旧键返回 2 条正文', rv.items.length === 2 && rv.items[0].content === '旧键祝福一', `count=${rv.items.length}`);
  Date.now = realNow;

  const post = await blessings.onRequestPost({ request: postReq('http://test/api/blessings', { nickname: '新人', content: '迁移前的新祝福', ornamentType: 'ball', clientNonce: 'n-t4-1' }, '10.2.0.1'), env });
  check('T4.4 迁移前向默认树提交新祝福 201', post.status === 201, `status=${post.status}`);
  const after = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings'), env })).json();
  check('T4.5 提交后旧键 2 条仍可见（共 3 条）', after.items.length === 3, `count=${after.items.length}, names=${after.items.map((x) => x.nickname).join(',')}`);
  const rawNew = await env.BLESSINGS.get('tree:nathan:blessings');
  const rawLegacy = await env.BLESSINGS.get('blessings:list');
  check('T4.6 旧键 blessings:list 数据本身未被覆盖删除', rawLegacy !== null && JSON.parse(rawLegacy).length === 2, `legacyLen=${rawLegacy ? JSON.parse(rawLegacy).length : 'null'}`);
}

// ---------- 场景 T5：v1.1 回归子集 ----------
{
  const env = makeEnv();
  const longNick = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '一二三四五六七八九十甲', content: '你好', ornamentType: 'star' }), env });
  check('T5.1 昵称超 10 字仍被拒 400', longNick.status === 400, `status=${longNick.status}`);
  const longContent = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿哲', content: '好'.repeat(201), ornamentType: 'bell' }), env });
  check('T5.2 正文超 200 字仍被拒 400', longContent.status === 400, `status=${longContent.status}`);
  const badWord = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿哲', content: '你个傻逼', ornamentType: 'star' }), env });
  check('T5.3 脏词仍被拦截 400', badWord.status === 400, `status=${badWord.status}`);
  const repeat = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '阿哲', content: 'a'.repeat(30), ornamentType: 'star' }), env });
  check('T5.4 25+ 重复字符仍被拦截 400', repeat.status === 400, `status=${repeat.status}`);
  const nullBody = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', 'null'), env });
  check('T5.5 null 请求体仍返回 400（非 500）', nullBody.status === 400, `status=${nullBody.status}`);

  const payload = { nickname: '幂等', content: '同一条', ornamentType: 'letter', clientNonce: 'n-t5-1' };
  const r1 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', payload, '10.3.0.1'), env });
  const r2 = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', payload, '10.3.0.1'), env });
  const d1 = await r1.json(); const d2 = await r2.json();
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('T5.6 同 nonce 幂等（同 id、列表 1 条）', d1.item?.id === d2.item?.id && list.items.length === 1, `count=${list.items.length}`);

  const env2 = makeEnv();
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=nathan', { nickname: '路人' + i, content: '第' + i + '条', ornamentType: 'ball', clientNonce: 'n-t5-r' + i }, '9.9.9.9'), env: env2 });
    statuses.push(r.status);
  }
  check('T5.7 同 IP 第 6 次提交仍被限流 429', statuses.slice(0, 5).every((s) => s === 201) && statuses[5] === 429, `statuses=${statuses.join(',')}`);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n==== 动态测试汇总：${passed}/${results.length} 通过 ====`);
const failed = results.filter((r) => !r.pass);
if (failed.length) { console.log('失败项：'); failed.forEach((f) => console.log(' - ' + f.name + ' | ' + f.evidence)); }
