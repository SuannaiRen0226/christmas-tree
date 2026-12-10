# 黄昏蓝夜里的圣诞树（v2.5）

多用户冬夜圣诞树祝福平台：朋友在树上挂祝福，正文在服务端加密密封至 **2026-12-24 20:00（北京时间）** 后由树主本人拆封阅读。零前端框架、零构建步骤，直接部署于 Cloudflare Pages + KV + R2。

## 目录结构

- `index.html`：单文件前端（树页、写祝福、成功页、拆封页、404 页、隐蔽后台 `/nathan`）
- `functions/api/_crypto.js`：共享服务端工具（AES-256-GCM 加解密、歌单与主题常量、自传音频清理、限流、会话）
- `functions/api/auth.js`：注册（PBKDF2-SHA256 10 万次 + 16 字节盐）、登录、登出、会话查询
- `functions/api/blessings.js`：读取树与挂件、提交祝福（幂等 + 加密 + 认领凭证）、寄信人修改与撤回
- `functions/api/reveal.js`：平安夜拆封接口（严格服务端时间 + 树主鉴权解密）
- `functions/api/admin.js`：分权管理接口（树主管自己的树；站主仅看全站聚合与公告）
- `functions/api/music.js`：树主自传歌曲上传、Range 分段播放、删除（优先 R2 `MUSIC_UPLOADS`，未绑桶时自动降级 KV）
- `functions/api/feedback.js`：访客意见反馈（仅树主可见正文）
- `functions/api/report.js`：访客举报不当祝福（进树主后台，站主仅看计数）
- `music/`：`prank.opus/.m4a`、`white-christmas.opus/.m4a`、`last-christmas.opus/.m4a`
- `wrangler.toml`：Cloudflare Pages、KV 与 R2 绑定配置

## 站内歌单（5 首 + 每树最多 3 首自传）

| 顺序 | `musicId` | 曲目 | 状态 |
| --- | --- | --- | --- |
| 1 | `christmas-star` | 圣诞星（周杰伦，默认曲） | 音频未提供，暂不可选 |
| 2 | `aegean` | 爱琴海 | 音频未提供，暂不可选 |
| 3 | `prank` | 恶作剧（林依晨） | 可选（`music/prank.opus/.m4a`） |
| 4 | `white-christmas` | White Christmas（翻唱版，2:44） | 可选（`music/white-christmas.opus/.m4a`） |
| 5 | `last-christmas` | Last Christmas（翻唱版，3:34） | 可选（`music/last-christmas.opus/.m4a`） |
| 自传 | `custom:<id>` | 树主在后台上传（≤3 首，单首 ≤10MB） | 仅本树可播可切 |

> 翻唱署名：White Christmas / Last Christmas 翻唱：MonacoLorenzo，CC BY 3.0。

## 环境变量与存储部署

1. **KV 命名空间**：创建并绑定为 `BLESSINGS`。
2. **R2 存储桶**：在 Cloudflare R2 新建桶（如 `christmas-tree-music`），并在 Pages 设置中绑定为 `MUSIC_UPLOADS`（本地未绑 R2 时自动降级 KV 存储）。
3. **环境变量 Secret**：
   - `ADMIN_KEY`：站主超级管理密钥（用于 `/nathan` 站主登录）。
   - `BLESSING_KEY`：32 字节 Base64 密钥（`openssl rand -base64 32`），未配置时本地降级 `enc: 0` 明文兼容。
4. **v1 旧数据迁移**：将旧 KV 键 `blessings:list` 复制到 `tree:nathan:blessings`（服务端也会自动兼容读取旧明文记录）。
四、功能改动清单与优化说明
1. 本轮追加改动（第 11 项 + 挂件防位移）
2. 相比原要求的主动优化说明
3. 前 10 项功能与回归状态
第 1–10 项（翻唱版与署名、意见反馈、/nathan 隐蔽分权后台、AES-256-GCM 加密与隐私页、拆封倒计时、寄信人改撤、树主删树、站主公告、举报、匿名/昵称）与 v1/v2/F-1–F-6/R-1/v2.3/v2.4/F2/F10 全部回归不变式均完整保留。
