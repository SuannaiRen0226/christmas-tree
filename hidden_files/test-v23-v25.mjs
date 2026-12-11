// 圣诞树 v2.3 专项测试（第六轮验收）
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-v23.mjs
import * as fs from 'node:fs';
import * as auth from '../site/functions/api/auth.js';
import * as blessings from '../site/functions/api/blessings.js';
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
function check(name, ok, detail = '') { results.push({ name, pass: ok }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`); }

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf-8');

// ---------- a. 默认显示名 ----------
{
  const env = makeEnv();
  // 未改名时默认树 meta displayName 为「…」
  const def = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('a1 未改名时默认树 displayName 为「…」', def.meta?.displayName === '…', `displayName=${def.meta?.displayName}`);
  check('a2 默认树标题不含 Nathan', !JSON.stringify(def.meta).includes('Nathan'), '');

  // 注册留空 displayName 返回「…」
  const reg = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'zoe', password: 'zoepass123', slug: 'zoe' }), env })).json();
  check('a3 注册留空 displayName 返回「…」', reg.user?.displayName === '…', `displayName=${reg.user?.displayName}`);

  // update_meta displayName "" 或 13 字返回 400，合法值返回 200
  const empty = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'update_meta', displayName: '' }, '1.2.3.4', bearer(reg.token)), env });
  check('a4 update_meta displayName "" 返回 400', empty.status === 400, `status=${empty.status}`);
  const long = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'update_meta', displayName: '一二三四五六七八九十十一十二十' }, '1.2.3.4', bearer(reg.token)), env });
  check('a5 update_meta displayName 13 字返回 400', long.status === 400, `status=${long.status}`);
  const okName = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'update_meta', displayName: '小舟' }, '1.2.3.4', bearer(reg.token)), env });
  const okData = await okName.json();
  check('a6 update_meta displayName 合法值返回 200 且写回', okName.status === 200 && okData.meta?.displayName === '小舟', `status=${okName.status}, displayName=${okData.meta?.displayName}`);
  const nonStr = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'update_meta', displayName: 123 }, '1.2.3.4', bearer(reg.token)), env });
  check('a7 update_meta displayName 非字符串返回 400', nonStr.status === 400, `status=${nonStr.status}`);
}

// ---------- b. inspect 权限收紧 ----------
{
  const env = makeEnv();
  const reg = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'carol', password: 'carolpass1', slug: 'carol' }), env })).json();
  await blessings.onRequestPost({ request: postReq('http://test/api/blessings?tree=carol', { nickname: '卡卡', content: '密封正文B', ornamentType: 'star', clientNonce: 'v23-b-1' }, '10.0.0.1'), env });
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  const itemId = list.items[0].id;

  const inspKey = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: itemId, confirmed: true }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const inspKeyData = await inspKey.json();
  check('b1 超级管理口令 inspect 返回 403 OWNER_ONLY', inspKey.status === 403 && inspKeyData.error === 'OWNER_ONLY', `status=${inspKey.status}, error=${inspKeyData.error}`);
  const inspOwner = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: itemId, confirmed: true }, '1.2.3.4', bearer(reg.token)), env });
  const inspOwnerData = await inspOwner.json();
  check('b2 树主会话 inspect confirmed:true 返回 200 带顶层 content', inspOwner.status === 200 && inspOwnerData.content === '密封正文B' && !('item' in inspOwnerData), `status=${inspOwner.status}, content=${inspOwnerData.content}`);
  const inspOwnerNo = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: itemId }, '1.2.3.4', bearer(reg.token)), env });
  check('b3 树主会话 inspect 无 confirmed 返回 400', inspOwnerNo.status === 400, `status=${inspOwnerNo.status}`);
  const hideKey = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'toggle_hide', id: itemId, hidden: true }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  check('b4 超级管理口令 toggle_hide 仍返回 200', hideKey.status === 200, `status=${hideKey.status}`);
  const metaKey = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', theme: 'midnight-pine' }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  check('b5 超级管理口令 update_meta 仍返回 200', metaKey.status === 200, `status=${metaKey.status}`);
}

// ---------- c. 默认树认领 ----------
{
  const env = makeEnv();
  // 预置默认树：meta（ownerUsername 为空、displayName「…」）+ 2 条祝福
  const seedMeta = { slug: 'nathan', ownerUsername: '', displayName: '…', theme: 'dusk-blue', topStar: 'star4', lightColor: 'warm', snowLevel: 'normal', musicId: 'christmas-star', createdAt: '2026-12-01T00:00:00.000Z', schemaVersion: 1 };
  await env.BLESSINGS.put('tree:nathan:meta', JSON.stringify(seedMeta));
  const seedList = [
    { id: 'seed-1', treeId: 'nathan', schemaVersion: 1, orderNo: 1, slotIndex: 0, nickname: '旧友甲', content: '认领前祝福一', ornamentType: 'star', createdAt: 1000, hidden: false },
    { id: 'seed-2', treeId: 'nathan', schemaVersion: 1, orderNo: 2, slotIndex: 1, nickname: '旧友乙', content: '认领前祝福二', ornamentType: 'bell', createdAt: 2000, hidden: false }
  ];
  await env.BLESSINGS.put('tree:nathan:blessings', JSON.stringify(seedList));

  const reg = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username: 'nathan', password: 'nathanpass1' }), env });
  const regData = await reg.json();
  check('c1 注册用户名 nathan 认领默认树返回 201', reg.status === 201 && regData.user?.slug === 'nathan', `status=${reg.status}, slug=${regData.user?.slug}`);
  const metaAfter = JSON.parse(await env.BLESSINGS.get('tree:nathan:meta'));
  check('c2 认领后 ownerUsername 变为 nathan', metaAfter.ownerUsername === 'nathan', `ownerUsername=${metaAfter.ownerUsername}`);
  const listAfter = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('c3 认领后原有 2 条祝福不丢失', listAfter.items.length === 2 && listAfter.items[0].nickname === '旧友甲', `count=${listAfter.items.length}`);
  check('c4 认领后主题等既有 meta 保留', metaAfter.theme === 'dusk-blue' && metaAfter.musicId === 'christmas-star', `theme=${metaAfter.theme}, musicId=${metaAfter.musicId}`);
  const login = await (await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'login', username: 'nathan', password: 'nathanpass1' }), env })).json();
  check('c5 认领后 nathan 可登录且 slug=nathan', login.ok === true && login.user?.slug === 'nathan', `ok=${login.ok}, slug=${login.user?.slug}`);
  const insp = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'inspect', id: 'seed-1', confirmed: true }, '1.2.3.4', bearer(login.token)), env });
  const inspData = await insp.json();
  check('c6 认领后树主可核查原有祝福正文', insp.status === 200 && inspData.content === '认领前祝福一', `status=${insp.status}`);
}

// ---------- d. BUG-2 / O-1 / O-2 / BUG-1 静态核对 ----------
{
  // BUG-2：挂件热区 + 未解锁弹窗分支（不含正文）、解锁后进阅读页
  const ornStart = html.indexOf("$('ornamentsLayer').addEventListener('click'");
  const ornSection = html.slice(ornStart, ornStart + 2600);
  check('d1[v2.5] 挂件内有透明点击热区 r=22', html.includes('<circle cx="0" cy="0" r="22" fill="transparent" />'), '');
  check('d2[v2.5] 未解锁点击走 openModal 弹窗且含署名、挂件、序号、拆封倒计时', ornSection.includes('openModal(') && ornSection.includes('item.nickname') && ornSection.includes('item.orderNo') && ornSection.includes('距离 12 月 24 日 20:00 拆封还有'), '');
  check('d3[v2.5] 未解锁弹窗分支不含正文变量', !ornSection.includes('item.content'), '');
  check('d4[v2.5] 解锁后点击进拆封阅读（触发 openRevealBtn）', ornSection.includes('state.unlocked') && ornSection.includes("$('openRevealBtn').click()"), '');

  // O-1：独立 #view-not-found，404 时切换
  check('d5[v2.5] 存在独立 #view-not-found 视图', html.includes('id="view-not-found"') && html.includes('这棵圣诞树还没有种下'), '');
  const loadFn = html.slice(html.indexOf('async function loadTree('), html.indexOf('async function loadTree(') + 700);
  check('d6[v2.5] loadTree 收到 404 切到未找到页', loadFn.includes('status === 404') && loadFn.includes("showView('view-not-found')"), '');

  // O-2：置灰曲目无「（默认）」叠加、仅可用且匹配才标「当前已选」
  const musicFn = html.slice(html.indexOf('function renderMusicPicker'), html.indexOf('function renderMusicPicker') + 2400);
  check('d7[v2.5] 置灰曲目标注为「音频未提供，暂不可选」', musicFn.includes('音频未提供，暂不可选'), '');
  check('d8[v2.5] 仅可用且匹配才标「当前已选」', musicFn.includes('const selected = !disabled && m.id === currentId') && musicFn.includes('当前已选'), '');
  check('d9[v2.5] 歌单区无「（默认）」叠加文案', !musicFn.includes('（默认）'), '');

  // BUG-1：登录表单 input 有 name 属性、提交读 DOM 实际值
  check('d10 登录/注册表单 4 个 input 均有 name 属性', ['name="username"', 'name="password"', 'name="displayName"', 'name="slug"'].every((s) => html.includes(s)), '');
  const submitFn = html.slice(html.indexOf("$('authModalForm').onsubmit"), html.indexOf("$('authModalForm').onsubmit") + 1200);
  check('d11[v2.5] 登录提交读 DOM 实际值（FormData + fd.get）', submitFn.includes("new FormData($('authModalForm'))") && submitFn.includes("fd.get('username')") && submitFn.includes("fd.get('password')"), '');
}

// ---------- e. 隐私文案三处 ----------
{
  const note = '内容经加密传输并密封保存，平安夜 20:00 前无人可查看；解锁后也只有登录的树主才能打开，连树主本人不登录也看不到。';
  const occurrences = html.split(note).length - 1;
  check('e1 首页、写祝福页、解锁阅读页三处均含隐私说明', occurrences >= 3, `occurrences=${occurrences}`);
  check('e2 隐私文案含加密传输与登录查看两点', note.includes('加密传输') && note.includes('只有登录的树主才能打开'), '');
  // 三处分别位于不同视图内：home / write / reader
  const homeIdx = html.indexOf('id="view-home"');
  const writeIdx = html.indexOf('id="view-write"');
  const readerIdx = html.indexOf('id="view-open"');
  const positions = [];
  let from = 0;
  while (true) { const i = html.indexOf(note, from); if (i === -1) break; positions.push(i); from = i + 1; }
  const inHome = positions.some((p) => p > homeIdx && p < writeIdx);
  const inWrite = positions.some((p) => p > writeIdx && p < readerIdx);
  const inReader = positions.some((p) => p > readerIdx);
  check('e3 三处文案分别位于首页/写祝福页/阅读页视图内', inHome && inWrite && inReader, `home=${inHome} write=${inWrite} reader=${inReader}`);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n==== v2.3 专项汇总：${passed}/${results.length} 通过 ====`);
if (passed !== results.length) process.exitCode = 1;
