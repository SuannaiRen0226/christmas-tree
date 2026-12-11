# FRONTEND_AUDIT.md — 圣诞树祝福网站 Batch 2 前端逻辑审计

- 审计对象：生产前端 `site/index.html`（单页应用，2247 行，MU-001 版本，线上 https://tree.nathan.qzz.io 正在跑的版本）与 `files/` 下的契约文档（`API_CONTRACT.md`、`DATA_MODEL.md`、`PERMISSION_MATRIX.md`、`CURRENT_UI_AUDIT.md`、`BASELINE.md` §6–§7）。
- 审计方法：静态代码审查，逐行核对 `index.html` 全部脚本与后端接口的实际口径（转义、长度计数、返回字段均已对 `functions/api/*.js` 逐项证实）。未做真实浏览器实测；与 Batch 1 相同，下方每项的「验收方法」均为未验证的建议验证法。
- 审计范围（按 v3.0 计划 Batch 2 与 BASELINE.md §6–§7）：API 调用统一性、前端状态机、请求管理（并发/重试/竞态）、安全渲染、定时器生命周期、表单与提交链路、无障碍与弱网降级。
- 结论：前端逻辑**无 P0 级问题**（P0 的安全漏洞与数据损坏均在服务端，见 `BACKEND_AUDIT.md` BUG-001~004）；但存在 9 项 P1、8 项 P2、4 项 P3，共 21 项。其中最严重的是三类：① 25 处 fetch 全部手写、无统一 Client、无超时、无重试，13 处缺 try/catch；② 导航与倒计时生命周期失控（popstate 重建计时器、loadTree 竞态）；③ 16 处 innerHTML 把安全完全托付给后端转义。另有与 Batch 1 交叉的 4 项（BUG-005/011/012/019 的前端一半），本文从前端侧补齐，修复时应与后端项合并处理。

## P0 级问题（安全漏洞、数据损坏、权限绕过、核心业务错误）

本次审计未发现前端独有的 P0 级问题。以下两类高危点已核查，均不构成前端 P0：① 内联 innerHTML 渲染的字段经核查全部由后端转义后返回（见 FE-009，属防御纵深缺失而非已可利用的漏洞）；② 会话 Token 存 localStorage 的风险属 BUG-005（P1），前端侧无新增利用路径。

## P1 级问题（重要可靠性缺口、核心体验错误、防御纵深缺失）

### FE-001｜P1｜loadTree 把一切非 ok 响应都渲染为「树不存在」
- 问题描述：`loadTree()` 中 `res.status === 404` 与随后的 `!data.ok` 都走向 `showView('view-not-found')`。后端 400（非法 slug）、429（限流）、500（服务端异常）都会让合法存在的树显示为「这棵圣诞树还没有种下」。与 BUG-011 是同一缺陷的前端一半。
- 位置：`site/index.html:1450-1457`。
- 出现条件：服务端临时 500、429 限流、边缘节点返回 400，或 KV 抖动导致 `!data.ok`。
- 影响：用户误以为树被删除；且无任何重试入口，只能手动刷新。
- 原因：已确认（代码即如此）。
- 解决方案方向：按 HTTP 状态与 `data.code || data.error` 分流：404 → not-found 视图；401 → 提示登录；429/5xx/400 → 故障视图（说明原因 + 重试按钮，见 FE-002 的统一 Client）。
- 验收方法：未验证。Mock GET /api/blessings 分别返回 404 / 500 / 429，断言 404 显示 not-found，500/429 显示可重试故障提示而非 not-found。

### FE-002｜P1｜无统一 API Client：25 处 fetch 全部手写，口径四处分裂
- 问题描述：全文件 25 处 `fetch(` 各自拼 URL、拼 Header、判状态、拼错误文案，无任何封装。同一类操作存在多种写法：状态判断有 `!res.ok || !data.ok`、`if (d.ok)`、先判 404 再判 `!data.ok` 三种；错误展示有 `data.message || '...'`、写死文案、`showToast`、写 `.form-error`、静默无反应五种；鉴权头有 `authHeaders()`、手写 `Authorization: Bearer`、`X-Admin-Key`、无头四种；`tree` 参数有的只放 query、有的只放 body、有的两者都放。
- 位置：`site/index.html:1433-2211`（25 处 fetch，见 FE-003 清单）。
- 出现条件：任何接口行为变更（如新增错误码、改鉴权方式）都需改多处，极易漏改。
- 影响：错误语义混乱（FE-001 即其后果之一）；新增重试、超时、401 集中处理无处可挂；审计与回归成本高。
- 原因：已确认。
- 解决方案方向：Batch 5 引入统一 `apiClient(path, { method, body, auth, timeout })`：集中拼 Header、集中读 `data.code || data.error`、集中映射 401/403/404/409/413/429/5xx/超时/断网，返回统一 `{ ok, status, code, message, data }`；全部 25 处调用点收敛到它（API_CONTRACT.md 阶段 B 方案可直接用）。
- 验收方法：未验证。grep 全文件确认 `fetch(` 仅出现在 apiClient 内部一处；逐个调用点回归 242 项基线行为不变。

### FE-003｜P1｜15 处 fetch 调用点缺少 try/catch，断网即未捕获异常
- 问题描述：25 处 fetch 中 15 处没有任何 try/catch，`fetch` 本身抛错（断网、DNS 失败、超时中断）或 `res.json()` 对非 JSON 响应（如 Cloudflare 返回的 500 HTML 页）抛错时，直接形成未捕获的 Promise rejection，页面无任何反馈、按钮状态卡死。
- 位置（全部 15 处）：举报提交 `index.html:1699`、反馈提交 `:1731`、登录/注册弹窗 `:1801`、后台总取数 `loadAdminDashboard :1890`、核验正文 `:1976`、隐藏/恢复 `:1988`、删除祝福 `:1999`、删除自传歌曲 `:2024`、标记举报已处理 `:2054`、树主后台登录 `:2130`、发布/清空公告 `:2158/:2163`、保存全站默认 `:2167`、保存树设置 `:2191`、删除整棵树 `:2211`。有 try/catch 的仅 10 处（`loadCurrentUser`、`loadTree`、写祝福、拆封、登出、上传歌曲等）。
- 出现条件：弱网、断网、服务端返回非 JSON 错误页。
- 影响：后台操作（隐藏/删除/举报处理/公告/删树）失败时用户得不到任何提示，可能误以为已成功；`loadAdminDashboard` 失败时页面停留在登录面板且无报错。
- 原因：已确认。
- 解决方案方向：短期为 15 处逐一补 try/catch + 失败 Toast；长期由 FE-002 的统一 Client 集中捕获，调用点只处理业务结果。
- 验收方法：未验证。断网条件下逐一触发 15 处操作，断言每处都出现明确失败提示且无未捕获异常（控制台无 uncaught rejection）。

### FE-004｜P1｜全部请求无超时、无重试、无离线感知
- 问题描述：全文件 `AbortController` 0 处、`navigator.onLine` 0 处，无任何请求设超时或重试。`loadTree` 在连接挂起时无限等待，页面停留在静态空树（见 FE-010）；提交、拆封、后台操作失败后只能手动重做。
- 位置：`site/index.html` 全文件（`fetch(` 25 处均无 `signal` 选项）。
- 出现条件：弱网、移动网络切换、边缘节点挂起。
- 影响：首屏加载可能无限卡在空树；用户无法区分「慢」与「失败」；无重试入口。
- 原因：已确认。
- 解决方案方向：统一 Client 内默认超时（如 15 秒，`AbortController`）；GET 类请求超时后自动重试一次并显示重试按钮；写类请求不自动重试（防重复提交），只给明确失败提示与手动重试；监听 `online/offline` 事件提示网络状态。
- 验收方法：未验证。Mock 请求挂起 30 秒，断言 15 秒左右超时并出现可重试提示；断网后断言出现离线提示而非无限空树。

### FE-005｜P1｜popstate 每次都重跑 boot，倒计时 setInterval 无界泄漏
- 问题描述：`window.addEventListener('popstate', boot)`，而 `boot()` 末尾每次都执行 `setInterval(updateCountdownLine, 60000)`；全文件 `clearInterval` 0 处。每次前进/后退导航都会新增一个永不清除的 60 秒计时器，同时 `boot()` 每次都重跑 `loadCurrentUser()` 与 `loadTree()` 两次往返。
- 位置：`site/index.html:2221-2241`（`boot` 定义、`setInterval` 在 `:2238`、`popstate` 在 `:2241`）。
- 出现条件：用户在首页 / 自己的树 / 404 之间多次前进后退（浏览器自带前进后退即触发）。
- 影响：计时器数量随导航次数线性增长，`updateCountdownLine` 被重复执行；多次 `loadTree` 并发还会放大 FE-006 的竞态。
- 原因：已确认（BASELINE.md §7.6 已记录 popstate 计时器泄漏）。
- 解决方案方向：计时器只注册一次（模块级 `countdownTimerId`，重复调用先 `clearInterval`）；`popstate` 只做路由切换，不重建计时器；`boot()` 拆分为一次性的初始化与可重复的路由处理。
- 验收方法：未验证。连续触发 10 次 popstate，断言同一时刻仅 1 个倒计时计时器在跑（可通过 `updateCountdownLine` 调用计数或性能面板确认）。

### FE-006｜P1｜loadTree 无在途请求管理，快速切换导航可渲染错树
- 问题描述：`loadTree(slug)` 没有在途标志、请求序号或 `AbortController`。`myTreeBtn`、`homeNavBtn`、`nfHomeBtn`、注册成功、`backToTreeBtn` 与 `popstate` 都能并发触发 `loadTree`；先发出的请求若后返回，会用旧树的数据覆盖新树页面（`state.slug` 已被后一次调用改写，但渲染用的是先一次的响应体）。
- 位置：`site/index.html:1450`（`loadTree`）、调用点 `:1810/:1819/:1822-1825` 与 `boot :2221`。
- 出现条件：快速连续点击「我的树 / 首页」，或前进后退时前一次请求尚未返回。
- 影响：页面标题、祝福数、挂件、音乐可能属于另一棵树；用户可能在错误的树上挂祝福（提交用的是 `state.slug`，与显示的树不一致时更危险）。
- 原因：已确认。
- 解决方案方向：`loadTree` 内用递增请求序号守卫（仅最新序号的响应可写 state 与渲染），或用 `AbortController` 取消旧请求；导航类调用先取消在途请求。
- 验收方法：未验证。延迟 Mock 下快速切换 A 树→B 树，断言最终页面只显示 B 树数据；提交祝福时断言 `state.slug` 与页面标题一致。

### FE-007｜P1｜幂等重放丢认领凭证，且陈旧 justSentClaim 会误指到上一条祝福
- 问题描述：写祝福 POST 成功分支只在 `data.claimToken && data.item` 时保存认领凭证。弱网超时后用同一 `clientNonce` 重试命中服务端幂等时，后端返回 200 `{ ok, idempotent: true, item }` 不含 `claimToken`（BUG-012 后端一半），前端不保存凭证却照常进完成页，且完成页文案无条件写着「认领凭证已保存在当前浏览器」。更严重的是 `state.justSentClaim` 未被重置：`editJustSentBtn` 的显隐取决于旧的 `justSentClaim` 是否存在——用户点「修改这条」会打开**上一条**祝福的编辑框，而完成页显示的却是新祝福的序号。
- 位置：`site/index.html:1587-1614`（POST 分支、`saveClaim` 与 `justSentClaim` 赋值、`editJustSentBtn` 显隐）。
- 出现条件：弱网超时后重试提交；或同一浏览器先后给同一棵树挂过两条祝福。
- 影响：用户永久失去刚寄出祝福的修改/撤回能力（凭证只发一次）；误点「修改这条」会改错祝福。
- 原因：已确认。
- 解决方案方向：提交前重置 `state.justSentClaim = null`；幂等重放无 `claimToken` 时完成页明确提示「本次为重发成功，出于安全未重发认领凭证」并给出凭订单号找回/联系树主的入口；长期由后端在幂等响应中补 `claimToken`（BUG-012 建议的 D1 唯一约束方案）或前端在超时后先以 GET `claimId` 查回凭证。
- 验收方法：未验证。Mock POST 首次超时、第二次返回幂等 200，断言完成页出现凭证缺失提示且「修改这条」按钮不出现；连续挂两条祝福后断言「修改这条」指向第二条。

### FE-008｜P1｜倒计时按客户端时钟提前解锁，403 LOCKED 不回正状态
- 问题描述：`updateCountdownLine()` 依据客户端时钟（`currentRemainingMs()` = 服务端 `remainingMs` 减去本地流逝）判断解锁；客户端时钟快 1–2 秒时，`state.unlocked` 被置 `true` 并显示「拆封圣诞祝福」按钮。点击后服务端返回 403 LOCKED（带 `remainingMs`），前端只弹 Toast，不读 `remainingMs` 回正 `state.unlocked` 与倒计时，按钮保持可见。与 BUG-019 是同一缺陷的前端一半。
- 位置：`site/index.html:1104`（`currentRemainingMs`）、`:1120-1131`（`updateCountdownLine`）、`:1663`（拆封按钮处理）。
- 出现条件：用户设备时钟略快于标准时间，在 19:59:58 前后点击拆封。
- 影响：平安夜 20:00 这一最关键时刻用户看到按钮却拆不开，且按钮不消失、倒计时不恢复。
- 原因：已确认。
- 解决方案方向：收到 403 LOCKED 时读取 `data.remainingMs` 重置 `state.unlocked = false`、重设 `state.remainingMs` 与 `state.fetchedPerf`、隐藏拆封按钮并恢复倒计时文案；倒计时每次 tick 超过阈值后重新向服务端取一次 `serverNow` 校准。
- 验收方法：未验证。Mock GET /api/reveal 返回 403 LOCKED 带 `remainingMs: 30000`，断言前端自动回退为倒计时显示且拆封按钮隐藏。

### FE-009｜P1｜16 处 innerHTML + decodeHtmlEntities，安全完全托付给后端转义
- 问题描述：全文件 16 处 `.innerHTML =`（`decodeHtmlEntities` 1 处、弹窗 2 处、树顶星 3 处、树灯 1 处、挂件 1 处、音乐选择器 1 处、后台统计与列表 7 处），渲染层没有任何防御纵深：所有插值字段的安全性完全依赖后端返回转义串。经逐项核查，当前后端确实对祝福昵称/正文、反馈、举报、树名等字段做了转义（`functions/api/_crypto.js:46` `escapeHtml`；`blessings.js:45`、`reveal.js:77/79`、`admin.js:81/167/205/215/307/309`），且前端未使用的 `rawTitle` 从未进入渲染，因此**当前未发现可利用的 XSS**。但契约本身是混用的（API_CONTRACT.md §2：`POST /api/music` 返回未转义 `title`，其余接口返回转义串），任何一个后端字段漏转义即直接成为存储型 XSS。另 `decodeHtmlEntities()`（`index.html:1066-1071`）用 `textarea.innerHTML = s` 做实体解码，本身就是一个沉睡的执行槽：当前调用方传入的都是已转义串所以安全，但任何未来调用方传入原文即触发执行。
- 位置：`site/index.html:1068, 1149-1150, 1282, 1284, 1286, 1291, 1313, 1867, 1911, 1919, 1923, 1949, 1957, 2035, 2039`。
- 出现条件：后端任一字段转义口径变化（如新增字段、换新接口），或 `decodeHtmlEntities` 被新调用方误用。
- 影响：存储型 XSS 一旦成立，可窃取 `localStorage` 中的 7 天会话 Token（BUG-005）与认领凭证。
- 原因：已确认（与 BUG-005、BUG-014 同源的前端一半）。
- 解决方案方向：Batch 5 全面改用 `textContent` / `createElement` / `setAttribute` 安全渲染，16 处 innerHTML 逐处消除；删除 `decodeHtmlEntities` 或改为 `DOMParser` 纯文本解码；渲染层默认不信任任何服务端字符串；与后端同步落地 API_CONTRACT.md 阶段 A/C 的「统一返回原文 + 前端 textContent」长期方向。
- 验收方法：未验证。提交昵称 `A&B<1>` 与含 `<img src=x onerror=alert(1)>` 的祝福/反馈/树名，断言所有展示点（树挂件、详情弹窗、列表、拆封、后台）均原样显示且不执行；grep 确认 `.innerHTML =` 仅剩白名单内的静态模板。

## P2 级问题（一致性隐患、边界体验与反滥用缺陷）

### FE-010｜P2｜无加载态、启动两次往返串行、首屏闪现默认空树
- 问题描述：`boot()` 先 `await loadCurrentUser()` 再 `await loadTree()`，两次往返串行后才首次渲染；期间 `#view-home` 默认可见，DOM 里静态写着「已挂上 0 份祝福」与整棵空树；`loadTree` 失败时仅弹 Toast，页面停留在空树，无加载骨架、无重试入口。
- 位置：`site/index.html:2221-2240`（`boot`）、`:1450`（`loadTree` catch 分支）、`#view-home` 静态 DOM。
- 出现条件：每次首屏加载；弱网时尤为明显；访问不存在的 `/t/xxx` 时先见空树后跳 404。
- 影响：首屏闪烁与误导（CURRENT_UI_AUDIT.md §8 已记录）。
- 原因：已确认。
- 解决方案方向：`loadCurrentUser` 与 `loadTree` 并行发起；首屏先显示骨架/加载态而非静态空树；加载失败显示带重试按钮的故障视图（与 FE-001 合并）。
- 验收方法：未验证。节流网络下断言首屏不出现「已挂上 0 份祝福」的静态空树，失败时出现重试按钮。

### FE-011｜P2｜后台每次变更都全量重取重绘，丢失焦点与滚动位置
- 问题描述：隐藏/删除祝福、处理举报、上传/删除歌曲、保存设置等每次变更后都调用 `loadAdminDashboard()` 全量重取并用 innerHTML 重建全部列表，焦点与滚动位置丢失；且无在途锁，快速连续操作会并发多个全量取数，后返回者覆盖先返回者。
- 位置：`site/index.html:1883`（`loadAdminDashboard`）、调用点 `:1992/:2003/:2058/:2029/:2109/:2196` 等。
- 出现条件：树主在后台连续处理多条祝福或举报。
- 影响：操作后页面跳动、焦点丢失；并发时可能显示旧状态。
- 原因：已确认。
- 解决方案方向：变更后只更新受影响行（局部更新 + 乐观 UI，失败回滚）；`loadAdminDashboard` 加在途锁，忽略过期响应。
- 验收方法：未验证。连续隐藏两条祝福，断言滚动位置与焦点不变，且列表最终状态与服务端一致。

### FE-012｜P2｜键盘完全不可达：挂件无焦点、弹窗无陷阱、无 Escape、无焦点指示
- 问题描述：挂件是 SVG `<g class="ornament-group">`，只有 `click` 处理，无 `tabindex`、`role`、`keydown`，键盘用户打不开任何祝福详情；弹窗有 `role="dialog" aria-modal="true"` 但无 Focus Trap、无 Escape 关闭、无焦点归还；全文件 `keydown`/`Escape`/`tabindex`/`focus()` 均为 0 处；输入框 `outline: none` 且无 `:focus-visible` 样式。
- 位置：`site/index.html:1313`（挂件渲染）、`:1149-1150`（`openModal`/`closeModal`）、`:1420`（视图切换）、全文件键盘处理缺失。
- 出现条件：任何键盘用户；读屏用户。
- 影响：核心交互（看祝福详情、拆封、写祝福弹窗）对键盘用户不可用。
- 原因：已确认（`files/未实现点清单.md` A8 同项）。
- 解决方案方向：挂件 `<g>` 加 `tabindex="0" role="button" aria-label` 与 `keydown`（Enter/Space 触发）；弹窗实现 Focus Trap、Escape 关闭、关闭后焦点归还触发元素；补 `:focus-visible` 样式；输入框保留可见焦点指示。
- 验收方法：未验证。全键盘走通「打开祝福详情 → 关闭 → 写祝福 → 提交」；Tab 不逃出弹窗；Escape 关闭后焦点回到触发按钮。

### FE-013｜P2｜音乐无音量控制，错误态只在点击播放后才出现
- 问题描述：播放器没有任何音量 UI；`configureAudioForMeta()` 里 `audioEl.load()` 失败是静默的，只有用户点击播放按钮后才经 `play()` 的 catch 或 `error` 事件进入 `error` 态；无 `stalled`/`suspend` 处理；自定义曲目走 `/api/music` 流式时失败同样只在点击后才暴露。
- 位置：`site/index.html:1201-1260`（音频状态机与错误监听）、`:1229`（`configureAudioForMeta`）、`<audio id="bgmAudio">`。
- 出现条件：音频文件缺失、R2 故障、弱网加载中断；任何想调音量的用户。
- 影响：用户不知道音乐不可用直到点击；无法调音量。
- 原因：已确认（`files/未实现点清单.md` A4 同项，音量需 Nathan 定夺）。
- 解决方案方向：加音量滑块（持久化到 `localStorage`）；`load()`/`stalled` 出错时立即置 `error` 态并 Toast；区分「音频未提供」与「加载失败」两种提示。
- 验收方法：未验证。Mock 音频 404，断言未点击播放即出现错误态；音量调节后刷新页面仍保持。

### FE-014｜P2｜认领凭证本地只留 40 条，超量静默淘汰
- 问题描述：`saveClaim()` 用 `list.slice(0, 40)` 截断本地认领凭证，多出的旧凭证无声丢弃，用户不会收到任何提示。
- 位置：`site/index.html:1084-1093`（`getClaims`/`saveClaim`）。
- 出现条件：同一浏览器给多棵树挂过祝福、累计超过 40 条。
- 影响：旧祝福永久失去修改/撤回能力，且用户事前毫不知情。
- 原因：已确认。
- 解决方案方向：达到上限时明确提示并引导用户导出/清理旧凭证；或按树分组保留、淘汰时只淘汰最旧的非本树凭证并提示。
- 验收方法：未验证。写入第 41 条凭证，断言出现上限提示且旧凭证处理符合提示内容。

### FE-015｜P2｜401 / 会话过期处理四处不一致
- 问题描述：Token 过期或失效时，`loadCurrentUser` 静默把 UI 置为未登录（不提示）；拆封按钮 401 会弹登录框；其余调用（后台取数、保存、删除）只显示「鉴权失败，请重新登录」或无反应；没有任何全局的「会话已过期，请重新登录」处理。
- 位置：`site/index.html:1431-1441`（`loadCurrentUser`）、`:1663`（拆封 401）、`:1883-1901`（后台鉴权失败）。
- 出现条件：7 天会话过期后用户仍在操作；多设备一端登出。
- 影响：用户困惑于操作无反应或反复跳登录。
- 原因：已确认。
- 解决方案方向：统一 Client 内集中处理 401：清 Token、弹一次登录框、原操作可重试；后台场景回登录面板时带明确原因。
- 验收方法：未验证。Mock 全部接口返回 401，断言各入口行为一致：一次登录提示，登录后可继续原操作。

### FE-016｜P2｜状态机是隐式的：25 字段平铺 state，无任何转移守卫
- 问题描述：`state` 是 25 个字段平铺的对象（`index.html:1031-1060`），视图切换只是 `showView()` 拨 6 个 `hidden` 类，无任何状态转移守卫。跨树切换时 `revealItems`/`revealIndex`、`editingClaim`、`justSentClaim`、`adminRole` 等残留不清理；`state.unlocked` 可由倒计时、`loadTree`、`openRevealBtn` 三处各自改写；`state.isLanding` 与路由的派生关系只在 `boot()` 里维护，`pushState` 调用点各自手动同步。
- 位置：`site/index.html:1031-1060`（`state` 定义）、`:1420`（`showView`）、`:2221`（`boot`）。
- 出现条件：跨树导航、前进后退、登录态变化时。
- 影响：状态残留是 FE-007 误指编辑的根因之一；后续功能（旋转树、拆封流程）叠加时状态冲突会更多。
- 原因：已确认。
- 解决方案方向：Batch 5 引入显式状态机（视图、鉴权、音频、拆封四组状态，转移集中收口）；切换树时重置树相关状态；`unlocked` 只由服务端响应派生（见 FE-008）。
- 验收方法：未验证。编写状态转移表并逐项回归：跨树切换后 `revealItems`、`editingClaim`、`justSentClaim` 均已清空；`unlocked` 不可由本地时钟单独置真。

### FE-017｜P2｜原生 confirm() ×4，阻塞且不可达
- 问题描述：撤回祝福、核验正文、删除祝福、删除自传歌曲四处用原生 `confirm()` 做二次确认。原生弹窗阻塞主线程、无样式、读屏支持差、移动端体验差。
- 位置：`site/index.html:1550, 1975, 1998, 2023`。
- 出现条件：四次高危操作前。
- 影响：体验与无障碍缺口；误触后无「不再提示」等缓和手段。
- 原因：已确认（BASELINE.md §7.6 已记录）。
- 解决方案方向：换自定义确认弹窗（与 `openModal` 同一套，带明确后果文案与焦点管理）；服务端 `confirmed`/`confirmSlug` 校验保留不变。
- 验收方法：未验证。四处操作均弹出自定义确认框；取消后无任何请求发出；键盘可操作。

## P3 级问题（边界细节与工程规范）

### FE-018｜P3｜雪花 resize 未防抖、无 visibilitychange 暂停、background-attachment: fixed
- 问题描述：`resize` 监听每次触发都重建雪花画布与粒子数组，无防抖；全文件 `visibilitychange` 0 处，后台标签页仍跑 `requestAnimationFrame` 循环（浏览器会节流，但切换回前台时无恢复逻辑）；`html, body` 用 `background-attachment: fixed`，iOS 上已知卡顿。
- 位置：`site/index.html:1155`（`initSnow`）与其后 `resize` 监听、`:62`（`background-attachment: fixed`）。
- 出现条件：频繁调整窗口大小、切后台标签页、iOS 浏览。
- 影响：性能与电量浪费；低端机卡顿。
- 原因：已确认（CURRENT_UI_AUDIT.md §6 同项）。
- 解决方案方向：resize 防抖 150ms；`visibilitychange` 时暂停/恢复雪花循环；`background-attachment: fixed` 改为 `background` 固定层或 `@supports` 降级。
- 验收方法：未验证。连续 resize 20 次断言雪花只重建一次；切后台 60 秒断言无 rAF 执行； iOS 真机滚动无卡顿。

### FE-019｜P3｜表单校验缺口与成功分支假设
- 问题描述：登录/注册弹窗与树主后台登录表单零客户端校验（用户名格式、密码长度均直接发服务端）；写祝福提交成功分支假设 `data.item` 一定存在，若服务端返回异常结构会抛 `TypeError`，被 catch 后误报为「网络不太顺畅，请重试」。
- 位置：`site/index.html:1794-1812`（`authModalForm` 提交）、`:2126`（树主登录）、`:1598-1614`（写祝福成功分支）。
- 出现条件：输入非法用户名/过短密码；服务端返回结构异常。
- 影响：非法输入要等一轮往返才报错；异常结构时误导用户以为是网络问题。
- 原因：已确认。
- 解决方案方向：客户端先做与服务端一致的格式校验（用户名 3–20 位、密码 6 位以上）；成功分支先校验 `data.item` 存在再渲染，缺失时报「服务端返回异常，请重试」。
- 验收方法：未验证。输入非法用户名断言未发请求即报错；Mock 成功响应缺 `item` 断言提示为服务端异常而非网络问题。

### FE-020｜P3｜tree 参数传递口径不一
- 问题描述：同一 `tree` 参数有的只放 query（如 GET /api/blessings）、有的只放 body（如 DELETE /api/blessings 的 JSON 体）、有的两者都放（如 POST /api/blessings 的 query + body）。后端两种都接受，当前能跑通，但调用点之间无统一约定。
- 位置：`site/index.html` 全部 `/api/blessings` 与 `/api/admin` 调用点。
- 出现条件：新增接口或改参数传递方式时。
- 影响：维护成本；个别调用点漏传时排查困难。
- 原因：已确认。
- 解决方案方向：统一 Client 内约定 `tree` 只放 query（读）或只放 body（写），全量收敛。
- 验收方法：未验证。grep 确认全部调用点口径一致；242 项基线回归通过。

### FE-021｜P3｜错误文案三套、倒计时仅分钟精度、解锁后计时器空转
- 问题描述：网络错误文案三套混用（「网络错误」「网络不太顺畅，请重试」「加载失败，请稍后重试」）；Toast 固定 2600ms，重要错误与普通提示同一时长；倒计时只精确到分钟（`formatRemainingShort`），最后一分钟内无秒级提示；解锁后 60 秒计时器继续空转（与 FE-005 的泄漏不同，这是单计时器解锁后不清）。
- 位置：`site/index.html:1076-1080`（`showToast`）、`:1109-1131`（倒计时格式化与更新）、`:2238`。
- 出现条件：日常使用；平安夜 20:00 前后。
- 影响：细节体验不一致；解锁瞬间用户看不到秒级倒数。
- 原因：已确认。
- 解决方案方向：统一错误文案表（网络/超时/服务端/鉴权四类）；错误类 Toast 延长至 4 秒并可手动关闭；最后一小时显示到秒；解锁后 `clearInterval` 停表。
- 验收方法：未验证。逐项核对文案一致；解锁后断言计时器已停。

## 已确认不存在的问题（逐项核查，避免重复立项）

- **排行榜 displayName 未转义的怀疑不成立**：`admin.js:81` 已转义，排行榜（`:97-99`）复用同一已转义值；前端 `superRankingsList` 安全。
- **`rawTitle` 从未进入渲染**：`toPublicCustomTrack` 同时返回转义 `title` 与原文 `rawTitle`，前端只用 `title`；`rawDisplayName` / `rawNickname` / `rawContent` 只进 `.value` 与 `.textContent`，安全。
- **前后端长度计数一致**：双方均为 UTF-16 `.length`（前端 `index.html` 表单校验；后端 `blessings.js:177/180/273/276`），无计数口径差。
- **雪花 rAF 取消正确**：`initSnow` 开头即 `cancelAnimationFrame`；Toast 计时器每次先 `clearTimeout`。
- **写祝福防双击有效**：提交期间按钮 `disabled`，`finally` 恢复；登出清 Token；删树需输入 slug 二次确认。
- **降级兜底存在**：弹窗/Toast 有 `@supports not (backdrop-filter)` 降级；`prefers-reduced-motion` 与 `saveData` 已检测并关闭动效与雪花。

## Batch 5 修复清单（按优先级排，Batch 5 的输入）

### 第一批：必须修（P1，Batch 5 核心）
1. **统一 API Client**（FE-002 的根，含 FE-003/FE-004/FE-015）：`apiClient` 封装全部 25 处 fetch；默认 15 秒超时（`AbortController`）；错误码归一（`data.code || data.error`）；401 集中处理（清 Token、弹登录、可重试）；GET 超时自动重试一次。
2. **loadTree 错误分流**（FE-001）：404 → not-found；401 → 登录提示；429/5xx/网络 → 可重试故障视图。
3. **导航生命周期**（FE-005/FE-006）：计时器只注册一次；`loadTree` 请求序号守卫或取消旧请求；`popstate` 只做路由。
4. **认领凭证**（FE-007）：提交前重置 `justSentClaim`；幂等重放无 `claimToken` 时明确提示；与后端 BUG-012 合并处理。
5. **倒计时服务端校正**（FE-008）：403 LOCKED 用 `remainingMs` 回正并隐藏拆封按钮；解锁后停表；与后端 BUG-019 合并处理。
6. **安全渲染**（FE-009）：16 处 innerHTML 收敛为 `textContent`/DOM API；删除或替换 `decodeHtmlEntities`；与后端 BUG-005/BUG-014 合并处理（长期方向：API 统一返回原文 + 前端 textContent）。

### 第二批：重要修（P2，Batch 5 同轮或紧随其后）
7. **加载态与启动并行**（FE-010）：骨架屏；`loadCurrentUser` 与 `loadTree` 并行。
8. **后台局部更新**（FE-011）：mutation 后只更新受影响行；`loadAdminDashboard` 加在途锁。
9. **无障碍**（FE-012）：挂件键盘可达；弹窗 Focus Trap + Escape + 焦点归还；`:focus-visible`。
10. **音乐**（FE-013）：音量控制（需 Nathan 定夺）；`load()`/`stalled` 即时错误反馈。
11. **凭证上限与会话**（FE-014/FE-015）：40 条上限提示；401 全局处理。
12. **显式状态机**（FE-016）：视图/鉴权/音频/拆封四组状态集中转移；切树重置树相关状态。
13. **自定义确认弹窗**（FE-017）：替换 4 处原生 `confirm()`。

### 第三批：细节修（P3，可随 Batch 5 收尾）
14. **性能细节**（FE-018）：resize 防抖；`visibilitychange` 暂停雪花；`background-attachment: fixed` 降级。
15. **表单与口径**（FE-019/FE-020）：客户端格式校验；成功分支防御；`tree` 参数口径统一。
16. **文案细节**（FE-021）：错误文案表；错误 Toast 4 秒；最后一小时秒级倒计时。

### 与 Batch 1 交叉、需前后端合并处理
- FE-001 ↔ BUG-011（错误映射）；FE-007 ↔ BUG-012（幂等）；FE-008 ↔ BUG-019（倒计时回正）；FE-009 ↔ BUG-005/BUG-014（渲染与转义口径）。
