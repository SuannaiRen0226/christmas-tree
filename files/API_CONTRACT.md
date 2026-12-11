2. API_CONTRACT.md
1. 现有全部接口契约（以当前代码为准）
端点与方法
 | 参数 / 请求头 / 请求体
 | 身份与权限
 | 成功响应（Status + 核心字段）
 | 错误码与 HTTP 状态
 | 幂等性与限流
GET /api/auth?action=me
 | Query: action=me；Header: Authorization: Bearer <token>（可选）
 | 公开（按 Token 解析）
 | 200: { ok: true, authenticated, user: { username, slug, displayName } | null }
 | 400 UNKNOWN_ACTION
 | 幂等；无限流
POST /api/auth
 | Body: { action: 'register'|'login'|'logout', username?, password?, displayName?, slug? }；logout 需 Authorization
 | 公开
 | register 201: { ok, token, user, meta }；login 200: { ok, token, user }；logout 200: { ok: true }
 | 400 INVALID_JSON / INVALID_USERNAME / INVALID_PASSWORD / INVALID_DISPLAY_NAME / INVALID_SLUG / MISSING_CREDENTIALS / UNKNOWN_ACTION；401 INVALID_CREDENTIALS；409 USERNAME_TAKEN / SLUG_TAKEN
 | 非幂等；无限流（缺陷）
GET /api/blessings
 | Query: tree=<slug>（默认 nathan）；可选 claimId + Header X-Claim-Token
 | 公开列表；认领查原文需匹配 claimToken 且未解锁
 | 列表 200: { ok, tree, meta, musicCatalog, customTracks, announcement, serverNow, unlockAt, unlocked, remainingMs, totalVisible, items }；认领 200: { ok, item: { ...publicItem, rawNickname, rawContent } }
 | 400 INVALID_TREE；403 ALREADY_UNLOCKED / INVALID_CLAIM；404 TREE_NOT_FOUND / NOT_FOUND；500 DECRYPT_FAILED
 | 幂等；无限流
POST /api/blessings
 | Query/Body: tree；Body: { anonymous, nickname, content, ornamentType, clientNonce? }
 | 公开
 | 首次 201: { ok, item, claimToken }；幂等命中 200: { ok, idempotent: true, item }（无 claimToken）
 | 400 INVALID_JSON / INVALID_TREE / INVALID_ORNAMENT / INVALID_NICKNAME / INVALID_CONTENT / BANNED_CONTENT / REPEATED_CHARS；404 TREE_NOT_FOUND；429 RATE_LIMITED
 | clientNonce 顺序幂等（并发有竞态）；5 次/小时/IP
PUT /api/blessings
 | Query/Body: tree；Body: { id, claimToken, anonymous, nickname, content }
 | 认领凭证持有者且未解锁
 | 200: { ok, item }（保留 orderNo/slotIndex/ornamentType）
 | 400 INVALID_JSON / INVALID_TREE / MISSING_CLAIM / INVALID_NICKNAME / INVALID_CONTENT / BANNED_CONTENT / REPEATED_CHARS；403 ALREADY_UNLOCKED / INVALID_CLAIM；404 NOT_FOUND
 | 幂等；无限流
DELETE /api/blessings
 | Query/Body: tree；Body: { id, claimToken }
 | 认领凭证持有者且未解锁
 | 200: { ok, deletedId }
 | 400 INVALID_JSON / INVALID_TREE / MISSING_CLAIM；403 ALREADY_UNLOCKED / INVALID_CLAIM；404 NOT_FOUND
 | 重复删返回 404；无限流
GET /api/reveal
 | Query: tree=<slug>；Header: Authorization: Bearer <token>
 | 已解锁 + 登录且 sess.slug === slug（本树树主）
 | 200（Cache-Control: private, no-store）: { ok, tree, meta, unlocked: true, serverNow, unlockAt, totalVisible, items }（含解密后转义 content）
 | 400 INVALID_TREE；401 OWNER_REQUIRED；403 LOCKED / FORBIDDEN；404 TREE_NOT_FOUND
 | 幂等；无限流
GET /api/admin
 | Query: scope=site 或 tree=<slug>；Header: Authorization 或 X-Admin-Key（现仍支持 ?key=）
 | 树主看自己树；站主看全站或单树元数据
 | 站主 200: { ok, role: 'superadmin', serverNow, unlockAt, stats, rankings, trees, siteConfig, announcement, musicCatalog }；树主 200: { ok, role: 'owner', tree, meta, musicCatalog, customTracks, stats, items, feedback, reports }
 | 400 INVALID_TREE；401 UNAUTHORIZED；403 FORBIDDEN / SUPERADMIN_ONLY；404 TREE_NOT_FOUND
 | 幂等；无限流
POST /api/admin
 | Query/Body: tree；Body: { action, ... }（支持 set_announcement, set_site_defaults, inspect, toggle_hide, delete_blessing, resolve_report, update_meta, delete_tree）
 | set_* 限站主；inspect/delete_blessing/resolve_report/delete_tree 限树主；toggle_hide/update_meta 当前树主与站主均可（见 BUG-007）
 | 200: 依 action 返回 { ok: true, ... }
 | 400 INVALID_JSON / INVALID_TREE / ANNOUNCEMENT_TOO_LONG / INVALID_THEME / INVALID_MUSIC / MUSIC_UNAVAILABLE / CONFIRM_REQUIRED / INVALID_DISPLAY_NAME / INVALID_TOP_STAR / INVALID_LIGHT_COLOR / INVALID_SNOW_LEVEL / CUSTOM_TRACK_NOT_FOUND / CONFIRM_MISMATCH / UNKNOWN_ACTION；401 UNAUTHORIZED；403 FORBIDDEN / SUPERADMIN_ONLY / OWNER_ONLY；404 TREE_NOT_FOUND / NOT_FOUND；500 DECRYPT_FAILED
 | 部分幂等；无限流
POST /api/feedback
 | Query/Body: tree；Body: { nickname?, content }（内容 1–500 字）
 | 公开
 | 201: { ok: true, id, message }
 | 400 INVALID_JSON / INVALID_TREE / INVALID_NICKNAME / INVALID_CONTENT；404 TREE_NOT_FOUND；429 RATE_LIMITED
 | 非幂等；5 次/小时/IP
POST /api/report
 | Query/Body: tree；Body: { blessingId, reason, note? }（原因 4 选 1，说明 ≤100 字）
 | 公开
 | 201: { ok: true, id, message }
 | 400 INVALID_JSON / INVALID_TREE / MISSING_BLESSING_ID / INVALID_REASON / NOTE_TOO_LONG；404 TREE_NOT_FOUND / BLESSING_NOT_FOUND；429 RATE_LIMITED
 | 非幂等（未去重）；5 次/小时/IP
GET /api/music
 | Query: tree=<slug>&id=<trackId>；Header: Range（可选）
 | 公开（供树页音频播放）
 | 200 或 206（音频二进制流，Accept-Ranges: bytes, Cache-Control: private, max-age=3600）
 | 400 INVALID_PARAMS；404 TRACK_NOT_FOUND / AUDIO_MISSING；416（Range 越界）
 | 幂等；无限流
POST /api/music
 | Query: tree=<slug>；Header: Authorization；Body: multipart/form-data（file, title?）
 | 登录且 sess.slug === slug（本树树主）
 | 201: { ok: true, track: { id, musicId, title, ext, size, storage, createdAt } }
 | 400 INVALID_TREE / MAX_CUSTOM_TRACKS / INVALID_FORM_DATA / MISSING_FILE / EMPTY_FILE / INVALID_AUDIO_TYPE；401 UNAUTHORIZED；403 FORBIDDEN；413 FILE_TOO_LARGE
 | 非幂等；无限流
DELETE /api/music
 | Query/Body: tree, id；Header: Authorization
 | 登录且 sess.slug === slug（本树树主）
 | 200: { ok: true, deletedId }
 | 400 INVALID_PARAMS；401 UNAUTHORIZED；403 FORBIDDEN；404 TRACK_NOT_FOUND
 | 重复删返回 404；无限流
2. 前后端字段与语义不一致清单
转义口径不一：blessings/reveal/admin 返回的 nickname/content/displayName 为 HTML 转义串，但 POST /api/music 返回的 track.title 为未转义原文（GET /api/blessings 里 customTracks[].title 又为转义串）。
错误码归类混用：index.html:1455-1457 将 GET /api/blessings 的一切 !data.ok（含 400/500）均渲染为 404 未找到页。
音频 MIME 边界：前端 index.html:2083 允许空 file.type，后端 music.js:187 拒绝空 file.type。
幂等响应缺字段：POST /api/blessings 幂等重放（200）不返回 claimToken，前端无法保存认领凭证。
3. 统一错误响应的兼容迁移方案（不破坏现有 242 项测试）
阶段 A（向后兼容增量扩展）：所有后端错误响应保留原有 { ok: false, error, message }，新增 code（与 error 同值）与 requestId（crypto.randomUUID().slice(0, 12)），成功响应保留顶层原字段并可选附 requestId；补齐全部错误分支的中文 message。现有断言 res.ok === false、res.error === 'INVALID_ORNAMENT' 100% 继续通过。
阶段 B（前端统一 API Client 收敛）：前端统一读取 data.code || data.error 与 data.message，集中处理 401/403/404/409/413/429/5xx 与超时重试。
阶段 C（v4+ 清理期）：若后续不再维护旧测试脚本，再评估统一包裹 data 字段。

