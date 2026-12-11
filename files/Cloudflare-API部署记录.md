# Cloudflare API 部署记录（圣诞树祝福网站）

> 记录时间：2026-12-10（北京时间）。部署方式：Cloudflare API 连接器（`/opt/hatch/bin/cloudflare execute`，`cloudflare.request`）。浏览器上传路线走不通后改走 API。
> 注意：管理口令 ADMIN_KEY 的值不写入任何文件，仅以 Production 环境变量形式存在于 Cloudflare 项目配置中。

## 1. 账号与项目

| 项目 | 值 |
|---|---|
| Cloudflare 账号 ID | `d1b90e4fd3797de0ec2f204eee7cafd9`（邮箱 bnyysy463822@outlook.com 的账号） |
| Pages 项目 | `nathan-christmas-tree-2026`（production branch `main`，子域名 `nathan-christmas-tree-2026.pages.dev`） |
| 自定义域名 | `tree.nathan.qzz.io`（状态 active，见 §5） |
| 区域（zone） | `nathan.qzz.io`，ID `5f276c3cbda8a015ee12c032cee3ade9`，状态 active |
| KV 命名空间 | `nathan-christmas-tree-blessings`，ID `a2aa89d5afc64a5fb43d5161eb1a890b` |
| KV 绑定 | 变量名 `BLESSINGS` → 上述 namespace（production 与 preview 均已绑定） |
| ADMIN_KEY | Production 与 preview 均已设为 `secret_text` 类型环境变量（值不记于此） |
| 压缩规则 | ruleset `c63b10a29d794e7e86abceee3833be3b`（名 `tree-nathan-qzz-io-no-compression`），phase `http_response_compression`，对 `http.host eq "tree.nathan.qzz.io"` 禁用边缘压缩（algorithms `[{name:"none"}]`），见 §6 |

## 2. 正确的 direct-upload 流程（已验证）

1. `GET /accounts/{id}/pages/projects/{project}/upload-token` 拿 JWT（须在同一次 execute 调用内取用，跨调用不保留）。
2. `POST /pages/assets/check-missing`（**路径无 account 前缀**，见 §3），`Authorization: Bearer <jwt>`，body `{hashes:[...]}`。
3. `POST /pages/assets/upload`，JWT 鉴权，body 为 JSON 数组：`[{key, value(base64), metadata:{contentType}, base64:true}]`。
4. `POST /pages/assets/upsert-hashes`，JWT 鉴权，body `{hashes:[...]}`。
5. `POST /accounts/{id}/pages/projects/{project}/deployments`（multipart/form-data，账号 OAuth token 鉴权），字段见 §4。不带 `branch` 即为 production 部署。

`cloudflare.request` 支持 `headers` 选项（打印的接口定义里未列出，但可用），JWT 靠它传。

## 3. 踩过的坑（按发现顺序）

- **Asset hash 是 BLAKE3，不是 MD5**：`blake3(base64(file_bytes) + extension_without_dot).hex()[:32]`。MD5 哈希上传后部署全 404（文件存在错误的 key 下，无法解析）。BLAKE3 计算需 `pip install blake3`（曾装在 `/tmp/blake3venv`，/tmp 被清理后重装于 `/tmp/blake3venv2`）。
- **Asset 端点路径无 account 前缀**：正确路径是 `/pages/assets/check-missing`、`/pages/assets/upload`、`/pages/assets/upsert-hashes`。用 `/accounts/{id}/pages/assets/...` 会返回 404 `{"code":1000,"error":"not_found"}`。本轮曾因此误判上传失败一次（实际是路径错），以 `check-missing` 返回 `[]` 为准。
- **CLI argv 上限约 128 KB**（内核 MAX_ARG_STRLEN）：120 KB 参数可行，140 KB 报 "Argument list too long"。`cloudflare execute` 只有 `--arguments-json` 一种传参方式，无文件/标准输入传参。后果：单个文件 base64 超过约 120 KB 就塞不进一次 execute 调用。
- **OAuth token 不能创建 API token**：`GET /user/tokens/permission_groups` 返回 403（无 API Tokens Write/Read scope）；`GET /user/tokens/verify` 对 OAuth token 返回 401（属正常，非连接故障）。因此 wrangler 配新 token 的路线走不通。
- **`functions/` 不能直接进 manifest**：放在部署输出目录里的 `functions/` 会被当作静态文件公开。Pages Functions 必须先用 `wrangler pages functions build` 编译成 worker bundle，再以 `_worker.bundle` 形式随部署请求发送（见 §4）。预览部署曾因此把 4 个 JS 源码文件公开可读，后续部署已修正。
- **Manifest key 需带前导斜杠**：`"/index.html"`、`"/functions/api/auth.js"`（按 wrangler `upload.ts` 的 `` `/${fileName}` ``）。`_headers`/`_redirects` 是部署请求的独立 form 字段，不是 manifest 条目。
- **预压缩首页会被边缘二次 gzip**：v2 时期 index.html 126,589 字节塞不进单次调用，只能传 gzip 版（30,847 字节）并用 `_headers` 声明 `Content-Encoding: gzip`；实测边缘仍会再压一次（wire 30,875 字节，浏览器解一次得到的是 gzip 文件本身）。`Cache-Control: no-transform` 无效；把 asset 的 contentType 改成 `application/octet-stream` 也无效；经独立网络路径（browser.open 抓取）验证不是本机代理造成，是边缘行为。最终解决办法见 §6。

## 4. Pages Functions 的打包与发送

```bash
npx -y wrangler@4 pages functions build functions \
  --outdir /tmp/functions-build-v22 \
  --output-config-path /tmp/functions-build-v22/functions-config.json \
  --output-routes-path /tmp/functions-build-v22/_routes.json
# 产物：index.js（bundled worker，v2.2 为 44,059 字节）、functions-config.json、_routes.json
# _routes.json include: /api/reveal, /api/blessings, /api/auth, /api/admin
```

`_worker.bundle` 是 **multipart 嵌套 multipart**：内层 multipart 含 `metadata` 字段（JSON `{"main_module":"index.js"}`）和每模块一个 part（`Content-Type: application/javascript+module`）；外层把它作为一个 part，Content-Type 必须带上内层 multipart 的 boundary（`multipart/form-data; boundary=...`）。部署请求的 form 字段：`manifest`、`_worker.bundle`、`functions-filepath-routing-config.json`、`_routes.json`（`_headers` 仅在需要时加）。

## 5. 自定义域名

- `POST /accounts/{id}/pages/projects/{project}/domains` 添加 `tree.nathan.qzz.io`，返回 id `ea635eaa-e24d-4eb4-90fa-4dc63f6ec5f1`，初状态 `initializing` → `pending`。
- 区域内无对应 DNS 记录导致一直 pending，手动创建：`POST /zones/{zone_id}/dns_records`，`{type:"CNAME", name:"tree", content:"nathan-christmas-tree-2026.pages.dev", proxied:true}`，记录 id `18733ce62e1e5266d63fe50098a4a39b`。随后域名状态变为 `active`。
- 生产部署的 aliases 包含 `https://tree.nathan.qzz.io`。

## 6. 首页 double-gzip 问题的最终处理

v2.2 的 index.html 缩到 86,101 字节，base64 114,804 字符，可放进单次 execute 调用（约 116 KB 参数），因此改传**未压缩**的 index.html，边缘按需压缩一次，不再 double-gzip：

- 未压缩版 hash：`91eda7484f44076170bf26fc5989d404`（`blake3(base64(html)+"html")[:32]`），md5 `1c371e6d258aa0398cb0f5ed10fbbf41`。
- 自定义域名上保留 §1 的压缩规则（algorithms `none`）：该域名下首页以 86,101 字节原样下发，不压缩；pages.dev 下边缘正常压缩一次（wire 约 20 KB）。两者实测均正确解码为原始 HTML。
- 若将来首页再次变大、被迫传 gzip 版，需改用 worker 代发首页或另寻上传途径（见 §8 音频同理）。

## 7. 生产部署 v2.2（当前线上版本）

- 部署 ID：`0e47c89c-e465-493f-954c-1cdd31625fa0`
- pages.dev：`https://0e47c89c.nathan-christmas-tree-2026.pages.dev`（environment production）
- 自定义域名：`https://tree.nathan.qzz.io`
- 部署阶段：`deploy/success`
- manifest：仅 `{"/index.html": "91eda7484f44076170bf26fc5989d404"}`（无 functions/ 条目，无 `_headers`）
- Worker bundle：v2.2 functions 编译产物（index.js 44,059 字节；auth.js 6,574、blessings.js 7,219、reveal.js 3,170、admin.js 9,051）

### 上线验证（2026-12-10 03:5x，全部通过）

| 检查 | 结果 |
|---|---|
| pages.dev 首页 `curl --compressed` | md5 `1c371e6d258aa0398cb0f5ed10fbbf41`，与 v2.2 源文件一致；wire 约 20 KB（边缘单次 gzip） |
| tree.nathan.qzz.io 首页 | 86,101 字节，HTTP 200，md5 与源文件一致；标题 `Nathan 的圣诞树 · 平安夜一起拆祝福` |
| `/api/blessings`（两个域名） | HTTP 200 JSON，`musicId:"christmas-star"`（v2.2 默认曲），`unlocked:false`，`totalCount:0` |
| `/api/auth` GET | HTTP 200 `{"authenticated":false}` |
| `/api/reveal?tree=nathan` GET | HTTP 403 `LOCKED`，含中文提示、serverNow、unlockAt、remainingMs（未到 2026-12-24 20:00） |
| `/api/admin` GET（无口令） | HTTP 401 `UNAUTHORIZED` |
| `/api/blessings` POST 昵称超长 | HTTP 400 `INVALID_NICKNAME`，未写入数据 |
| `/functions/api/blessings.js` | 返回首页 HTML（86,101 字节），JS 源码不再公开 |
| KV 绑定与 ADMIN_KEY | production/preview 均已绑定 BLESSINGS，ADMIN_KEY 为 `secret_text` |
| 自定义域名 | `tree.nathan.qzz.io` 状态 active |

## 8. 未解决：音频文件未部署

- `music/prank.opus`（4,896,016 字节，base64 约 6.5 MB）、`music/prank.m4a`（7,386,726 字节，base64 约 9.8 MB）均远超单次 execute 调用的约 128 KB 参数上限，**无法经 API 上传**；按任务要求未反复硬试。
- 现状：`/music/prank.opus` 与 `/music/prank.m4a` 请求均返回首页 HTML（SPA fallback，HTTP 200，86,101 字节），不影响页面与 API；音乐播放功能不可用，站点按 F2 降级设计处理。
- 可行的下一步（二选一）：① Nathan 在浏览器里用 Cloudflare 控制台多文件上传补传两个音频（此前多文件选择曾失败，单文件上传成功）；② 在有 Cloudflare API token 的机器上用 wrangler 上传。音频补传后无需改代码，manifest 需把两个文件 hash 加进去再部署一次。

## 9. 已清理的旧部署

以下部署在 v2.2 生产部署上线并验证通过后删除（DELETE `/deployments/{id}`；带 alias 的预览部署 `02a8a34d` 需加 `?force=true`，否则报 400 code 8000035）：

- `286f0006-8f40-4142-9b68-6cb6771eb82d`（预览，MD5 哈希时代）
- `c2d3461e-f1d1-44f5-bd21-f992a1df9f72`（预览，gzip 测试，double-gzip）
- `ad34183f-9b09-473d-8560-478af6caf04b`（预览，worker bundle + gzip，double-gzip）
- `02a8a34d-e337-4893-9767-ecd310a77932`（预览，worker bundle + octet-stream，仍 double-gzip）
- `348c407b-8396-4d02-a2a7-2642d4414070`（旧 production，MD5 时代，已被取代）

清理后项目仅剩生产部署 `0e47c89c`。

## 10. 仍待线上/真机验收的事项

v2.2 本地实测 120/120 已过；以下 17 项须上线或真机验证（见 `files/验收结果-v1第一轮.md` 的在线清单与 v2 补充项）：多宽度渲染、微信/QQ 内置浏览器、真实 KV 流程（注册、提交、解锁、管理）、Lighthouse、真实音乐播放与 5 种状态（音频未部署前无法验）、解锁仪式视觉、主题切换、注册流程、树链接分享。

## 11. 生产部署 v2.5（2026-12-10 14:45，当前线上版本）

部署方式改走 **wrangler + API 令牌**：Nathan 在 Cloudflare 控制台新建了 API 令牌（仅 Pages:Edit 权限），经 Secure Vault 存入自定义连接器 `custom.cloudflare-api-token`；本机助手 `~/workspace/custom-connectors/custom.cloudflare-api-token/bin/cf.py`（通用 API 调用）与 `bin/cf-wrangler.sh`（取 `hsurr:` surrogate 注入 `CLOUDFLARE_API_TOKEN` 后调 `npx wrangler@4`，authd 在出口处换成真实令牌）均已验证可用。`cloudflare execute` 的 128KB 参数上限与沙箱 fetch 403（实测）使旧 API 直传流无法传首页（112,842 字节）与音频（共约 31MB），自此废弃；§2–§4 的旧流程仅作档案参考。

### 前置准备（均已完成）

- R2 桶 `christmas-tree-music` 已创建（`wrangler r2 bucket create`）。
- `BLESSING_KEY`（32 字节 Base64 AES-256-GCM 密钥）已设为 `secret_text`：production 用 `wrangler pages secret put BLESSING_KEY --project-name nathan-christmas-tree-2026`（stdin 传值，不落盘）；preview 用 PATCH 项目接口补设（`bin/set-preview-blessing-key.py`，同样 stdin 传值）。PATCH `deployment_configs.*.env_vars` 是按 key 合并的，实测 `ADMIN_KEY` 在两次操作后仍在，未被覆盖。注意：`wrangler pages secret put` 无 `--env` 选项，只写 production。
- `site/wrangler.toml` 的 `[[kv_namespaces]]` 占位 ID 已改为真实 ID `a2aa89d5afc64a5fb43d5161eb1a890b`（KV 命名空间 ID 不是密钥，可明文记录）。

### 部署过程（四次部署，教训见下）

| 部署 | 结果 | 原因 |
|---|---|---|
| `ce030cc0` 14:43 | 静态-only，`/api/*` 全部返回首页 HTML | 在 `/home/hatch` 下执行 `pages deploy /tmp/deploy-site-v25`，wrangler 未在 cwd 发现 `functions/`，没编 worker |
| `00348136` 14:44 | `/api/blessings` 500（error 1101） | 从部署目录内重发后编上了 worker，但 staging 的 `wrangler.toml` 被删掉了 `[[kv_namespaces]]`，部署覆盖了 production 的 KV 绑定（`env.BLESSINGS` 为空） |
| `6303bff0` 14:44 | 同上 500 | 补回 KV 的编辑没生效（占位符早已被删，replace 没匹配上），又发了一次 |
| `fb9b6aa9` 14:45 | **成功，当前生产** | staging `wrangler.toml` 补回真实 KV ID 后重发；9 个文件（8 个已上传，1 个新传）+ Functions bundle |

**教训（下次部署必遵守）：**
1. `wrangler pages deploy` 必须在部署目录内执行（`cd` 进去再 `pages deploy .`），否则不编 Functions。
2. `wrangler.toml` 里的 bindings 会**覆盖** production 的同类绑定：删掉的绑定会被删掉。`wrangler.toml` 必须与目标绑定状态一致（KV 用真实 ID，R2 桶须先建好）。
3. 部署后立即查项目配置确认 bindings，不要只看部署成功提示。

### 生产部署 v2.5

- 部署 ID：`fb9b6aa9-9637-4045-a3b9-e72928fd527d`，environment production，阶段 `deploy`
- pages.dev：`https://fb9b6aa9.nathan-christmas-tree-2026.pages.dev`
- 自定义域名：`https://tree.nathan.qzz.io`（active）
- 内容：index.html 112,842 字节（md5 `14eaa4e0d542c0cbf086b63307b08587`）+ 6 个音频（prank.opus/m4a、white-christmas.opus/m4a、last-christmas.opus/m4a）+ README.md；Functions bundle 84,822 字节（8 个 API：auth、blessings、reveal、admin、feedback、report、music + `_crypto`）
- 绑定：production 与 preview 均有 KV `BLESSINGS`、secret `ADMIN_KEY` + `BLESSING_KEY`；production 有 R2 `MUSIC_UPLOADS` → `christmas-tree-music`（preview 暂无 R2 绑定）

### 上线验证（2026-12-10 14:45–14:47，全部通过）

| 检查 | 结果 |
|---|---|
| 首页 md5（tree.nathan.qzz.io 与 pages.dev） | 200，与源文件一致 `14eaa4e0d542c0cbf086b63307b08587`，标题 `… 的圣诞树` |
| 6 个音频 | 全部 200，字节数与源文件一致，content-type 正确（m4a `audio/mp4`，opus `audio/ogg`）；`file` 验为真实 AAC / Opus 数据，不再是首页 HTML |
| `/api/blessings?tree=nathan` | 200 JSON，`unlocked:false`，歌单：prank、white-christmas、last-christmas 均为可用，圣诞星/爱琴海仍置灰 |
| `/api/reveal?tree=nathan` | 403 `LOCKED`，含 serverNow、unlockAt、remainingMs |
| `/api/admin` 无口令 | 401 `UNAUTHORIZED` |
| `/api/auth` GET | 200 `{"authenticated":false}` |
| `/functions/api/blessings.js` | 返回首页 HTML，源码不公开 |
| `/nathan` 隐藏后台 | 200，首页 HTML（SPA 路由） |
| 加密端到端（临时账号 `e2e_dep_20261210`） | 注册 201 → 提交祝福 201 → 列表不含正文 → 树主 inspect 原样解密出原文 → 删除祝福后列表归零（KV 延迟约 75 秒后可见）。证明 `BLESSING_KEY` 的 AES-256-GCM 写入/解密链路真实可用。临时祝福已删，账号与空树留待后续统一清理 |
| KV 延迟 | 写入后约 60–75 秒才在另一边缘副本可见，属正常最终一致性，非 bug |

### 遗留

- 旧部署暂未删除（`0e47c89c` v2.2、`ce030cc0`、`00348136`、`6303bff0`），确认线上稳定后再清理。
- Nathan 树上现有 2 条祝福待清理：`验收测试`（star，v2.2 验收遗留）与 `你好`（letter，来源待核对）；临时账号 `e2e_dep_20261210` 及其空树、`qa_test_20261210`、`qa_api_20261210` 两个旧验收账号一并待清理。
- 仍待真机验证：窄屏 375px 渲染、微信/QQ 内置浏览器、真实音乐播放与 5 种按钮状态、解锁仪式视觉、Lighthouse。`§8 音频未部署` 一节自此作废，音频已随 v2.5 上线。

## 12. 生产部署 MU-001 换歌版（2026-12-10 16:37，当前线上版本）

- 方式：`cf-wrangler.sh`（surrogate 令牌）+ `wrangler@4`，在 `site/` 内执行 `pages deploy . --project-name nathan-christmas-tree-2026`，一次成功，无报错、无需审批卡片。
- 部署 ID：`fde96114-2f4f-4394-846d-79af12931682`，environment production；pages.dev：`https://fde96114.nathan-christmas-tree-2026.pages.dev`；自定义域名 `https://tree.nathan.qzz.io`（active）。
- 内容：index.html 112,637 字节（md5 `13766eff870c9616869c013a2e98e7ba`，Laris 部署后独立复核一致）+ 6 个音频（christmas-star、jingle-bells、prank 各 opus/m4a）；翻唱音频（white/last-christmas）已从部署中移除，其 URL 返回 SPA 首页 HTML，不再是音频。Functions 与 v2.5 相同 8 个 API。
- 绑定：部署后 API 实查，production 仍有 KV `BLESSINGS`、R2 `MUSIC_UPLOADS` → `christmas-tree-music`、secret `ADMIN_KEY` + `BLESSING_KEY`；preview 同样完好；`latest_deployment` 已指向 `fde96114`。
- 上线验证（全部通过）：`/api/blessings?tree=nathan` 200，`unlocked:false`，歌单为新 5 首（christmas-star true、aegean false、prank true、white-christmas false、jingle-bells true，last-christmas 不在歌单中），Laris 独立复核一致；`/api/reveal` 403 `LOCKED`；`/api/admin` 无口令 401；`/api/auth` 200 `authenticated:false`；`/functions/api/blessings.js` 返回首页 HTML；`/nathan` 200。
- 未动项：未删除任何旧部署；未清理测试数据（Nathan 树上 2 条测试祝福仍在，`totalVisible: 2`）；未注册 nathan 账号。
- 遗留：旧 `musicId: last-christmas` 的树元数据回退分支仍未在线上验证；音乐实际播放仍待 Nathan 手机实测。
