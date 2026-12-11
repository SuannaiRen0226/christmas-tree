3. DATA_MODEL.md
1. 当前 KV（BLESSINGS）与 R2（MUSIC_UPLOADS）数据结构
存储
 | Key / Object Path 模式
 | 结构说明
 | 过期策略（TTL）
KV
 | user:<usernameLower>
 | { username, usernameLower, slug, salt, passwordHash, createdAt, schemaVersion }
 | 永久（无清理）
KV
 | session:<64hex>
 | { username, slug, displayName, createdAt }
 | 604800s（7 天）
KV
 | tree:<slug>:meta
 | { slug, ownerUsername, displayName, theme, topStar, lightColor, snowLevel, musicId, createdAt, schemaVersion }
 | 永久（无清理）
KV
 | tree:<slug>:blessings
 | 祝福对象数组：[{ id, treeId, orderNo, slotIndex, nickname, anonymous, enc, iv?, ciphertext?, content, contentLength, ornamentType, createdAt, updatedAt?, hidden, claimTokenHash, clientNonce? }]
 | 永久（无清理）
KV
 | blessings:list
 | v1 遗留默认树祝福数组（仅 slug === 'nathan' 且新 Key 不存在时回退读取）
 | 永久
KV
 | tree:<slug>:feedback
 | [{ id, treeId, nickname, content, createdAt }]
 | 永久（无清理）
KV
 | tree:<slug>:reports
 | [{ id, treeId, blessingId, orderNo, reason, note, status, createdAt, resolvedAt? }]
 | 永久（无清理）
KV
 | tree:<slug>:custom_music
 | [{ id, musicId, title, ext, mime, size, storage: 'r2'|'kv', storageKey, createdAt }]
 | 永久（无清理）
KV
 | music_blob:<slug>:<trackId>
 | R2 未绑定时的音频二进制兜底
 | 永久（删歌/删树时清理）
KV
 | site:trees
 | string[]（树 slug 索引数组）
 | 永久
KV
 | site:config
 | { defaultTheme, defaultMusicId }
 | 永久
KV
 | site:announcement
 | { text, updatedAt }
 | 永久
KV
 | ratelimit:<prefix>:<ip>:<hourBucket>
 | 计数字符串（blessing/feedback/report）
 | 3600s
R2
 | music/<slug>/<trackId>.<ext>
 | 树主自传原始音频二进制，附 httpMetadata.contentType
 | 永久（删歌/删树时清理，失败可能孤立）
2. 存储架构演进评估与迁移要求
维度
 | 继续 KV 优化
 | Cloudflare D1（SQLite）
 | Durable Objects（DO）
 | 混合架构（D1 + KV + R2）
成本
 | 免费层够用，但写放大高
 | 免费层极宽裕（500 万读/日、10 万写/日、5GB）
 | 需 Workers Paid（$5/月起）
 | 免费层可覆盖校园/朋友圈规模
一致性
 | 最终一致，无法根治并发覆盖与唯一约束
 | 强一致事务、UNIQUE 约束、原子自增
 | 单树最强一致，跨树全局唯一仍需协调
 | 结构化数据强一致 + 会话低延迟
性能
 | 读快，但单树大数组与全站 N+1 统计慢
 | 点查毫秒级，聚合统计与分页查询极快
 | 单对象极快，跨对象聚合慢
 | 各取所长，综合性能最优
迁移与维护复杂度
 | 低（仅拆 Key）
 | 中（建 6 张表 + 迁移脚本）
 | 高（状态机与跨 DO 协调复杂）
 | 中（Session/限流留 KV，业务迁 D1，音频留 R2）

评估结论：不建议未经评估盲目迁移；若当前仅小范围测试，可先在 KV 侧完成 P0 安全修补，在开放班级群/朋友圈高并发推广前按需切换至「D1（业务表）+ KV（Session/限流）+ R2（音频）」混合架构。
若执行向 D1 迁移的强制要求：
全量备份：迁移前用脚本导出 KV 全部 Key 快照（含 blessings:list 遗留数据）与 R2 对象清单至本地加密存档。
字段映射：明确映射 users、trees、blessings（保留 enc/iv/ciphertext/content/claim_token_hash/client_nonce）、feedback、reports、custom_tracks、site_kv 7 张表。
幂等脚本与去重：按 id 主键 INSERT OR IGNORE，按 (tree_id, created_at, id) 检测并修复历史重复 orderNo。
双校验：逐树比对迁移前后祝福总数、可见数、隐藏数、反馈数、举报数、自传曲数，并对每棵树抽样调用 decryptBlessingContent 验证 AAD 与解密一致性。
回滚预案：保留原 KV 数据只读不动至少 14 天，通过环境变量开关支持一键回切 KV 读取。
3. 系统架构、请求时序与核心业务流程图
系统结构图（标注前后端职责边界）
flowchart TB
  subgraph Client["前端浏览器 (index.html — 仅负责展示/交互/基础预校验)"]
    UI["公开页与后台视图"]
    LS["localStorage (认领凭证 / 现存Token)"]
    Audio["HTML5 Audio (手动点播)"]
  end

  subgraph Edge["Cloudflare Pages Functions (服务端 — 所有权威校验/加密/鉴权/时间门禁)"]
    Auth["/api/auth (PBKDF2 / Session)"]
    Bls["/api/blessings (幂等/违禁词/限流/AES-GCM加密)"]
    Rev["/api/reveal (服务端时间门禁/树主鉴权/解密)"]
    Adm["/api/admin (RBAC/核验/元配置/删树)"]
    Mus["/api/music (音频校验/Range流式)"]
    FbRp["/api/feedback & /api/report (限流入库)"]
  end

  subgraph Storage["存储与密钥 (仅服务端可访问)"]
    KV["Cloudflare KV (BLESSINGS)"]
    R2["Cloudflare R2 (MUSIC_UPLOADS)"]
    Env["Secrets (BLESSING_KEY / ADMIN_KEY)"]
  end

  UI --> Auth & Bls & Rev & Adm & Mus & FbRp
  Audio --> Mus
  Auth & Bls & Rev & Adm & FbRp --> KV
  Mus --> KV & R2
  Bls & Rev & Adm --> Env
祝福提交与拆封核心时序图
sequenceDiagram
  participant F as 访客/树主浏览器 (前端)
  participant B as /api/blessings (服务端)
  participant R as /api/reveal (服务端)
  participant S as KV & BLESSING_KEY

  Note over F: 前端预校验字数与格式（仅体验提示）
  F->>B: POST /api/blessings (含 clientNonce)
  Note over B: 服务端权威校验: 幂等/原文长度/挂件白名单/违禁词/IP限流
  B->>S: WebCrypto AES-256-GCM 加密 (96-bit IV + AAD)
  B->>S: 写入 tree:<slug>:blessings (含 claimTokenHash)
  B-->>F: 201 { item(不含正文), claimToken }
  Note over F: 前端存 claimToken 至 localStorage，展示火漆回执

  Note over F: 2026-12-24 20:00 后树主点击拆封
  F->>R: GET /api/reveal?tree=<slug> (Bearer Token)
  Note over R: 服务端权威判断: Date.now() >= UNLOCK_AT 且 sess.slug === slug
  R->>S: 读取祝福并用 BLESSING_KEY 逐条解密
  R-->>F: 200 (private, no-store) { items(含正文) }
核心业务状态机与清理流程图（建议 v3.0 服务端强制落地）
flowchart LR
  S["SEALED (密封期: < 2026-12-24 20:00)<br/>服务端允许: 挂祝福/认领改撤/树主二次确认核验<br/>服务端拒绝: /api/reveal (403 LOCKED)"]
  U["UNLOCKED (拆封期: 12-24 20:00 ~ 2027-01-31)<br/>服务端允许: 登录树主拆封阅读<br/>服务端拒绝: 寄信人修改与撤回 (403)"]
  A["ARCHIVED (到期清理期: > 2027-01-31)<br/>服务端 Cron Worker 幂等清理 KV + R2 + 账号<br/>并写入清理审计日志"]

  S -->|"服务端权威时间到达 UNLOCK_AT"| U
  U -->|"服务端权威时间到达 2027-01-31 23:59:59+08:00"| A

