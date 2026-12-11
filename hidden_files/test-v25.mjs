// 圣诞树 v2.5 专项测试（第八轮验收）
// 运行：node ~/workspace/goals/goal-8/hidden_files/test-v25.mjs
import * as fs from 'node:fs';
import * as auth from '../site/functions/api/auth.js';
import * as blessings from '../site/functions/api/blessings.js';
import * as reveal from '../site/functions/api/reveal.js';
import * as admin from '../site/functions/api/admin.js';
import * as feedback from '../site/functions/api/feedback.js';
import * as report from '../site/functions/api/report.js';
import * as music from '../site/functions/api/music.js';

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
class FakeR2 {
  constructor() { this.map = new Map(); }
  async put(k, v, _o) { this.map.set(k, v instanceof ArrayBuffer ? v : await new Response(v).arrayBuffer()); }
  async get(k, opts) {
    if (!this.map.has(k)) return null;
    const buf = this.map.get(k);
    if (opts && opts.range) {
      const { offset, length } = opts.range;
      return { body: buf.slice(offset, offset + length), size: buf.byteLength };
    }
    return { body: buf, size: buf.byteLength };
  }
  async delete(k) { this.map.delete(k); }
}

const ADMIN_KEY = 'test-admin-key-123';
// 固定测试用 32 字节 Base64 密钥（与生产密钥格式一致）
const BLESSING_KEY = Buffer.from('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff', 'hex').toString('base64');
function makeEnv(withKey = false, withR2 = false) {
  const env = { BLESSINGS: new FakeKV(), ADMIN_KEY };
  if (withKey) env.BLESSING_KEY = BLESSING_KEY;
  if (withR2) env.MUSIC_UPLOADS = new FakeR2();
  return env;
}
function postReq(url, body, ip = '1.2.3.4', extra = {}) {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
function putReq(url, body, ip = '1.2.3.4', extra = {}) {
  return new Request(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extra }, body: JSON.stringify(body) });
}
function delReq(url, body, ip = '1.2.3.4', extra = {}) {
  return new Request(url, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extra }, body: body ? JSON.stringify(body) : undefined });
}
function getReq(url, extra = {}) { return new Request(url, { headers: extra }); }
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const adminKey = (k) => ({ 'X-Admin-Key': k });

const results = [];
function check(name, cond, ev = '') { results.push({ name, pass: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'} | ${name} | ${ev}`); }

async function register(env, username, password = 'pass1234', extra = {}) {
  const r = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'register', username, password, ...extra }), env });
  return r.json();
}
async function submit(env, tree, body, ip = '10.0.0.1') {
  const r = await blessings.onRequestPost({ request: postReq(`http://test/api/blessings?tree=${tree}`, body, ip), env });
  return { status: r.status, data: await r.json() };
}

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf-8');

// ---------- ① 两首翻唱版切换可用 ----------
{
  const env = makeEnv();
  const fresh = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S1 默认 musicId 为 christmas-star（切换前）', fresh.meta?.musicId === 'christmas-star', `musicId=${fresh.meta?.musicId}`);
  for (const id of ['white-christmas', 'last-christmas']) {
    const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: id }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
    const d = await r.json();
    check(`S1 翻唱版 ${id} 切换通过 200`, r.status === 200 && d.meta?.musicId === id, `status=${r.status}`);
  }
  for (const id of ['christmas-star', 'aegean']) {
    const r = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'update_meta', musicId: id }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
    const d = await r.json();
    check(`S1 ${id} 仍无音频 400 MUSIC_UNAVAILABLE`, r.status === 400 && d.error === 'MUSIC_UNAVAILABLE', `status=${r.status}, error=${d.error}`);
  }
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  const cat = list.musicCatalog || [];
  check('S1 歌单返回 5 首且顺序正确', cat.map(m => m.id).join(',') === 'christmas-star,aegean,prank,white-christmas,last-christmas', `ids=${cat.map(m => m.id).join(',')}`);
  check('S1 两首翻唱 available=true 且 cover=true', cat.filter(m => m.cover).length === 2 && cat.filter(m => m.cover).every(m => m.available === true), `covers=${JSON.stringify(cat.filter(m => m.cover).map(m => m.id))}`);

}

// ---------- ② 意见反馈 ----------
{
  const env = makeEnv();
  const owner = await register(env, 'carol', 'carolpass1');
  const sts = [];
  for (let i = 0; i < 6; i++) {
    const r = await feedback.onRequestPost({ request: postReq('http://test/api/feedback?tree=carol', { nickname: '访客', content: '反馈第' + i + '条' }, '9.9.9.9'), env });
    sts.push(r.status);
  }
  check('S2 反馈前 5 次 201、第 6 次 429', sts.slice(0, 5).every(s => s === 201) && sts[5] === 429, `statuses=${sts.join(',')}`);
  const own = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=carol', bearer(owner.token)), env })).json();
  check('S2 树主后台可见反馈正文', own.feedback?.length === 5 && own.feedback[0]?.content === '反馈第0条', `count=${own.feedback?.length}`);
  const site = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?scope=site', adminKey(ADMIN_KEY)), env })).json();
  const siteText = JSON.stringify(site);
  check('S2 站主总览只见反馈计数、不含正文', site.stats?.totalFeedback === 5 && !siteText.includes('反馈第0条'), `totalFeedback=${site.stats?.totalFeedback}`);
  const superTree = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=carol', adminKey(ADMIN_KEY)), env })).json();
  check('S2 站主看单树后台反馈为空数组', Array.isArray(superTree.feedback) && superTree.feedback.length === 0, `len=${superTree.feedback?.length}`);
  const bad = await feedback.onRequestPost({ request: postReq('http://test/api/feedback?tree=carol', { content: 'x'.repeat(501) }, '9.9.9.8'), env });
  check('S2 反馈超 500 字被拒 400', bad.status === 400, `status=${bad.status}`);
}

// ---------- ③ /nathan 路由与分权 ----------
{
  check('S3 前端路由识别 /nathan 进入管理视图', html.includes("path === '/nathan'"), 'route check');
  const publicHtml = html.split('<!-- VIEW: HIDDEN ADMIN CONSOLE')[0];
  check('S3 公开页面区无 /nathan 入口链接', !publicHtml.includes('/nathan') && !publicHtml.includes('管理后台'), 'no public link');
  const env = makeEnv();
  const owner = await register(env, 'carol', 'carolpass1');
  await submit(env, 'carol', { nickname: '卡卡', content: '密封正文S3', ornamentType: 'star', clientNonce: 's3-1' });
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  const id = list.items[0].id;
  const inspSuper = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id, confirmed: true }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const inspSuperData = await inspSuper.json();
  check('S3 站主 inspect 返回 403 OWNER_ONLY', inspSuper.status === 403 && inspSuperData.error === 'OWNER_ONLY', `status=${inspSuper.status}`);
  const inspOwner = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id, confirmed: true }, '1.2.3.4', bearer(owner.token)), env });
  const inspOwnerData = await inspOwner.json();
  check('S3 树主 inspect 返回 200 带正文', inspOwner.status === 200 && inspOwnerData.content === '密封正文S3', `status=${inspOwner.status}`);
  const site = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?scope=site', adminKey(ADMIN_KEY)), env })).json();
  check('S3 站主总览含统计、排行与树列表', site.stats && Array.isArray(site.rankings) && Array.isArray(site.trees) && site.trees.some(x => x.slug === 'carol'), `trees=${site.trees?.length}, rankings=${site.rankings?.length}`);
  const noAuth = await admin.onRequestGet({ request: getReq('http://test/api/admin?scope=site'), env });
  check('S3 无凭证看总览被拒 401', noAuth.status === 401, `status=${noAuth.status}`);
  const ownerSite = await admin.onRequestGet({ request: getReq('http://test/api/admin?scope=site', bearer(owner.token)), env });
  const ownerSiteData = await ownerSite.json();
  // F-25-5（第九轮）：非站主请求 scope=site 一律 403（原第八轮期望 200 自带单树数据已作废）
  check('S3[F-25-5] 树主 scope=site 被拒 403 SUPERADMIN_ONLY', ownerSite.status === 403 && ownerSiteData.error === 'SUPERADMIN_ONLY', `status=${ownerSite.status}, error=${ownerSiteData.error}`);
}

// ---------- ④ AES-256-GCM 加密 ----------
{
  // 有密钥：落库 enc:1
  const env = makeEnv(true);
  const owner = await register(env, 'carol', 'carolpass1');
  const { status, data } = await submit(env, 'carol', { nickname: '卡卡', content: '加密正文S4', ornamentType: 'star', clientNonce: 's4-1' });
  check('S4 有密钥时提交 201', status === 201, `status=${status}`);
  const raw = JSON.parse(await env.BLESSINGS.get('tree:carol:blessings'));
  const rec = raw[0];
  check('S4 落库为 enc:1 + iv + ciphertext 且 content 为空', rec.enc === 1 && typeof rec.iv === 'string' && rec.iv.length > 0 && typeof rec.ciphertext === 'string' && rec.ciphertext.length > 0 && rec.content === '', `enc=${rec.enc}, ivLen=${rec.iv?.length}, ctLen=${rec.ciphertext?.length}`);
  check('S4 密文不含明文', !JSON.stringify(rec).includes('加密正文S4'), 'no plaintext in record');
  const insp = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'inspect', id: rec.id, confirmed: true }, '1.2.3.4', bearer(owner.token)), env });
  const inspData = await insp.json();
  check('S4 树主 inspect 解密正确', insp.status === 200 && inspData.content === '加密正文S4', `status=${insp.status}, content=${inspData.content}`);
  const pub = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  check('S4 公开列表仍不含正文', pub.items.length === 1 && !('content' in pub.items[0]), 'ok');
  // AAD 绑定：密文搬到另一棵树应解密失败
  const other = await register(env, 'dave', 'davepass1');
  const tampered = [{ ...rec }];
  await env.BLESSINGS.put('tree:dave:blessings', JSON.stringify(tampered));
  const inspT = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=dave', { action: 'inspect', id: rec.id, confirmed: true }, '1.2.3.4', bearer(other.token)), env });
  check('S4 跨树搬运密文解密失败 500 DECRYPT_FAILED', inspT.status === 500 && (await inspT.json()).error === 'DECRYPT_FAILED', `status=${inspT.status}`);
  // 旧明文记录可读
  const env2 = makeEnv(true);
  await env2.BLESSINGS.put('tree:nathan:blessings', JSON.stringify([
    { id: 'legacy-1', treeId: 'nathan', schemaVersion: 1, orderNo: 1, slotIndex: 0, nickname: '旧友', content: '旧明文祝福', ornamentType: 'star', createdAt: 1000, hidden: false }
  ]));
  const owner2 = await register(env2, 'nathan', 'nathanpass1');
  const insp2 = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=nathan', { action: 'inspect', id: 'legacy-1', confirmed: true }, '1.2.3.4', bearer(owner2.token)), env: env2 });
  const insp2Data = await insp2.json();
  check('S4 旧明文记录 inspect 可读', insp2.status === 200 && insp2Data.content === '旧明文祝福', `status=${insp2.status}`);
  // 无密钥：落库 enc:0 明文
  const env3 = makeEnv(false);
  await submit(env3, 'nathan', { nickname: '阿明', content: '无密钥正文', ornamentType: 'star', clientNonce: 's4-2' });
  const raw3 = JSON.parse(await env3.BLESSINGS.get('tree:nathan:blessings'));
  check('S4 无密钥时落库 enc:0 且 content 为明文', raw3[0].enc === 0 && raw3[0].content === '无密钥正文', `enc=${raw3[0].enc}`);
  // 隐私页一屏文案
  const privStart = html.indexOf('<h3>隐私说明</h3>');
  const priv = html.slice(privStart, privStart + 3000);
  check('S4 隐私页写清 TLS 1.3 / AES-256-GCM / PBKDF2 / 2027-01-31', priv.includes('TLS 1.3') && priv.includes('AES-256-GCM') && priv.includes('PBKDF2') && priv.includes('2027-01-31'), 'privacy copy');
}

// ---------- ⑤ 拆封倒计时 ----------
{
  check('S5 树页有拆封倒计时文案', html.includes('距离 12 月 24 日 20:00 拆封还有'), 'countdown copy');
  const env = makeEnv();
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S5 列表接口带 remainingMs 与 unlockAt', typeof list.remainingMs === 'number' && list.remainingMs > 0 && list.unlockAt === Date.parse('2026-12-24T20:00:00+08:00'), `remainingMs=${list.remainingMs}`);
}

// ---------- ⑥ claimToken 改撤 ----------
{
  const env = makeEnv();
  const { data } = await submit(env, 'nathan', { nickname: '小满', content: '原祝福内容', ornamentType: 'star', clientNonce: 's6-1' });
  const id = data.item.id;
  const claim = data.claimToken;
  check('S6 提交返回 claimToken（128 位 hex）', typeof claim === 'string' && /^[0-9a-f]{32}$/.test(claim), `len=${claim?.length}`);
  const stored = JSON.parse(await env.BLESSINGS.get('tree:nathan:blessings'));
  check('S6 KV 只存 claimTokenHash 不存明文凭证', stored[0].claimTokenHash && !JSON.stringify(stored[0]).includes(claim), 'hash only');
  const got = await blessings.onRequestGet({ request: getReq(`http://test/api/blessings?tree=nathan&claimId=${id}`, { 'X-Claim-Token': claim }), env });
  const gotData = await got.json();
  check('S6 凭 claim 拉取自己祝福得 rawContent', got.status === 200 && gotData.item?.rawContent === '原祝福内容', `status=${got.status}`);
  const wrong = await blessings.onRequestGet({ request: getReq(`http://test/api/blessings?tree=nathan&claimId=${id}`, { 'X-Claim-Token': '00'.repeat(16) }), env });
  check('S6 错凭证拉取返回 403 INVALID_CLAIM', wrong.status === 403 && (await wrong.json()).error === 'INVALID_CLAIM', `status=${wrong.status}`);
  const edited = await blessings.onRequestPut({ request: putReq('http://test/api/blessings?tree=nathan', { id, claimToken: claim, nickname: '小满改', content: '修改后的祝福' }), env });
  const editedData = await edited.json();
  check('S6 修改成功且保留 orderNo=1 与挂件 star', edited.status === 200 && editedData.item?.orderNo === 1 && editedData.item?.ornamentType === 'star' && editedData.item?.nickname === '小满改', `status=${edited.status}`);
  const wrongPut = await blessings.onRequestPut({ request: putReq('http://test/api/blessings?tree=nathan', { id, claimToken: '00'.repeat(16), nickname: '坏人', content: '篡改' }), env });
  check('S6 错凭证修改返回 403', wrongPut.status === 403, `status=${wrongPut.status}`);
  const del = await blessings.onRequestDelete({ request: delReq('http://test/api/blessings?tree=nathan', { id, claimToken: claim }), env });
  const after = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S6 撤回删除成功、列表为空', del.status === 200 && after.items.length === 0, `status=${del.status}, count=${after.items.length}`);
}

// ---------- ⑦ 删树 ----------
{
  const env = makeEnv();
  const owner = await register(env, 'zoe', 'zoepass12');
  await submit(env, 'zoe', { nickname: '友人', content: '要删的树', ornamentType: 'star', clientNonce: 's7-1' });
  const wrong = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'delete_tree', confirmSlug: 'nope' }, '1.2.3.4', bearer(owner.token)), env });
  check('S7 删树确认 slug 错误被拒 400', wrong.status === 400 && (await wrong.json()).error === 'CONFIRM_MISMATCH', `status=${wrong.status}`);
  const other = await register(env, 'mallory', 'mallorypass1');
  const cross = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'delete_tree', confirmSlug: 'zoe' }, '1.2.3.4', bearer(other.token)), env });
  check('S7 非树主删树被拒 403', cross.status === 403, `status=${cross.status}`);
  const ok = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=zoe', { action: 'delete_tree', confirmSlug: 'zoe' }, '1.2.3.4', bearer(owner.token)), env });
  check('S7 树主删树成功 200', ok.status === 200, `status=${ok.status}`);
  const gone = await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=zoe'), env });
  check('S7 删树后 /t/zoe 返回 404', gone.status === 404, `status=${gone.status}`);
  const loginAgain = await auth.onRequestPost({ request: postReq('http://test/api/auth', { action: 'login', username: 'zoe', password: 'zoepass12' }), env });
  check('S7 删树后账号已注销、登录 401', loginAgain.status === 401, `status=${loginAgain.status}`);
}

// ---------- ⑧ 站主公告 ----------
{
  const env = makeEnv();
  const owner = await register(env, 'carol', 'carolpass1');
  const asOwner = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'set_announcement', text: '测试公告' }, '1.2.3.4', bearer(owner.token)), env });
  check('S8 树主发公告被拒 403 SUPERADMIN_ONLY', asOwner.status === 403, `status=${asOwner.status}`);
  const tooLong = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'set_announcement', text: 'x'.repeat(121) }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  check('S8 公告超 120 字被拒 400', tooLong.status === 400, `status=${tooLong.status}`);
  const set = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'set_announcement', text: '平安夜 20:00 准时拆封' }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  check('S8 站主发公告成功 200', set.status === 200, `status=${set.status}`);
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S8 树页接口带出公告', list.announcement?.text === '平安夜 20:00 准时拆封', `ann=${list.announcement?.text}`);
  const clear = await admin.onRequestPost({ request: postReq('http://test/api/admin', { action: 'set_announcement', text: '' }, '1.2.3.4', adminKey(ADMIN_KEY)), env });
  const list2 = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S8 清空公告后接口 announcement 为 null', clear.status === 200 && list2.announcement === null, `status=${clear.status}`);
}

// ---------- ⑨ 举报 ----------
{
  const env = makeEnv();
  const owner = await register(env, 'carol', 'carolpass1');
  await submit(env, 'carol', { nickname: '卡卡', content: '待举报正文', ornamentType: 'star', clientNonce: 's9-1' });
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=carol'), env })).json();
  const id = list.items[0].id;
  const badReason = await report.onRequestPost({ request: postReq('http://test/api/report?tree=carol', { blessingId: id, reason: '随便举报', note: '' }, '9.9.9.9'), env });
  check('S9 举报原因非法被拒 400', badReason.status === 400, `status=${badReason.status}`);
  const ok = await report.onRequestPost({ request: postReq('http://test/api/report?tree=carol', { blessingId: id, reason: '不当内容', note: '内容不合适' }, '9.9.9.9'), env });
  check('S9 举报提交 201', ok.status === 201, `status=${ok.status}`);
  const own = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?tree=carol', bearer(owner.token)), env })).json();
  check('S9 树主后台可见举报原因与说明', own.reports?.length === 1 && own.reports[0]?.reason === '不当内容' && own.reports[0]?.note === '内容不合适', `count=${own.reports?.length}`);
  const resolved = await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'resolve_report', reportId: own.reports[0].id }, '1.2.3.4', bearer(owner.token)), env });
  check('S9 树主标记举报已处理 200', resolved.status === 200, `status=${resolved.status}`);
  const site = await (await admin.onRequestGet({ request: getReq('http://test/api/admin?scope=site', adminKey(ADMIN_KEY)), env })).json();
  check('S9 站主只见举报计数、不含说明正文', site.stats?.totalReports === 1 && !JSON.stringify(site).includes('内容不合适'), `totalReports=${site.stats?.totalReports}`);
  const ghost = await report.onRequestPost({ request: postReq('http://test/api/report?tree=carol', { blessingId: 'no-such-id', reason: '其他', note: '' }, '9.9.9.8'), env });
  check('S9 举报不存在的祝福返回 404', ghost.status === 404, `status=${ghost.status}`);
}

// ---------- ⑩ 匿名 / 昵称 ----------
{
  const env = makeEnv();
  const { status, data } = await submit(env, 'nathan', { anonymous: true, content: '匿名祝福', ornamentType: 'bell', clientNonce: 's10-1' });
  const list = await (await blessings.onRequestGet({ request: getReq('http://test/api/blessings?tree=nathan'), env })).json();
  check('S10 匿名提交 201 且列表显示 …', status === 201 && list.items[0]?.nickname === '…' && list.items[0]?.anonymous === true, `status=${status}, nick=${list.items[0]?.nickname}`);
  check('S10 写祝福页有匿名/昵称二选一', html.includes('匿名寄出') && html.includes('写昵称'), 'toggle present');
  check('S10 已登录用户昵称默认预填账号显示名', html.includes('state.user') && html.includes('displayName'), 'prefill logic');
}

// ---------- ⑪ 自传歌曲 ----------
{
  const env = makeEnv(false, false); // 无 R2，走 KV 兜底
  const owner = await register(env, 'carol', 'carolpass1');
  const smallMp3 = new File([new Uint8Array(1024)], 'song.mp3', { type: 'audio/mpeg' });
  const noAuth = await music.onRequestPost({ request: new Request('http://test/api/music?tree=carol', { method: 'POST', body: (() => { const fd = new FormData(); fd.append('file', smallMp3); return fd; })() }), env });
  check('S11 未登录上传被拒 401', noAuth.status === 401, `status=${noAuth.status}`);
  const up = async (file, name) => {
    const fd = new FormData();
    fd.append('file', file);
    const req = new Request('http://test/api/music?tree=carol', { method: 'POST', headers: { Authorization: `Bearer ${owner.token}` }, body: fd });
    const r = await music.onRequestPost({ request: req, env });
    return { status: r.status, data: await r.json() };
  };
  const badType = await up(new File([new Uint8Array(10)], 'note.txt', { type: 'text/plain' }), 'txt');
  check('S11 非音频文件被拒 400', badType.status === 400 && badType.data.error === 'INVALID_AUDIO_TYPE', `status=${badType.status}, error=${badType.data.error}`);
  const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.mp3', { type: 'audio/mpeg' });
  const tooBig = await up(big, 'big');
  check('S11 超 10MB 被拒 413 FILE_TOO_LARGE', tooBig.status === 413 && tooBig.data.error === 'FILE_TOO_LARGE', `status=${tooBig.status}, error=${tooBig.data.error}`);
  const ids = [];
  for (let i = 1; i <= 3; i++) {
    const r = await up(new File([new Uint8Array(2048)], `t${i}.mp3`, { type: 'audio/mpeg' }), 't' + i);
    ids.push(r.data.track?.id);
    check(`S11 上传第 ${i} 首 201 且 storage=kv`, r.status === 201 && r.data.track?.storage === 'kv', `status=${r.status}, storage=${r.data.track?.storage}`);
  }
  const fourth = await up(new File([new Uint8Array(100)], 't4.mp3', { type: 'audio/mpeg' }), 't4');
  check('S11 第 4 首被拒 400 MAX_CUSTOM_TRACKS', fourth.status === 400 && fourth.data.error === 'MAX_CUSTOM_TRACKS', `status=${fourth.status}, error=${fourth.data.error}`);
  // Range 播放
  const rangeReq = new Request(`http://test/api/music?tree=carol&id=${ids[0]}`, { headers: { Range: 'bytes=0-99' } });
  const rangeRes = await music.onRequestGet({ request: rangeReq, env });
  check('S11 Range 请求返回 206 且 Content-Range 正确', rangeRes.status === 206 && rangeRes.headers.get('Content-Range') === 'bytes 0-99/2048', `status=${rangeRes.status}, cr=${rangeRes.headers.get('Content-Range')}`);
  const fullRes = await music.onRequestGet({ request: getReq(`http://test/api/music?tree=carol&id=${ids[0]}`), env });
  check('S11 整段播放返回 200 且长度 2048', fullRes.status === 200 && fullRes.headers.get('Content-Length') === '2048', `status=${fullRes.status}`);
  const ghost = await music.onRequestGet({ request: getReq('http://test/api/music?tree=carol&id=nope'), env });
  check('S11 不存在的曲目返回 404', ghost.status === 404, `status=${ghost.status}`);
  // 删除清理
  const blobKey = `music_blob:carol:${ids[0]}`;
  const before = await env.BLESSINGS.get(blobKey, 'arrayBuffer');
  const del = await music.onRequestDelete({ request: delReq(`http://test/api/music?tree=carol&id=${ids[0]}`, null, '1.2.3.4', bearer(owner.token)), env });
  const after = await env.BLESSINGS.get(blobKey, 'arrayBuffer');
  check('S11 删除歌曲 200 且 KV 音频 blob 被清除', del.status === 200 && before !== null && after === null, `status=${del.status}, before=${before !== null}, after=${after}`);
  // 选为当前曲后删除应回退默认曲
  const meta = JSON.parse(await env.BLESSINGS.get('tree:carol:meta'));
  const remaining = JSON.parse(await env.BLESSINGS.get('tree:carol:custom_music'));
  const customId = `custom:${remaining[0].id}`;
  await admin.onRequestPost({ request: postReq('http://test/api/admin?tree=carol', { action: 'update_meta', musicId: customId }, '1.2.3.4', bearer(owner.token)), env });
  const del2 = await music.onRequestDelete({ request: delReq(`http://test/api/music?tree=carol&id=${remaining[0].id}`, null, '1.2.3.4', bearer(owner.token)), env });
  const meta2 = JSON.parse(await env.BLESSINGS.get('tree:carol:meta'));
  check('S11 删除当前曲后回退默认曲 christmas-star', del2.status === 200 && meta2.musicId === 'christmas-star', `musicId=${meta2.musicId}`);
  // R2 路径冒烟
  const envR2 = makeEnv(false, true);
  const ownerR2 = await register(envR2, 'dave', 'davepass1');
  const fd = new FormData();
  fd.append('file', new File([new Uint8Array(512)], 'r2.mp3', { type: 'audio/mpeg' }));
  const r2req = new Request('http://test/api/music?tree=dave', { method: 'POST', headers: { Authorization: `Bearer ${ownerR2.token}` }, body: fd });
  const r2up = await music.onRequestPost({ request: r2req, env: envR2 });
  const r2data = await r2up.json();
  check('S11 R2 绑定时上传走 r2 存储', r2up.status === 201 && r2data.track?.storage === 'r2', `status=${r2up.status}, storage=${r2data.track?.storage}`);
  const r2get = await music.onRequestGet({ request: getReq(`http://test/api/music?tree=dave&id=${r2data.track.id}`), env: envR2 });
  check('S11 R2 存储可整段播放 200', r2get.status === 200, `status=${r2get.status}`);
}

// ---------- ⑫ 新创意静态核对 ----------
{
  check('S12 静观模式：右上角「静」按钮与 quiet-mode', html.includes('quietModeBtn') && html.includes('quiet-mode') && html.includes('>静<'), 'quiet mode');
  check('S12 冬夜色温：--twilight-tint 与 applyTwilightShift', html.includes('--twilight-tint') && html.includes('applyTwilightShift'), 'twilight tint');
}

// ---------- ⑬ 挂件位移根治静态核对 ----------
{
  const ornStart = html.indexOf("$('ornamentsLayer').addEventListener('click'");
  const renderStart = html.indexOf('function renderOrnaments()');
  const renderSection = html.slice(renderStart, renderStart + 1800);
  check('S13 摆动层嵌套在 translate(0,-17) 的 <g> 内', renderSection.includes('<g transform="translate(0,-17)">') && renderSection.includes('class="ornament-swing"'), 'nesting');
  check('S13 transform-origin 为 0px 0px', html.includes('transform-origin: 0px 0px'), 'origin');
  const kf = html.slice(html.indexOf('@keyframes pendulumSway'), html.indexOf('@keyframes pendulumSway') + 400);
  check('S13 pendulumSway 动画帧只有 rotate', /rotate\(/.test(kf) && !/translate\(|scale\(/.test(kf), kf.replace(/\s+/g, ' ').slice(0, 200));
  check('S13 无 transform-box: fill-box', !html.includes('transform-box: fill-box'), 'no fill-box');
  check('S13 无 .ornament :hover/:active 位移缩放', !/\.ornament[^{]*:(hover|active)[^{]*\{[^}]*transform/.test(html), 'no hover transform');
  check('S13 36 盏灯分 4 层（LIGHTS 36 条）', (html.match(/data-tier/g) || []).length >= 1 && (() => { const m = html.match(/const LIGHTS = \[([\s\S]*?)\];/); return m ? (m[1].match(/\{[^}]*\}/g) || []).length : 0; })() === 36, 'lights=36');
}

// ---------- v2.4 创意 4 项静态核对 ----------
{
  check('V24 流星：skyClickZone / meteorLayer / spawnMeteor', html.includes('skyClickZone') && html.includes('meteorLayer') && html.includes('spawnMeteor'), 'meteor');
  check('V24 挂件轻摆 + 密封倒计时', html.includes('ornament-swing') && html.includes('pendulumSway') && html.includes('formatRemainingShort'), 'sway+countdown');
  check('V24 试亮树灯：previewLightsBtn + cascade-boost + 180ms', html.includes('previewLightsBtn') && html.includes('cascade-boost') && html.includes('idx * 180'), 'cascade');
  check('V24 火漆封缄：doneWaxSeal 与 ORNAMENT_WHISPERS', html.includes('doneWaxSeal') && html.includes('ORNAMENT_WHISPERS'), 'wax seal');
}

const passed = results.filter(r => r.pass).length;
console.log(`\n==== v2.5 专项汇总：${passed}/${results.length} 通过 ====`);
if (passed !== results.length) { console.log('失败项：'); results.filter(r => !r.pass).forEach(f => console.log(' - ' + f.name)); process.exitCode = 1; }
