# Cloudflare 上传准备清单（Laris 执行，Nathan 只点最后一次审批）

> 目标状态：代码一验收完，本地先打包成可直接上传的成品；真正点“部署”那一步需要 Nathan 审批，他 2026-12-10 点一次即可，其余全由 Laris 提前做完。

## 成品包结构（实际目录：`~/workspace/goals/goal-8/site/`，上传时以 site/ 为根）

```
site/
├─ index.html                  # 【待取回】全站单页，以 Gemini 对话中的 Neon 修正版为准
├─ functions/
│  └─ api/
│     ├─ .gitkeep                # 目录骨架已建，代码文件待取回后落入
│     ├─ blessings.js            # 【待取回，Neon 修正版】列表（不含正文）+ 提交
│     ├─ reveal.js               # 【待取回，原版】解锁后才返回全文，服务端北京时间校时
│     └─ admin.js                # 【待取回，Neon 修正版】口令校验、隐藏/恢复、单条核查
├─ music/
│  ├─ prank.m4a                  # 【已就位】《恶作剧》AAC 256kbps，7,386,726 字节（约 7.4MB），主用
│  └─ prank.opus                 # 【已就位】《恶作剧》Opus 160kbps，4,896,016 字节（约 4.9MB），备选
├─ wrangler.toml                 # 【待取回，原版】Pages 配置 + KV 绑定 BLESSINGS
└─ README.md                     # 【待取回，原版】部署与验收说明（Gemini 产出，Laris 复核）
```

> 注意衔接：Gemini 代码里音频引用写的是 `music/prank.mp3`，实际文件是 prank.m4a / prank.opus。取回代码后二选一对齐：改 index.html 的 audio 引用为 m4a（+opus 作第二 source），或另行转一份 prank.mp3。未对齐前音乐验收不算过。

## 上传步骤（Laris 操作顺序）

1. 本地验收：直接打开 index.html 走演示模式，逐项过验收清单（见提示词文件）；再用 wrangler pages dev 或同等本地方式验真实接口（如环境不具备，在清单里如实标注未验项）。
2. Cloudflare 后台创建 Pages 项目 `nathan-christmas-tree`，上传成品包（Direct Upload）。
3. 创建 KV 命名空间 `BLESSINGS`，在 Pages 项目里绑定变量名 `BLESSINGS`。
4. 设置环境变量 `ADMIN_KEY`（值由 Nathan 定，或 Laris 生成后当面交给他，不写进任何聊天和文件）。
5. 绑定自定义域 `tree.nathan.qzz.io`（以 Nathan 最终确认为准）。
6. 部署后实测：提交一条测试祝福 → 换浏览器看挂件 → 解锁前调 reveal 接口应 403 → 管理口令删掉测试条。

## 需要 Nathan 点的审批

- 只剩第 2–5 步在 Cloudflare 后台提交时的那次审批，集中在一次操作里完成，不拆成多次打扰。
- 子域名和 ADMIN_KEY 的值需要 Nathan 一句话确认，与审批同一时间办完。
