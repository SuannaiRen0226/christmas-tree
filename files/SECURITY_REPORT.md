5. SECURITY_REPORT.md
1. 安全发现总览（按风险等级）
优先级
 | 编号
 | 核心安全风险
 | 影响面
P0
 | BUG-001
 | 生产缺失 BLESSING_KEY 时静默降级明文写入 enc: 0
 | 全站祝福隐私底线
P0
 | BUG-004
 | ADMIN_KEY 允许 URL ?key= 传参 + 前端 sessionStorage 长期明文存永久密钥
 | 全站站主最高权限
P0
 | BUG-002 / BUG-003
 | KV 并发读改写导致祝福覆盖丢失、同名注册账号覆盖
 | 数据完整性与账号归属
P1
 | BUG-005
 | localStorage 存 7 天 Token + 前端 16 处 innerHTML 拼接
 | 树主会话窃取与 XSS
P1
 | BUG-006
 | 登录/注册无限流（暴破/刷号）+ 登录跳过 PBKDF2 时间差
 | 账号安全与资源耗尽
P1
 | BUG-007
 | 站主可调 update_meta/toggle_hide 修改他人树
 | 最小权限原则偏差
P1
 | BUG-008
 | 页面底部 .privacy-note 与树主应急核验权限表述冲突
 | 隐私合规与用户信任
P1
 | BUG-009
 | 2027-01-31 数据清理无服务端定时任务
 | 数据生命周期合规
P1
 | BUG-010
 | 音频上传无魔数检测、缺 nosniff、R2/KV 删除部分失败留孤立文件
 | 恶意文件托管与存储泄漏
2. 隐私文案修正建议
将 index.html:698, 739, 776 统一调整为：「内容经加密传输并密封保存，平安夜 20:00 前不对任何访客公开（仅树主处理异常时可在后台二次确认核验）；解锁后也仅登录的树主本人可拆封阅读。」，与隐私说明弹窗（1749 行）及后端真实权限完全一致。
3. 2027-01-31 可部署自动清理机制设计
部署形态：新增独立轻量 Worker（如 christmas-tree-cleanup），绑定同一 KV BLESSINGS 与 R2 MUSIC_UPLOADS，配置 triggers.crons = ["0 18 * * *"]（北京时间每日 02:00）。
执行流程：
校验 Date.now() >= Date.parse('2027-02-01T00:00:00+08:00')（支持手工传入 dryRun=true 预演）。
分页列举 site:trees 与 kv.list({ prefix: 'tree:' }) 获取全量 slug。
逐树清理（每步独立 try/catch，单树失败记日志不中断全局）：先列举并删除 R2 前缀 music/<slug>/ 下全部对象（顺带清理历史孤立音频）→ 删除 tree:<slug>:custom_music 及 music_blob:<slug>:* → 删除 blessings、feedback、reports、meta（及默认树 blessings:list）→ 删除对应 user:<ownerLower> → 从 site:trees 移除。
清理完成后将执行时间、处理树数、删除 Key/R2 数、失败列表写入 site:cleanup_log:<YYYY-MM-DD>（TTL 90 天）；全程幂等，重复触发安全。
4. 分阶段修复优先级路线
立即修（安全与契约加固）：BUG-001（生产禁明文降级）、BUG-004（移除 ?key= + 站主短期会话）、BUG-006（登录/注册限流）、BUG-007（收紧 update_meta 权限）、BUG-008（隐私文案对齐）、BUG-010（魔数校验 + nosniff + 补偿清理）、BUG-011（服务端 JSON 兜底 + 前端错误分流）。
前端重构期同步修：BUG-005（前端清零 innerHTML + 评估 Cookie 会话与 CSRF）、BUG-014（统一转义/原文口径）、BUG-019（倒计时时钟校正）。
高并发/到期前落地：BUG-002 / BUG-003 / BUG-012 / BUG-015（按需平滑迁入 D1 + KV + R2 混合架构）、BUG-009（2027-01 之前上线 Cron 清理 Worker）、BUG-013 / BUG-016 / BUG-017 / BUG-018。
关于修复时机的一句话：BUG-001（生产禁明文降级）、BUG-004（移除 ?key= 并改站主短期会话）、BUG-005（清除前端 innerHTML 并加固会话）、BUG-006（登录注册限流）、BUG-007（收紧 update_meta 权限）、BUG-008（修正隐私文案矛盾）、BUG-010（音频魔数与 nosniff）、BUG-011（后端兜底 JSON 与前端错误分流）以及 BUG-014（转义口径统一）必须在 Batch 4 之前修完；而 BUG-002/003/012/015（D1 并发架构升级）、BUG-009（2027-01-31 定时清理 Worker）、BUG-013（KDF 参数与多端吊销）、BUG-016（举报去重与归档态）以及 BUG-017/018/019 可以放到后续批次分步推进。
