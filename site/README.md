# Winterlight · 圣诞树祝福网站（v3.4 线上版）

多用户冬夜圣诞树祝福平台：访客免登录即可挂祝福与挂件，正文在服务端加密密封至 **2026-12-24 20:00（北京时间）** 后仅限对应树主本人拆封阅读。零前端构建步骤，原生 HTML/CSS/JS + WebGL/SVG 直接部署于 Cloudflare Pages + KV + R2。

## 目录结构

- `index.html`：单文件前端（双形态 3D 树、写祝福工坊、火漆封缄动画、拆信阅读器、1080×1920 纪念海报、树主控制台 `/nathan`、项目 35 版迭代历程弹窗）
- `_headers`：页面路由（`/`、`/index.html`、`/nathan`、`/t/*`）强制 `Cache-Control: no-cache, must-revalidate`；内置音频（`/music/*`）长缓存 7 天
- `functions/api/_crypto.js`：共享服务端工具（AES-256-GCM 加解密、3 首歌单与主题常量、Bearer + `wl_session` Cookie 解析、多 Cookie 响应构造、限流、R2/KV 清理）
- `functions/api/auth.js`：PBKDF2-SHA256 注册/登录/登出/会话校验；30 天 `HttpOnly` 会话 Cookie；每设备及纯 IPv6 单次注册锁（不采集、不保存、不限制 IPv4）
- `functions/api/blessings.js`：免登录挂祝福（幂等 nonce + AES-GCM 加密 + 认领凭证）、凭认领凭证在解锁前修改/撤回、公开挂件列表（剥离正文）
- `functions/api/reveal.js`：平安夜拆封接口（严格服务端时间锁 + 登录树主本人校验解密）
- `functions/api/admin.js`：树主后台与站主全站概览；未到解锁时间 `inspect` 强制 `403 LOCKED`；`resolve_report` 返回 `410 REPORT_DISABLED`；删树同步清理设备注册锁
- `functions/api/feedback.js`：访客意见反馈（仅对应树主可见正文）
- `functions/api/report.js`：已下线关闭，统一返回 `410 REPORT_DISABLED`
- `functions/api/music.js`：树主自传歌曲上传、Range 分段播放、删除（优先 R2 `MUSIC_UPLOADS`，降级 KV）
- `music/`（部署时从线上或本地备份目录合入，不入 Git）：`christmas-star.{opus,m4a}`、`prank.{opus,m4a}`、`jingle-bells.{opus,m4a}`
- `wrangler.toml`：Cloudflare Pages、`BLESSINGS` KV 与 `MUSIC_UPLOADS` R2 绑定配置

## 站内歌单（3 首默认自动连播 + 每树最多 3 首自传）

| 顺序 | `musicId` | 曲目 | 歌手 / 说明 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | `christmas-star` | 圣诞星 | 周杰伦（默认自动播放） | 可选（`music/christmas-star.opus/.m4a`） |
| 2 | `prank` | 恶作剧 | 林依晨 | 可选（`music/prank.opus/.m4a`） |
| 3 | `jingle-bells` | Jingle Bells | Joe Williams | 可选（`music/jingle-bells.opus/.m4a`） |
| 自传 | `custom:<id>` | 树主自传歌曲 | ≤3 首，单首 ≤10MB，仅本树可播 | 可选（R2 `MUSIC_UPLOADS`） |

## 环境变量与存储部署

1. **KV 命名空间**：`BLESSINGS`（生产 ID 见 `wrangler.toml`）。
2. **R2 存储桶**：`christmas-tree-music`，绑定名 `MUSIC_UPLOADS`。
3. **环境变量 Secret**（仅存在 Cloudflare Pages Secret，不入库）：
   - `ADMIN_KEY`：站主全站只读元数据密钥。
   - `BLESSING_KEY`：32 字节 Base64 AES-256-GCM 祝福加密密钥。
4. **部署要求**：需将 6 个音频放入临时构建目录的 `music/` 后，在目录内执行 `wrangler pages deploy . --project-name nathan-christmas-tree-2026 --branch main`，确保 Functions 与 `_headers` 一并发布且生产绑定完整。
