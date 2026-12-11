# BASELINE.md — 圣诞树祝福网站 v3.0 基线（Batch 0）

- 基线时间：2026-12-10 15:45（Asia/Shanghai）
- 基线版本：v2.5（第九轮验收 242/242 全过，2026-12-10 14:48 上线）
- 线上地址：https://tree.nathan.qzz.io
- 生产部署 ID：fb9b6aa9-9637-4045-a3b9-e72928fd527d（另见 `Cloudflare-API部署记录.md` §11）
- 本轮结论：基线已锁定，可进入 Batch 1。本轮未改任何业务代码。

## 1. Git 状态

- `~/workspace/goals/goal-8` 与 `~/workspace` 均**不是 Git 仓库**（`git status` 返回 `fatal: not a git repository`）。项目从未用 Git 管理。
- 替代备份机制：`hidden_files/site-vX-baseline/` 目录快照。本轮新增快照 `hidden_files/site-v3.0-baseline/`（当前 site/ 的完整复制，含 index.html、8 个 Functions 文件、wrangler.toml、README、6 个音频文件），作为 v3.0 工作开始前的基线备份。
- **2026-12-10 15:47 已上 GitHub**：私有仓库 https://github.com/SuannaiRen0226/christmas-tree ，首个提交 `1f2f3b28`（main 分支，33 个文件：site/ 代码 + docs/ 文档；音频二进制文件因推送通道限制未入库，见仓库 README）。同步记录在 `git-staging.muse-github-snapshot-sync.json`。直接调接口建库失败（403，GitHub 应用无建库权限），改由浏览器在网站上建空库后再推送。
- 历史快照：site-v1 / v1.1 / v2 / v2.1 / v2.2 / v2.3 / v2.4 / v2.5-baseline（v2.5-baseline 为返工前的 v2.5，与线上版不同）。

## 2. 线上版本核对

- 线上首页 md5：`14eaa4e0d542c0cbf086b63307b08587`，与本地 `site/index.html` 一致。线上即本地 v2.5，无漂移。
- 待清理的旧部署（上线时未删）：`0e47c89c`（v2.2）、`ce030cc0`、`00348136`、`6303bff0`。待 v3.0 稳定后删除。

## 3. 文件结构（site/，共约 32MB）

```
site/
├── index.html                        112,842 B（前端单页应用，全部业务逻辑）
├── wrangler.toml                     见 §4
├── README.md
├── functions/api/
│   ├── _crypto.js                    12,477 B（加密、会话、KV 工具、校验）
│   ├── auth.js                        7,223 B（注册/登录/登出）
│   ├── blessings.js                  12,408 B（祝福提交/列表/修改/撤回）
│   ├── reveal.js                      2,828 B（拆封）
│   ├── admin.js                      17,044 B（树主/站主管理）
│   ├── feedback.js                    1,963 B（意见反馈）
│   ├── report.js                      2,464 B（举报）
│   └── music.js                      10,125 B（自定义音乐上传/读取/删除）
└── music/
    ├── prank.{opus,m4a}              林依晨《恶作剧》（Nathan 提供）
    ├── white-christmas.{opus,m4a}    翻唱版 MonacoLorenzo，CC BY 3.0
    └── last-christmas.{opus,m4a}     翻唱版 MonacoLorenzo，CC BY 3.0
```

另有：项目文档与验收报告在 `files/`（详见 `圣诞树祝福网站-项目文档.md`、`验收结果-v2.5第九轮.md`、`v3.0设计系统方案.md`、`Cloudflare-API部署记录.md`、`音乐合法来源调研.md`）；测试脚本在 `hidden_files/`（见 §5）。

## 4. 环境配置（无密钥值）

`site/wrangler.toml`：

- `name = "christmas-tree"` —— 注意：与线上 Cloudflare Pages 项目名 `nathan-christmas-tree-2026` 不一致。部署一直走 API 直传（以项目名显式指定），该字段未实际用于部署；Batch 1 审计时核对是否需要统一。
- `compatibility_date = "2026-12-01"`，`pages_build_output_dir = "."`
- KV 绑定 `BLESSINGS`，ID `a2aa89d5afc64a5fb43d5161eb1a890b`（命名空间 `nathan-christmas-tree-blessings`）
- R2 绑定 `MUSIC_UPLOADS`，桶 `christmas-tree-music`
- Secrets（Dashboard 配置，不在仓库）：`ADMIN_KEY`（站主密钥，生产必需）、`BLESSING_KEY`（AES-256-GCM 密钥）
- wrangler.toml 注释原文：“Optional in local dev; when unset, blessings fall back to plaintext with enc: 0”——即无 BLESSING_KEY 时退回明文存储（enc:0）。这是 Batch 1 必须审计的重点（生产环境是否可能静默降级）。

其他已知配置：Cloudflare 账号 ID `d1b90e4fd3797de0ec2f204eee7cafd9`；自定义域 `tree.nathan.qzz.io`；部署走自定义连接器 `custom.cloudflare-api-token`（`~/workspace/custom-connectors/custom.cloudflare-api-token/`，含 `bin/cf.py`）；解锁时间 `2026-12-24T20:00:00+08:00`；保留期至 2027-01-31（隐私页文案，**未发现实际清理机制**，Batch 1 核查）。

## 5. 现有测试与基线结果

测试脚本（`hidden_files/`，Node 直接运行，FakeKV 模拟）：

| 套件 | 文件 | 规模 |
|---|---|---|
| v2 动态 | test-api-v2-v25.mjs | 56 |
| v1 回归 | test-api-v1-on-v2-v25.mjs | 31 |
| 歌单专项 | test-playlist-v21-v25.mjs | 16 |
| F-1–F-6 | test-f22-fixes-v25.mjs | 18 |
| v2.3 专项 | test-v23-v25.mjs | 32 |
| R-1 专项 | test-r1-v24-v25.mjs | 7 |
| v2.5 专项 | test-v25.mjs | 82 |

本轮实测（Node v24.22.1，2026-12-10 15:45）：**242/242 全过**，与第九轮验收一致。基线有效。

测试覆盖缺口（Batch 8 补齐，不在本轮断言）：无真实浏览器视觉测试（此前仅云端浏览器抽查）；无并发/竞态专项测试；无 XSS 注入专项套件；无性能基准数据；无生产密钥缺失场景测试。

## 6. API 契约现状

- 无统一接口文档。现有接口（以代码为准，Batch 1 出正式 `API_CONTRACT.md`）：`/api/auth`、`/api/blessings`、`/api/reveal`、`/api/admin`、`/api/feedback`、`/api/report`、`/api/music`。
- 前端直接多处调用 fetch，无统一 API Client；错误语义不统一（部分 404 与业务错误混淆）。Batch 2 审计。

## 7. 已知待审计事项（仅记录，不下结论）

以下为新计划与 v3.0 方案中已指出、留待 Batch 1/2 逐项用代码证实的事项：

1. BLESSING_KEY 缺失时 enc:0 明文回退的生产隔离问题。
2. 隐私文案（“我也查看不了”）与树主后台二次确认核验正文入口之间的表述一致性。
3. Session Token 存 localStorage 的风险；站主 ADMIN_KEY 前端存储与短期管理会话的可能性。
4. KV 并发：同名注册冲突、祝福 orderNo 重复、并发写入覆盖、clientNonce 幂等是否服务端真正生效、删除/更新竞态。
5. 无清理机制：保留期 2027-01-31 无 Cron Trigger 或等效任务。
6. 超 24 封祝福前端截断（`index.html:1313 slice(0, 24)`）；动态 innerHTML 16 处；popstate 定时器泄漏（2242/2239 行）；雪花后台空转；`background-attachment: fixed`（62 行）；原生 confirm() 4 处；#view-home 首屏闪烁。
7. v2.6 已并入 v3.0，不再单独交付；v3.0 第一阶段设计系统方案已确认（见 `v3.0设计系统方案.md`），作为 Batch 3 三概念之一的输入，**不直接作为实施指令**。

## 8. 本轮变更记录

- 新增 `hidden_files/site-v3.0-baseline/` 快照。
- 新增本文件 `files/BASELINE.md`。
- 阶段 1 实施指令实际从未发出（浏览器任务核实：上一轮只做到核对模型一步，消息未填入、未发送），Gemini 未收到任何实施任务；对话停在 v3.0 方案文档处，等待 Batch 1 指令。
- 未改任何业务代码；未动线上部署；未动 KV/R2 数据。
