# v1 改进报告与 Neon 复审结论

> 来源：Gemini Task 对话（https://gemini.google.com/app/38c17781ab4bc1b3），2026-12-10 00:03–00:29 产出。
> 本文件为浏览器回执的整理存档，供后续迭代轮次逐项销项使用。

## 0. 代码状态（先说清）

- v1 全部代码（6 个文件）已在 Gemini 对话中完整产出，但**尚未取回本地**：浏览器两次点“下载代码”均被判定不可读而丢弃，Gemini 也无法直接写文件到电脑。因此 index.html、functions 三件、wrangler.toml、README 目前只存在于 Gemini 对话里，取回是下一步的第一件事。
- 取回时以 **Neon 修正版**为准的 3 个文件：`index.html`、`functions/api/blessings.js`、`functions/api/admin.js`；其余 3 个（reveal.js、wrangler.toml、README.md）用原版。
- 已知衔接问题：Gemini 代码里音频指向 `music/prank.mp3`，而成品包实际音频是 `prank.m4a`（主）+ `prank.opus`（备），取回代码后必须改音频引用或补同名文件，列入验收清单必查项。

## 1. 模型档位事实：Hydrogen 误选，已纠正为 Neon 复审

- 00:04 打开模型菜单时误判为已选 Neon；00:19–00:20 按 Nathan 硬规则复核，菜单实际勾选的是“日常帮助 4 Hydrogen”，页顶显示“当前模式为 Gemini Hydrogen”。
- 因此 **v1 代码与《v1 改进报告》是在 Hydrogen 被选中期间产出的**，事后无法从页面反查，只能按 Hydrogen 产出处理。
- 纠正动作：立即切换到“更深入的分析 4 Neon”（页顶随即显示 Gemini Neon），并在 Neon 下对全部 6 个文件和两份报告做了代码级复审，给出 3 个文件的完整修正版（见第 3 节）。后续所有轮次只用 Neon，此事不再重演。
- 最初的七部分设计文档（23:06–23:20）是 Neon 产出，不在本次纠正范围内。
- Gemini 自身说明：它无法从模型内部读取界面模型标签，“当前为 Neon”的结论依据是浏览器侧对界面选择器实际状态的核对。

## 2. 《v1 改进报告》8 项（Gemini 按 Nathan 审美自评，Neon 复审已核实全部属实）

审美标准：简洁、现代、干净；喜蓝色与黄昏色调；忌大面积鲜红与模板化/AI 感界面。

| # | 优先级 | 问题 | 位置 | 改法 |
|---|---|---|---|---|
| 1 | P0 | 挂件用 foreignObject，iOS Safari/微信内置浏览器缩放发虚、动画闪烁裁切 | 首页 #ornaments-layer、renderOrnamentsOnTree | 改纯原生 SVG `<g>` 节点工厂，去掉 foreignObject |
| 2 | P0 | 三张暖白卡片阴影过厚（32–40px 扩散），像悬浮弹窗/SaaS 模态框 | .paper-card / .voucher-card / .letter-card | 阴影收敛到 0 4px 16px rgba(10,18,34,0.16)，加卡内 8px 处 1px 淡金压线 |
| 3 | P1 | 24 个昵称铭牌深色矩形底框密集，像价格标签，遮挡树冠 | renderOrnamentsOnTree 铭牌 `<rect>` | 去掉矩形底，纯文字 + 轻 drop-shadow，字号 10.5px |
| 4 | P1 | 管理页 KPI 三栏网格 + 卡片列表，后台模板感重 | .stats-grid、.admin-item | 改单行文字摘要；列表去边框底色，只留 1px 分隔线，操作改文字链 |
| 5 | P1 | 写祝福页控件层级多，375×667 首屏点不到提交；挂件 4 格卡片有网格感 | .orn-picker（84px）、.write-wrap | 改 52px 无框图标条（选中项 2px 暖黄短横线），提示合并进 .paper-foot，一屏直达提交 |
| 6 | P1 | 信纸伪横线与不同机型字体基线偏差，写到 5–6 行字压线 | .textarea-lined repeating-linear-gradient | 移除伪横线，纯暖白纸面，内边距 22px、行高 28px 靠留白 |
| 7 | P2 | 阅读页底部三按钮在 360px 窄屏局促，主次不清 | .open-controls | “存下这封信”移入信纸卡内做图标文字链，底部恢复双按钮 |
| 8 | P2 | 成功页虚线分隔像优惠券/票据 | .voucher-meta dashed 边 | 改 0.5px 细实线，编号排版改极简衬线风 |

**优先级总览：** P0 两项先改（纯 SVG 挂件、收敛卡片阴影）；P1 四项次之（去铭牌底框、管理页去网格卡片、写祝福页瘦身、去信纸伪横线）；P2 两项最后（阅读页双按钮、成功页细实线）。这 8 项**尚未实施到代码**，Neon 修正版只修了功能/安全缺陷，不含这 8 项美学修改——下一轮（v1.1）按此表执行。

## 3. Neon 复审结论（逐文件）

### index.html — 7 处真实缺陷，已出完整修正版

1. **管理页 XSS 隐患**：提前核查时把已还原的昵称直接拼进 showModal 的 innerHTML，含 HTML 标签的昵称可破坏弹窗 DOM；改用 textContent 或前端二次转义。
2. **隐藏挂件后锚点碰撞**：分批用 slice + `slotIndex % 24` 取锚点，总数 >24 且前批有隐藏时，第 25 条会与第 1 条同落 ANCHORS[0] 重叠；改按 `Math.floor(slotIndex / 24)` 归组批次。
3. **音频缺失事件不冒泡**：src 写在 `<source>` 子标签上，其 error 事件不冒泡到 `<audio>`，404 时监听不到；src 改直接写在 `<audio>` 上。
4. **foreignObject 裁切动效**：挂件 foreignObject 28×28 且未声明 overflow visible，±7° 晃动与 1.18 倍高亮会被裁切（与改进项 1 同源）。
5. **Canvas 存图文字重叠**：单封存图 200 字满载时正文写到 y≈872 盖住 y=816 的落款；纪念图署名墙超约 35 人溢出盖住结语；需限行/分页处理。
6. **边界异常遗漏**：file:// 打开时 location.origin 为 "null"，复制链接会得到 null/path；管理页登录 fetch 缺 try/catch；loadAdminList 未处理非 200/401 状态；直接刷新 #/done 显示空白凭证卡，应自动回跳 #/。
7. **与设计不一致**：解锁瞬间 20 颗灯按 4 层 200ms 间隔逐层亮起，JS 写了 data-tier 但 CSS 未生效。

### functions/api/blessings.js — 1 处缺陷，已出修正版

- POST 解析 `request.json()` 后未校验 body 为对象，客户端发 JSON null/123/[] 时访问 body.nickname 抛 TypeError 返回 500；补 `body && typeof body === 'object'` 守卫。
- 其余核实无误：GET 严格剥离正文、校验/转义/脏词与重复字符拦截、幂等、KV 单 IP 每小时 ≤5 次限流完整。
- 架构提醒（非 v1 阻断）：单键 `blessings:list` 整存整取在极高并发下有 KV 覆写竞态，个人树可接受，v2 按预告迁 D1 或独立键。

### functions/api/admin.js — 1 处缺陷 + 1 处加固，已出修正版

- 同 blessings.js：POST 未校验 body 为对象，JSON null 会触发 500，补守卫。
- 安全加固：口令比对改常量时间比较，避免时序侧信道。
- 其余核实无误：口令从 env.ADMIN_KEY 读取未写死，解锁前 GET 不返回正文，单条核查强制 confirmed === true。

### 无需修改的 3 个文件

- **functions/api/reveal.js**：服务端 Date.now() 对北京时间 2026-12-24 20:00 判断解锁，未到 403 + no-store，到点过滤 hidden、按 orderNo 正序返回全文并附 s-maxage=30 短缓存，无缺陷。
- **wrangler.toml**：语法正确，pages_build_output_dir="." 与 KV 绑定名 BLESSINGS 及占位说明符合要求（注意 compatibility_date="2026-12-01" 需配套 Wrangler 版本）。
- **README.md**：本地预览、Cloudflare Pages 部署步骤、KV 与 ADMIN_KEY 清单、验收自查齐全（注：浏览器只看到首行，全文待随文件一并取回核对）。

## 4. 复审对改进报告的核实结论

- 改进报告 8 项指控**全部属实**，所引阴影数值、铭牌 rect 属性、管理页网格类名、挂件选择器高度、信纸横线、阅读页三列、成功页虚线均与代码一字不差。
- 1 处澄清：v2 预告中“禁止加载完整中文字体包”属预防性规范，v1 只用系统字体栈、未外链大字体；“backdrop-filter: blur() 降级”指控属实，v1 的 .toast、.modal-mask、.ceremony-overlay 确有使用。

## 5. 下一步（给执行轮次）

1. 从 Gemini 对话取回 9 个文件版本（6 原版 + 3 修正版），以修正版为准落入 `site/`。
2. 按《验收清单-v1.md》逐项验收，改进报告 8 项作为 v1.1 修改清单发回 Gemini（Neon、Task）逐条修并销项。
3. 音频引用 prank.mp3 与实际文件 prank.m4a/.opus 对齐后再进成品包。
