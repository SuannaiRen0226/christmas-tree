# 圣诞树祝福网站

每个人拥有一棵属于自己的圣诞树，朋友通过分享链接给这棵树挂上祝福。祝福正文密封保存，只展示昵称和装饰挂件；到了 **2026 年 12 月 24 日 20:00（北京时间）**，由树主登录后逐封拆开。

线上地址：https://tree.nathan.qzz.io

## 技术栈

- 前端：原生 HTML / CSS / JavaScript 单页应用（`site/index.html`），无构建步骤
- 后端：Cloudflare Pages Functions（`site/functions/api/`）
- 数据：Cloudflare KV（祝福、账号、会话、反馈、举报）
- 音频：Cloudflare R2（用户上传的自定义歌曲）
- 加密：祝福正文 AES-256-GCM 服务端加密；密码 PBKDF2-SHA256

## 仓库结构

```
site/                 部署内容
├── index.html        前端全部逻辑
├── wrangler.toml     Pages 配置（KV / R2 绑定）
└── functions/api/    8 个后端接口模块
docs/                 项目文档、验收报告、部署记录
```

## 注意

- 6 个音频文件（`site/music/`，约 32MB 二进制）不在本仓库中，通过部署流程单独上传；仓库只含代码与文档。
- 密钥（`ADMIN_KEY`、`BLESSING_KEY`）只在 Cloudflare Dashboard 配置，绝不在仓库中出现。
- 当前版本：v2.5 已上线；v3.0 全栈重构进行中（基线见 `docs/BASELINE.md`）。
