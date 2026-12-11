1. BACKEND_AUDIT.md
P0 级问题（安全漏洞、数据损坏、权限绕过、核心业务错误）
BUG-001｜P0｜生产环境缺失 BLESSING_KEY 时静默降级为明文存储（enc: 0）
问题描述：服务端加密函数在 env.BLESSING_KEY 未配置或为空时，不区分生产与本地开发，直接返回 { enc: 0, content: plaintext } 并明文写入 KV。
位置：functions/api/_crypto.js:317-342；functions/api/blessings.js:203, 286；BASELINE.md §4（wrangler.toml 注释）。
出现条件：生产环境 Cloudflare Dashboard 漏配、误删或环境变量名拼错 BLESSING_KEY 时，任意访客提交或修改祝福。
影响：用户被告知「AES-256-GCM 加密存储」，实际正文以明文落库，造成严重隐私与信任事故且无任何报错感知。
原因：已确认（代码未引入 ALLOW_PLAINTEXT_DEV 或环境标识拦截）。
解决方案方向：仅在显式配置 env.ALLOW_PLAINTEXT_DEV === 'true'（仅限本地 .dev.vars）时允许 enc: 0 回退；生产缺 BLESSING_KEY 时 POST/PUT /api/blessings 直接返回 503 ENCRYPTION_UNAVAILABLE 并拒绝写入；旧 enc: 0 记录保持只读兼容解密。
验收方法：未验证。本地 FakeKV 构造 env = { BLESSINGS: fakeKv }（无 BLESSING_KEY、无 ALLOW_PLAINTEXT_DEV）调用 POST /api/blessings，断言返回 503 且 KV 无新记录；注入 ALLOW_PLAINTEXT_DEV: 'true' 后断言返回 201 且 enc: 0。
BUG-002｜P0｜单 KV 数组 Key 并发读写导致祝福静默覆盖丢失与 orderNo 重复
问题描述：整棵树全部祝福存放在单个 KV 数组 tree:${slug}:blessings 中，提交、修改、撤回、树主隐藏/删除均为「读全量 → 内存改数组 → 覆盖写回」，无事务与并发锁。
位置：functions/api/blessings.js:154-224, 255-302, 331-346；functions/api/admin.js:320-325, 332-336。
出现条件：两人在班级群/朋友圈分享链接后同时提交祝福，或访客提交同时树主执行隐藏/删除操作。
影响：先写入的祝福被后写请求用旧快照永久覆盖丢失；或产生相同 orderNo 与 slotIndex。
原因：已确认（Cloudflare KV 仅提供最终一致的单 Key get/put，无 CAS/事务）。
解决方案方向：中期迁移至 Cloudflare D1（事务 + UNIQUE(tree_id, order_no) + 独立行记录）；若短期滞留 KV，至少将每条祝福拆分为独立 Key 并用独立计数器/ULID 排序（但 KV 仍无法根治强一致冲突，详见 DATA_MODEL.md 对比）。
验收方法：未验证。本地编写并发 FakeKV 测试（在 get 与 put 间插入异步延迟，同时发起 10 个 POST /api/blessings），当前实现会丢失多条记录；修复后断言 10 条全部保留且 orderNo 严格唯一递增。
BUG-003｜P0｜并发注册同名用户名或同 slug 导致账号/树归属被后写覆盖
问题描述：注册流程先 kv.get('user:...') 与 kv.get('tree:...:meta') 判重，再依次 kv.put 写入用户、树元数据、会话和索引，无原子锁。
位置：functions/api/auth.js:114-162；functions/api/_crypto.js:186-193。
出现条件：两个请求并发注册同一 username 或同一 slug（如 a_b 与 a-b 归一化后均得 a-b）。
影响：后提交者覆盖前提交者的密码哈希与树归属权，造成账号劫持或数据归属错乱；同时并发写 site:trees 数组会导致索引丢树。
原因：已确认（KV 无 putIfAbsent / 唯一约束）。
解决方案方向：迁移至 D1 对 users.username_lower 与 trees.slug 建 UNIQUE 约束，冲突返回 409。
验收方法：未验证。并发发起两个相同 username / slug 注册请求，断言仅一个返回 201，另一个返回 409 USERNAME_TAKEN 或 409 SLUG_TAKEN。
BUG-004｜P0｜ADMIN_KEY 支持 URL Query 传参且前端长期明文存 sessionStorage
问题描述：后端允许通过 ?key=... URL 参数传递站主超级密钥，且前端将永久生效的 ADMIN_KEY 明文存于 sessionStorage 随每次请求发送。
位置：functions/api/admin.js:38, 45；index.html:984, 1054, 2142。
出现条件：站主访问 /nathan 登录，或通过带 ?key= 的 URL 请求 /api/admin。
影响：URL 参数极易泄露至浏览器历史、Referer、代理与访问日志；前端若存在任意 XSS，sessionStorage 中永久超级密钥将被直接窃取且无法单会话撤销。
原因：已确认。
解决方案方向：立即移除 url.searchParams.get('key') 读取；新增站主短期会话换取接口（验证 ADMIN_KEY 一次后签发 1–2 小时有效、HttpOnly; Secure; SameSite=Strict、可撤销的 admin_session:<token>）。
验收方法：未验证。FakeKV 测试携带 ?key=<ADMIN_KEY> 请求 GET /api/admin?scope=site 断言返回 401；验证短期管理会话退出或过期后立即失效。
P1 级问题（重要安全加固、权限边界、可靠性与合规缺口）
BUG-005｜P1｜树主 Session Token 存 localStorage 且前端存在多处 innerHTML 拼接
问题描述：7 天有效 Bearer Token 存在 localStorage（ctree_session_token_v2），配合 index.html 中 16 处动态 innerHTML 拼接，放大 XSS 窃取会话风险。
位置：index.html:982, 1082-1083, 1400, 1627, 1868, 1912-1932, 1950-1971, 1983, 2036-2051。
出现条件：树主已登录且前端任一渲染点出现未转义/二次解码注入。
影响：攻击者窃取 Token 后可在 7 天内调用 inspect、reveal 解密全部祝福或调用 delete_tree 删库。
原因：已确认。
解决方案方向：前端全面改用 textContent / DOM API 杜绝 innerHTML；认证层评估并切换为 HttpOnly; Secure; SameSite=Lax Cookie 会话 + 写接口校验 Origin/Referer 及 CSRF Token（兼容期内可双轨支持 Authorization 头）。
验收方法：未验证。检查响应头含 Set-Cookie: ...; HttpOnly; Secure; SameSite=Lax，document.cookie 不可读 Token，跨站无 CSRF Token 的写请求返回 403。
BUG-006｜P1｜登录与注册接口完全缺失频率限制，且登录存在时间侧信道
问题描述：POST /api/auth 的 login 与 register 均未调用 checkAndIncrementRateLimit；且登录时用户名不存在直接返回 401 跳过 10 万次 PBKDF2 计算。
位置：functions/api/auth.js:85-212（特别是 183-190）。
出现条件：自动化脚本对 /api/auth 暴力猜解密码、枚举用户名或批量注册占满 slug。
影响：账号易受撞库/爆破；KV 与 slug 命名空间可被脚本刷爆。
原因：无限流为已确认；时间侧信道在 Cloudflare Edge 网络抖动下是否稳定可区分属「待验证假设」，但代码层确认跳过了 PBKDF2。
解决方案方向：对 login 按 IP+用户名做滑动限流（如 10 次/15 分钟），对 register 按 IP 限流（如 3 次/小时）；用户不存在时执行一次常量虚拟 PBKDF2 校验平衡耗时。
验收方法：未验证。FakeKV 连续发起 11 次错误登录断言第 11 次返回 429 RATE_LIMITED；连续注册 4 次断言第 4 次返回 429。
BUG-007｜P1｜站主可通过 POST /api/admin 越权调用 update_meta 与 toggle_hide 修改他人树
问题描述：admin.js 中 inspect、delete_blessing、resolve_report、delete_tree 均严格限制 auth.role === 'owner'，但 toggle_hide 与 update_meta 未校验 auth.role === 'owner'。
位置：functions/api/admin.js:318-327, 352-406。
出现条件：站主携带 ADMIN_KEY 向 POST /api/admin 传入他人 tree 及 action: 'update_meta' 或 'toggle_hide'。
影响：站主可篡改任意用户的树显示名、主题、音乐或隐藏祝福，超出“仅看全站聚合统计与全站配置”的最小权限边界。
原因：已确认。
解决方案方向：明确边界——update_meta 必须限制 auth.role === 'owner'；若业务允许站主应急隐藏违规祝福，应单独记录审计日志并在权限矩阵明示，否则一并限制为 owner 专属。
验收方法：未验证。FakeKV 以 X-Admin-Key 调用 POST /api/admin（tree: 'alice', action: 'update_meta'），断言返回 403 OWNER_ONLY。
BUG-008｜P1｜页面底部隐私提示文案与树主后台「核验正文」权限存在表述矛盾
问题描述：首页/写祝福/拆封页三处 .privacy-note 写着「平安夜 20:00 前无人可查看」，而实际树主在 /nathan 后台可经二次确认调用 POST /api/admin（action: 'inspect'）提前解密单条正文；同时历史口径中若出现「我也查看不了」亦与现状不符。
位置：index.html:698, 739, 776（与 index.html:1749 隐私弹窗及 functions/api/admin.js:285-316 对比）。
出现条件：所有访客浏览公开页或写祝福时。
影响：隐私承诺与后端真实能力不一致，影响用户信任与合规性。
原因：已确认。
解决方案方向：统一三处 .privacy-note 与隐私弹窗口径，明确区分三种状态：① 公开密封（任何访客与未登录树主均不可见）；② 树主后台应急核验（仅登录树主二次确认，用于处理异常/举报）；③ 解锁后正常拆封阅读（仅登录树主）。
验收方法：人工核对三处 .privacy-note、隐私弹窗及项目文档，确认不存在「无人可查看」「我也查看不了」等绝对化矛盾表述。
BUG-009｜P1｜数据保留至 2027-01-31 无任何服务端清理机制或归档状态机
问题描述：隐私说明承诺数据保留至 2027-01-31 并统一清理，但后端无 Cron Trigger、无定时 Worker、无 ARCHIVED 状态拦截，除 session:* 与 ratelimit:* 外所有 KV Key 与 R2 音频均永久留存。
位置：index.html:1750；functions/api/ 全部 8 个文件；BASELINE.md §4。
出现条件：时间到达 2027-01-31 之后。
影响：承诺无法自动兑现，历史加密祝福、用户账号、R2 音频长期滞留。
原因：已确认。
解决方案方向：部署独立 Cloudflare Worker（绑定同一 BLESSINGS KV 与 MUSIC_UPLOADS R2）配置 Cron Trigger，并在后端引入 SEALED → UNLOCKED → ARCHIVED 状态机（详细方案见 SECURITY_REPORT.md）。
验收方法：未验证。本地模拟时间超过 2027-01-31 运行清理脚本的 dry-run 与实跑模式，断言全部关联 KV Key 与 R2 对象清空、重复执行幂等无报错且生成清理日志。
BUG-010｜P1｜自定义音频上传缺少文件头魔数检测与 nosniff 响应头，且存在 R2/KV 孤立文件风险
问题描述：POST /api/music 仅校验扩展名与客户端申报 file.type，未校验二进制魔数（Magic Bytes）；GET /api/music 未下发 X-Content-Type-Options: nosniff；上传（先 R2 后 KV）与删除（先 R2 后 KV，deleteAllCustomMusicForTree 吞异常）在部分失败时会产生孤立文件或悬空元数据；并发上传可绕过 3 首上限。
位置：functions/api/music.js:86-90, 117-133, 160-163, 184-192, 208-231, 280-286；functions/api/_crypto.js:90-103。
出现条件：伪造音频扩展名与 MIME 上传非音频文件；或上传/删除途中 KV 或 R2 单边失败；或同一树主并发上传。
影响：存在恶意文件托管/MIME 嗅探风险；R2 桶产生无法回收的孤立对象。
原因：已确认。
解决方案方向：校验真实文件头魔数（MP3 ID3/0xFF 0xFB、M4A ftyp、OGG/OPUS OggS、WAV RIFF...WAVE）；GET /api/music 增加 X-Content-Type-Options: nosniff；上传失败时补偿删除已写 R2 对象；删除时先更 KV 元数据再删 R2，并由定期清理任务扫描 R2 music/ 前缀回收孤立对象。
验收方法：未验证。FakeKV + FakeR2 上传伪装成 .mp3 的 HTML/文本文件，断言返回 400 INVALID_AUDIO_TYPE；断言 GET /api/music 响应头含 X-Content-Type-Options: nosniff；模拟 KV 写入失败断言 R2 对象已回滚删除。
BUG-011｜P1｜前端把所有非 ok 接口异常误判为「树不存在（404）」，且多处 fetch 缺异常捕获
问题描述：loadTree() 中只要 !data.ok 就直接切到 #view-not-found；且 loadAdminDashboard、举报、反馈、认证等 fetch 缺少 try/catch 和超时控制，遇到服务端 500 HTML 页或断网会导致未捕获异常。
位置：index.html:1455-1457, 1700-1706, 1732-1738, 1802-1804, 1891-1892, 2131-2133。
出现条件：服务端临时 500、429 限流、网络中断或边缘节点返回非 JSON 响应。
影响：合法存在的树被错误显示为「这棵圣诞树还没有种下」；表单提交失败后按钮卡死或无提示。
原因：已确认。
解决方案方向：后端为全部入口加顶层 try/catch 保证恒返回 JSON；前端统一 API Client，严格按 HTTP 状态码与 error/code 区分 404/401/403/409/413/429/5xx/网络超时，提供重试按钮。
验收方法：未验证。Mock GET /api/blessings 返回 500 与网络超时，断言页面展示可重试故障提示而非 #view-not-found。
P2 级问题（一致性隐患、边界体验与反滥用缺陷）
BUG-012｜P2｜clientNonce 幂等在并发请求下失效，且幂等重放响应不含 claimToken
问题描述：clientNonce 检查依赖读全量 KV 数组，并发到达时均判无重复；另首次请求若网络超时、客户端重试命中幂等，后端返回 { ok: true, idempotent: true, item } 不含 claimToken，导致寄信人丢失认领修改能力。
位置：functions/api/blessings.js:157-163；index.html:1606-1614。
出现条件：弱网下双击提交或超时后用同一 clientNonce 自动/手动重试。
影响：并发可能产生重复祝福；顺序重试成功后用户无法编辑/撤回刚寄出的祝福。
原因：已确认。
解决方案方向：D1 建 UNIQUE(tree_id, client_nonce) 保证并发幂等；或在前端提示「若遇超时重发成功，出于安全未重发认领凭证」。
验收方法：未验证。并发提交同 clientNonce 断言仅存 1 条记录。
BUG-013｜P2｜密码哈希未存 KDF 算法与迭代参数，删树未吊销多设备会话
问题描述：userRecord 未记录 kdf/iterations，未来升级成本高；delete_tree 仅删除当前请求携带的 session:<token>，多设备登录时其他设备会话仍可使 GET /api/auth?action=me 返回已登录。
位置：functions/api/auth.js:141-149, 49-63；functions/api/admin.js:430-432。
出现条件：树主在手机和电脑同时登录后，在一端执行删树操作。
影响：另一端仍显示已登录（虽然访问树接口会 404），体验割裂；未来无法平滑升级 KDF 参数。
原因：已确认。
解决方案方向：userRecord 增加 kdf: 'pbkdf2-sha256', iterations: 100000；GET /api/auth?action=me 增加校验 user:<usernameLower> 是否仍存在，不存在则立即清除该会话并返回 authenticated: false；维护用户活跃 session 索引支持全端吊销。
验收方法：未验证。FakeKV 模拟双设备登录后删树，用第二设备 Token 调 GET /api/auth?action=me 断言返回 authenticated: false。
BUG-014｜P2｜前后端文本转义策略混用（部分接口返回 HTML 实体、部分返回原文）
问题描述：blessings.js、reveal.js、admin.js 返回的 nickname/content/displayName 为 HTML 转义串，而 music.js POST 返回的 track.title 为未转义原文（GET /api/blessings 的 customTracks 却返回转义后的 title + rawTitle）。
位置：functions/api/_crypto.js:82-83；functions/api/music.js:239；functions/api/blessings.js:45, 116；functions/api/reveal.js:77, 79。
出现条件：前端统一改用 textContent 渲染，或昵称/正文含 &、<、' 等字符时。
影响：若前端不解码直接 textContent 会显示 &amp; 等实体乱码；若前端习惯性塞进 innerHTML 则遇到未转义字段（如 music.js POST 响应）即成 XSS。
原因：已确认。
解决方案方向：契约保持向后兼容的前提下，长期方向为 API 统一返回原文 + 前端统一 textContent；过渡期为受影响字段补齐 raw* 字段或由前端 API Client 统一规范解码。
验收方法：未验证。提交昵称 A&B<1>，断言所有展示点（树挂件、详情弹窗、列表、拆封、后台）均原样显示 A&B<1> 且不执行 HTML/JS。
BUG-015｜P2｜全站概览 buildSiteOverview 存在 N+1 KV 串行读取，且 kv.list 未分页
问题描述：buildSiteOverview 对每棵树串行读 4 个 KV Key，树数量增长后延迟线性飙升；_crypto.js:214 kv.list({ prefix: 'tree:' }) 未处理 list_complete / cursor，超过 1000 个 Key 后会漏统计。
位置：functions/api/admin.js:53-94；functions/api/_crypto.js:212-222。
出现条件：全站注册树超过 200 棵时站主打开 /nathan。
影响：统计漏树或触发 Worker 超时/子请求上限（Cloudflare Workers 单次请求子请求上限 50/1000 视套餐而定）。
原因：已确认。
解决方案方向：listIndexedTrees 补齐 cursor 分页；对单树读取做并发批处理，或迁移 D1 用单条聚合 SQL 替代。
验收方法：未验证。FakeKV 模拟 1200 个 Key 分页返回，断言 listIndexedTrees 完整列出全部树。
BUG-016｜P2｜举报接口未去重，且解锁后仍允许无限挂新祝福
问题描述：同一 IP 可对同一 blessingId 重复举报 5 次；POST /api/blessings 未校验当前是否已过 UNLOCK_AT（或是否已进入归档期）。
位置：functions/api/report.js:61-73；functions/api/blessings.js:134-229。
出现条件：访客重复点击举报；或在 12 月 24 日 20:00 拆封后继续挂新祝福。
影响：树主举报箱被重复记录刷屏；解锁后祝福数量变动可能影响拆封阅读体验（需确认业务是否允许解锁后补挂，但归档期后必须禁止）。
原因：已确认。
解决方案方向：举报按 sha256(ip + ':' + blessingId) 去重；明确并强制 SEALED / UNLOCKED / ARCHIVED 状态机规则。
验收方法：未验证。同 IP 连续两次举报同一 blessingId，第二次返回 409 ALREADY_REPORTED（或幂等提示）。
P3 级问题（边界细节与工程规范）
BUG-017｜P3｜前后端上传 MIME 校验口径不一致
问题描述：前端 index.html:2083 允许空 file.type，而后端 music.js:187 强制拒绝空 MIME，导致部分浏览器上传 .opus/.m4a 时前端通过、后端报 400。
位置：index.html:2082-2086；functions/api/music.js:185-192。
出现条件：Windows/部分移动端浏览器选择 .opus 或 .m4a 文件，file.type 为空或 application/octet-stream。
影响：合法音频上传失败。
原因：已确认。
解决方案方向：配合 BUG-010 引入服务端魔数校验，当魔数与扩展名匹配时兼容空 MIME 或 application/octet-stream。
验收方法：未验证。构造 file.type = '' 且带合法 OggS 文件头的 .opus 文件上传，断言返回 201。
BUG-018｜P3｜BLESSING_KEY 缺少密钥版本号，无法平滑轮换；wrangler.toml 项目名与线上不一致
问题描述：密文仅记录 enc: 1 无 kid；wrangler.toml 的 name = "christmas-tree" 与线上 Pages 项目名 nathan-christmas-tree-2026 不一致（依据 BASELINE.md §4）。
位置：functions/api/_crypto.js:352-378；BASELINE.md §4。
出现条件：未来需轮换加密密钥或使用 wrangler pages deploy 部署时。
影响：密钥轮换需停机全量重加密；CLI 部署可能误建新项目。
原因：已确认（wrangler.toml 项基于 BASELINE.md §4）。
解决方案方向：密文增加可选 kid 字段并支持 BLESSING_KEY_PREV 双密钥解密回退；核对并统一 wrangler.toml 的 name。
验收方法：未验证。双密钥单元测试验证新写入用新 kid、旧记录用 BLESSING_KEY_PREV 正常解密。
BUG-019｜P3｜前端倒计时整点时钟漂移未回同步服务端；部分后端分支未返回统一 message
问题描述：客户端时间快于服务端 1–2 秒时，前端提前置 state.unlocked = true 显示拆封按钮，点击后收到 403 LOCKED 但未用响应里的 remainingMs 校正倒计时；部分后端错误仅返回 error 无中文 message。
位置：index.html:1125-1128, 1666-1667；functions/api/blessings.js:58, 64 等多处。
出现条件：用户设备时钟略快于标准时间并在 19:59:58 点击拆封。
影响：用户看到“暂时无法拆封”而按钮仍保持解锁态。
原因：已确认。
解决方案方向：前端收到 403 LOCKED 时读取 data.remainingMs 重置 state.unlocked = false 与倒计时；后端补齐全部错误码的中文 message。
验收方法：未验证。Mock GET /api/reveal 返回 403 LOCKED 带 remainingMs: 30000，断言前端自动回退为倒计时显示。

