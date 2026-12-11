4. PERMISSION_MATRIX.md
1. 角色 × 接口与核心操作权限矩阵
接口 / 核心能力
 | 未登录访客
 | 已登录普通用户（访问他人树）
 | 本树树主（登录且 sess.slug === slug）
 | 站主（ADMIN_KEY）
 | 代码隔离依据
浏览公开树（GET /api/blessings）
 | 允许（仅公开元数据，无正文）
 | 允许（同访客）
 | 允许（公开列表同样无正文）
 | 允许
 | blessings.js:38-52, 106
提交祝福（POST /api/blessings）
 | 允许（5 次/小时/IP）
 | 允许（同访客，前端预填显示名）
 | 允许
 | 允许
 | blessings.js:134-229
凭认领凭证查改撤（GET?claimId / PUT / DELETE /api/blessings）
 | 解锁前凭匹配 claimToken 允许；解锁后 403
 | 同左（仅凭凭证，不认账号）
 | 同左（无凭证不可改他人）
 | 无凭证 403
 | blessings.js:72-104, 231-348
拆封阅读（GET /api/reveal）
 | 解锁前 403 LOCKED；解锁后 401 OWNER_REQUIRED
 | 解锁前 403 LOCKED；解锁后 403 FORBIDDEN
 | 解锁前 403 LOCKED；解锁后 200 允许解密
 | 401（不认 ADMIN_KEY）
 | reveal.js:23-59
管理自己树元数据/列表（GET /api/admin）
 | 401
 | 传他人 tree 返回 403 FORBIDDEN；不传返回自己树
 | 200 允许（含反馈与举报正文）
 | 传 tree 返回元数据（反馈/举报/自传曲置空）
 | admin.js:31-51, 177-221
核验单条祝福正文（POST /api/admin inspect）
 | 401
 | 403
 | 200 允许（需 confirmed: true）
 | 403 OWNER_ONLY
 | admin.js:285-291
隐藏/恢复祝福与改树设置（toggle_hide / update_meta）
 | 401
 | 403
 | 200 允许
 | 当前 200 允许（见 BUG-007，建议收紧）
 | admin.js:318-327, 352-406
删祝福 / 处理举报 / 删整棵树（POST /api/admin）
 | 401
 | 403
 | 200 允许（删树需 confirmSlug）
 | 403 OWNER_ONLY
 | admin.js:329-350, 408-434
读取全站统计与配置（GET /api/admin?scope=site & set_*）
 | 401
 | 403 SUPERADMIN_ONLY
 | 403 SUPERADMIN_ONLY
 | 200 允许（零祝福/反馈正文）
 | admin.js:137-150, 249-279
播放自定义音频（GET /api/music）
 | 允许（需知 tree 与 id）
 | 允许
 | 允许
 | 允许
 | music.js:54-135
上传/删除自定义音频（POST/DELETE /api/music）
 | 401
 | 403 FORBIDDEN
 | 允许（≤3 首，≤10MB）
 | 401（不认 ADMIN_KEY）
 | music.js:141-152, 255-272
提交意见反馈（POST /api/feedback）
 | 允许（5 次/小时/IP）
 | 允许
 | 允许
 | 允许
 | feedback.js:12-60
提交举报（POST /api/report）
 | 允许（限当前树可见祝福，5 次/小时/IP）
 | 允许
 | 允许
 | 允许
 | report.js:15-76
读取他人祝福正文 / 他人反馈正文
 | 绝对禁止
 | 绝对禁止
 | 仅限自己树
 | 绝对禁止
 | reveal.js:53, admin.js:202, 286
2. 越权绕过核查结论
全部敏感读/写均在服务端通过 getSession 校验 sess.slug === slug 或 claimTokenHash 校验，不存在仅靠前端隐藏按钮隔离的漏洞；改 URL ?tree=、blessingId 或 trackId 均会被对应服务端逻辑拦截。
唯一需收紧的权限边界：admin.js 中 update_meta 与 toggle_hide 未限制 auth.role === 'owner'（BUG-007），建议至少将 update_meta 收紧为 OWNER_ONLY。

