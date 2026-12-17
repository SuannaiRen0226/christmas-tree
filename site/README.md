# Winterlight · 圣诞树祝福网站（v3.5）

多用户冬夜圣诞树祝福平台：访客免登录即可挂祝福与挂件，正文在服务端加密密封至 **2026-12-24 20:00（北京时间）** 后停止收信、编辑和撤回，仅限对应树主本人拆封阅读。零前端构建步骤，原生 HTML/CSS/JS + WebGL/SVG 直接部署于 Cloudflare Pages、Durable Objects、KV 与 R2。

## 目录结构

- `index.html`：单文件前端（双形态 3D 树、写祝福工坊、火漆封缄动画、拆信阅读器、1080×1920 纪念海报、树主控制台 `/nathan`、项目 35 版迭代历程弹窗）
- `_headers`：页面路由（`/`、`/index.html`、`/nathan`、`/t/*`）强制 `Cache-Control: no-cache, must-revalidate`；内置音频（`/music/*`）长缓存 7 天
- `functions/api/_crypto.js`：共享服务端工具（AES-256-GCM 加解密、3 首歌单与主题常量、Bearer + `wl_session` Cookie 解析、多 Cookie 响应构造、限流、R2/KV 清理）
- `functions/api/auth.js`：PBKDF2-SHA256 注册/登录/登出/会话校验；30 天 `HttpOnly` 会话 Cookie；每设备及纯 IPv6 单次注册锁（不采集、不保存、不限制 IPv4）
- `functions/api/blessings.js`：免登录挂祝福（幂等 nonce + AES-GCM 加密 + 认领凭证）、凭认领凭证在解锁前修改/撤回、公开挂件列表（剥离正文）
- `functions/api/reveal.js`：平安夜拆封接口（严格服务端时间锁 + 登录树主本人校验解密）
- `functions/api/admin.js`：树主后台与站主全站概览（Nathan 登录即有权限）；未到解锁时间 `inspect` 强制 `403 LOCKED`；`resolve_report` 返回 `410 REPORT_DISABLED`；删树同步清理设备注册锁
- `functions/api/feedback.js`：访客意见反馈（仅对应树主可见正文）
- `functions/api/report.js`：已下线关闭，统一返回 `410 REPORT_DISABLED`
- `functions/api/music.js`：树主自传歌曲上传、Range 分段播放、删除（优先 R2 `MUSIC_UPLOADS`，降级 KV）
- `music/`（部署时从线上或本地备份目录合入，不入 Git）：`christmas-star.{opus,m4a}`、`prank.{opus,m4a}`、`jingle-bells.{opus,m4a}`
- `wrangler.toml`：Cloudflare Pages 的 KV、R2 与 Durable Object 绑定。

## 站内歌单（3 首默认自动连播 + 每树最多 3 首自传）

| 顺序 | `musicId` | 曲目 | 歌手 / 说明 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | `christmas-star` | 圣诞星 | 周杰伦（默认自动播放） | 可选（`music/christmas-star.opus/.m4a`） |
| 2 | `prank` | 恶作剧 | 林依晨 | 可选（`music/prank.opus/.m4a`） |
| 3 | `jingle-bells` | Jingle Bells | Joe Williams | 可选（`music/jingle-bells.opus/.m4a`） |
| 自传 | `custom:<id>` | 树主自传歌曲 | ≤3 首，单首 ≤10MB，仅本树可播 | 可选（R2 `MUSIC_UPLOADS`） |

## 正式发布

1. 在同一个 Cloudflare 账号部署相邻的 `letter-store/` Worker。执行 `wrangler deploy --config letter-store/wrangler.toml`。首发迁移创建 `LetterStore` 和 `SendLimit` 两个 SQLite Durable Object 类。Worker 没有公开域名，使用现有的 `BLESSINGS` 命名空间读取旧信。
2. 核对生产 Pages 项目 `nathan-christmas-tree-2026` 的 KV、R2 和两个 Durable Object 绑定。保留已有的 `BLESSING_KEY`。保留现有的 `ADMIN_KEY` 可继续用站主密钥登录。生产变量 `SUPERADMIN_USERNAME=nathan` 授权给已存在的 Nathan 账号，注册端会保留这个用户名。
3. 在切换前备份生产 KV 中各树的信件原记录。在维护窗口暂停旧版本的寄信、编辑、撤回、隐藏和删除，等旧请求结束及 KV 写入完成同步后切换版本。每棵树首次读取或写入时，Durable Object 导入该树的 KV 原记录，保留编号、挂位、加密字段和认领哈希。之后该树的信件以 Durable Object 为准。
4. 把线上原有的 6 个内置音频文件复制到临时发布目录的 `music/`。确认临时目录包含 `index.html`、样式、脚本、图片、`functions/`、`_headers` 和 `wrangler.toml`。从该目录运行 `wrangler pages deploy . --project-name nathan-christmas-tree-2026 --branch main`。
5. 确认生产域名能加载首页、树页、渲染素材和内置歌曲。登录 Nathan，核对树数及自己的树管理入口。使用隔离绑定验证并发寄信和封箱状态，生产信件只读核对。

开始写入 Durable Object 后，回滚页面时继续使用有 Durable Object 绑定的 API 版本。切回只读旧 KV 的 API 会使新版写入的信件消失。
