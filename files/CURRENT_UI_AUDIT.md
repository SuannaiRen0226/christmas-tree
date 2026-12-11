# CURRENT_UI_AUDIT.md（Winterlight 2.0 Phase 1）

来源：Gemini 新对话 https://gemini.google.com/app/4bf57414d9fe5a91（Neon），导出 Google 文档 14Tbc7hN7NoZ_-luTucLPaYtuU3QZhM46NUwWmIY9-W4，2026-12-10 17:43 取回。
注意：本文是审计回复的原文，未改写；表格在导出时已转为纯文本行。
另注意：导出的是 README 补发前的版本，正文开头写明“README.md 待下一条消息补发，本文暂不涉及其中内容”。README 补发后 Gemini 补充的 3–4 点（README 歌单仍为 MU-001 换歌前旧状态、.footer-credit 为死代码、项目定位零框架零构建步骤纯静态交付、挂件防位移不变式 transform-origin: 0px 0px）不在本文内，但 Laris 已逐项对代码核对属实，见下方核对记录。

## Laris 独立核对（2026-12-10 17:43–17:45，逐项对 site/index.html 与 site/README.md）

- .shell max-width: 460px（index.html:98）属实；宽度断点 0 处属实；@media (prefers-reduced-motion: reduce) 仅 1 处（:526），另有 1 处 JS matchMedia（:1143）。
- 天空星 13 颗（class="sky-star"）属实；树灯 36 颗（LIGHTS 数组）属实；挂件锚点 24 个（ANCHORS，与 v2.4 基线坐标一致）属实；slotIndex % 24 绑定（:1314）属实。
- innerHTML 共 16 处属实；slice(0, 24)（:1312）属实；.hero h1 22px/500（:184）、.countdown-line 12px（:186）属实。
- 图标 ♪/★/🔔 均在代码中属实；无任何 Webfont（无 @font-face、Google Fonts）属实。
- .footer-credit 仅有 CSS 规则（:477），无任何 class 引用，死代码属实。
- site/README.md 歌单仍为 MU-001 换歌前旧状态（列 white-christmas/last-christmas 可选、圣诞星不可选、翻唱署名仍在）属实。
- transform-origin: 0px 0px 存在属实。
- 结论：审计 9 节全部有代码依据，未发现虚构项；README 补充点也全部属实。文档可作为 Phase 2 设计依据。

---

CURRENT_UI_AUDIT.md
审计范围：基于已提供的 10 个源码文件（index.html、_crypto.js、auth.js、blessings.js、reveal.js、admin.js、feedback.js、report.js、music.js、wrangler.toml）。README.md 待下一条消息补发，本文暂不涉及其中内容。 说明：所有视口表现均为基于 CSS/DOM 代码的静态推断，未实测；本批次不修改任何代码。
1. 整体布局
最大宽度与居中方式：主容器 .shell 设置为 max-width: 460px; margin: 0 auto; min-height: 100vh; padding: 14px 16px 32px; display: flex; flex-direction: column;；仅隐藏管理台 /nathan 会追加 .shell.admin-shell，放宽至 max-width: 960px; padding: 20px 18px 48px;。
桌面端与移动端是否同一套布局：是。整份 index.html 的 <style> 中没有任何视口宽度断点（@media (min-width / max-width) 为 0 处），仅存在一处 @media (prefers-reduced-motion: reduce)。
各宽度下的实际表现（代码推断，未实测）：

视口宽度
推断表现（未实测）
代码依据
1920 / 1440 / 1366 / 1024px（桌面端）
页面内容被锁死在居中 460px 窄条内，左右留白占视口宽度的 55%–76%；背景只有纯 CSS 渐变与全屏雪花 Canvas，视觉上像把手机页直接贴在桌面正中，缺乏宽屏构图与环境纵深。
.shell (max-width: 460px), #snowCanvas (position: fixed; inset: 0), html, body (linear-gradient)
430 / 390 / 375 / 360px（主流移动端）
.shell 撑满宽度，扣除左右 16px padding 后内容区为 328–398px；#treeSvg 按 width: 100%; height: auto; 等比缩放，主按钮 .primary-btn（max-width: 280px）居中，首屏大概率可完整容纳树与主按钮。
.shell (padding: 14px 16px 32px), .tree-svg, .primary-btn
320px（小屏移动端）
内容区仅 288px；顶部 .topbar 右侧若同时显示「静」「登录 / 种树」「♪」且左侧有「首页」「我的树」，可能出现拥挤或换行；.ornament-picker 为 4 列等分网格（repeat(4, 1fr)），单格宽度不足 66px，文字与图标偏挤。
.topbar, .ornament-picker (grid-template-columns: repeat(4, 1fr))
本地验证思路：在浏览器 DevTools 切换上述 9 个预设宽度，重点检查 1440px 下的空旷感以及 320px 下 .topbar 和 .ornament-picker 是否溢出或折行。
2. 视觉层次
以下为公开主页（#view-home）核心元素的样式数值（均来自 index.html <style>）：
元素
选择器
字号
字重
颜色
间距
全站公告
.announcement-bar
12px
默认 (400)
--gold (#F2C572)
padding: 6px 14px
引导种树条
.landing-strip
12px
默认 (400)
--text-sub (rgba(245,241,232,0.68))
margin: 10px 0 6px; padding: 10px 12px
树主标题
.hero h1
22px
500
--text-main (#F5F1E8)
margin: 0; letter-spacing: 0.06em
祝福数量
.hero .subtitle
13px
默认 (400)
--text-sub
margin: 4px 0 0
拆封倒计时
.countdown-line
12px
默认 (400)
rgba(242,197,114,0.82)
margin: 6px 0 0
主按钮
.primary-btn
15px
600
#1B273F on #F2C572
padding: 12px 20px
次按钮
.secondary-btn
13px
默认 (400)
--text-main
padding: 9px 16px
幽灵按钮
.ghost-btn
12px
默认 (400)
--text-sub
padding: 5px 10px
隐私提示
.privacy-note
11.5px
默认 (400)
--text-muted (rgba(245,241,232,0.48))
margin: 8px auto 0
页脚
.site-footer / .footer-link
11.5px / 12px
默认 (400)
--text-muted / --text-sub
padding-top: 20px
层次不清的具体位置：
标题缺乏主视觉权重：.hero h1 仅 22px、字重 500，与次级卡片标题 .paper-card h2（18px / 600）和 404 标题（19px / 500）拉不开差距，且上下间距极紧（.hero 仅 margin: 10px 0 4px）。
中低层级字号高度扎堆：祝福数（13px）、倒计时（12px）、引导条（12px）、幽灵按钮（12px）、页脚链接（12px）、隐私说明（11.5px）全部挤在 11.5px–13px 区间，缺少信息分组与留白节奏。
倒计时被弱化为普通副文本：作为核心仪式感元素，.countdown-line 只是 12px 单行文字，视觉优先级低于 .landing-strip 卡片框。
3. 圣诞树 SVG
基本结构：#treeSvg 使用 viewBox="0 0 360 430"，DOM 从底到顶依次为：
#skyStarsLayer（点击热区 + 13 颗星 + 月亮 + 流星层）
#distantForest（2 层远景树影）
#snowGround（2 层雪坡 + 树底投影 + 暖光椭圆）
树干 <rect x="165" y="352" width="30" height="52" rx="4">
#treeBackDepth（3 层深绿背影树冠）
#treeTiers（4 层主树冠 + 1 条 4 段弧线高光）
#topOrnamentLayer（树顶星/北极星/新月）
#lightsLayer（36 颗树灯）
#ornamentsLayer（最多 24 枚挂件）。
为何看起来像规则几何多边形：
#treeTiers 的 4 层 <path> 严格以 x=180 为轴左右完全镜像，每侧仅用 3 段直线（L）拼出一个机械锯齿，底部为单段二次贝塞尔弧（Q），填充纯色 --tree-1 至 --tree-4 并加 1px 均匀描边 --tree-edge。
#treeBackDepth 更是 3 个纯对称三角形（M180 ... L... Q... Z），没有松针轮廓、枝条参差、积雪厚度或明暗体积过渡。
灯光与挂件的层级关系：#lightsLayer（36 个 r="2.7" 的 <circle class="tree-light">）在 #topOrnamentLayer 之上、#ornamentsLayer 之下。灯光坐标由 LIGHTS 数组硬编码，按 t: 0..3 分 4 层，与树冠边缘无绑定，也未形成环绕树身的灯串路径。
24 个挂件锚点分布与绑定关系：
坐标定义在 <script> 中的 ANCHORS 常量（共 24 组 {x, y}），同样围绕 x=180 对称分布，纵向覆盖 y=124 到 y=360。
后端 blessings.js 创建祝福时按 slotIndex = (orderNo - 1) % 24 分配槽位；前端 renderOrnaments() 通过 ANCHORS[item.slotIndex % 24] 定位 <g class="ornament-group" transform="translate(x,y)">，内部含 r="22" 透明点击热区、translate(0,-17) 挂绳支点 .ornament-swing 及 y="21" 昵称文本 .ornament-label。重构 SVG 时若改动 viewBox 或树冠轮廓，必须同步映射这 24 个锚点坐标。
4. 场景与空间
夜空：html, body 使用 linear-gradient(180deg, #16233F 0%, #203454 55%, #2E4A6B 100%) 叠加极微弱的顶部径向光晕 --twilight-tint（透明度 0.03–0.07，由 applyTwilightShift() 按本地小时切换）。
月亮：#skyMoonGroup 位于 (62, 56)，由 1 个弯月 <path> 和 1 个 r="30" 的 url(#skyMoonHalo) 圆形光晕组成。
星星：#skyStarsLayer 中手写 13 个 <circle class="sky-star">，半径 0.9–1.4，颜色为 #F4EFE6 或 #F2C572。
远景森林：#distantForest（opacity="0.52"）由 2 条锯齿 <path> 组成（#13223A、#192D4A），集中在左右两侧 x=0..102 与 x=258..360，高度仅 y=346..400。
雪地：#snowGround 由 2 条低透明度曲线 <path>（rgba(218,232,248,0.14) 与 rgba(235,244,252,0.2)）及树底 1 个阴影椭圆、1 个暖光椭圆组成。
空间感不足的具体原因：
缺少中景与环境叙事：天空、远山锯齿和前景树直接贴合，没有北欧木屋、窗内暖光、雪地小径、围栏等中景过渡元素。
缺少空气透视与景深：远景森林只是两条平涂深蓝锯齿，没有雾气渐变或由远及近的明度/饱和度衰减。
光源单一且无环境交互：树灯、月亮、树顶星各自发光，但树冠本身没有受光面/背光面，雪地也没有真实的树影与暖金反射层次。
5. 组件现状
组件
实现方式（选择器/ID）
Default
Hover
Active
Focus
Disabled
Loading
顶部导航
.topbar + .ghost-btn
有
有
无
无
无
无
主按钮
.primary-btn
有
有 (opacity: 0.94)
无
无
有 (opacity: 0.5)
仅 #submitWriteBtn 置灰，无文案/动画变化
次/危险按钮
.secondary-btn / .danger-btn
有
有
无
无
无
仅 #customMusicUploadBtn 改文案「上传中…」
音乐图标按钮
#musicBtn (.icon-btn)
有
有
无
无
无（用 .audio-error 提示）
无
弹窗
#modalMask / #modalBox
有
—
—
无焦点陷阱
—
无
表单控件
.paper-input/textarea, .dark-input/select/textarea, .seg-toggle, .ornament-picker
有
无
无
仅输入框改 border-color 且 outline: none
无
无
音乐列表项
.music-item（后台）
有
无
无
无
有 (.disabled)
无
倒计时
#countdownLine
静态纯文本，每 60s 刷新
—
—
—
—
初始显示「计算中…」
只有静态样式的组件：.landing-strip、.privacy-note、.announcement-bar、.countdown-line、.ornament-opt（仅 .selected 态，无 hover/active/focus）、.music-item（仅 .selected / .disabled，无 hover）。
无障碍与交互缺口：全站按钮均无 :active 按压反馈，且无 :focus-visible 键盘焦点指示；输入框写死 outline: none。
6. 动画现状

动画对象
实现方式与时长
自然感与性能问题
飘雪
#snowCanvas requestAnimationFrame 循环；normal 48 粒 / gentle 20 粒，3 层半径与速度，正弦横向微摆
页面不可见时不暂停：未监听 visibilitychange，后台标签页仍持续执行 rAF / 绘图准备；且 resize 监听未防抖。
树灯呼吸
.tree-light CSS lightBreath 3.2s ease-in-out infinite（播放音乐时 1.9s）；试亮树灯 .cascade-boost 叠加 filter: drop-shadow
仅做线性感较强的透明度呼吸，缺少暖光色温微闪与灯串联动感；试亮时批量触发 drop-shadow 重绘。
星空闪烁
.sky-star CSS starTwinkle 4.2s ease-in-out infinite
13 颗星共享同一周期（仅 delay 不同），节奏偏机械。
挂件摆动
.ornament-swing.swaying CSS pendulumSway 1.5s ease-in-out 1，绕 (0,0) 旋转
仅点击触发一次，平时完全静止，缺少微风轻拂的动态；且每个挂件都挂了 SVG filter="url(#ornamentGlow)" + 文本 filter="url(#nickShadow)"（满 24 枚即 48 个 SVG 滤镜实例），低端机渲染开销大。
月亮/流星
.moon-pulse 1.1s（含 drop-shadow）；.meteor-line 0.95s
仅点击天空/月亮触发，流星轨迹为单一斜直线。
弹窗与 Toast
.modal-mask / .toast 通过 .hidden (display: none !important) 瞬切
完全没有入场/退场过渡动画，切换生硬；且使用 backdrop-filter: blur(6px)，移动端低端机有一定合成开销。
减弱动态支持
@media (prefers-reduced-motion: reduce) + JS detectReducedMotion()（同时检测 navigator.connection.saveData）
已实现，会关闭 CSS 动画并隐藏 #snowCanvas。
7. 图标与字体
大量使用 Unicode / Emoji 代替图标：
音乐按钮：♪（#musicBtn）
试亮树灯：✦（#previewLightsBtn）
挂件选择器：★、🔔、✉、●（#ornamentPicker）
跨平台风险：🔔（Emoji）与 ✉ 在 iOS、Android、Windows 上渲染风格完全不统一，破坏冬夜质感。
字体栈实际情况：
html, body 定义为：font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;。
未加载任何 Webfont（无 <link> 字体、无 @font-face、无衬线标题字体），全站仅依赖操作系统默认无衬线字体回退，缺乏电影感与「冬夜寄存所」的文艺气质。
8. 已知视觉问题对照
首页闪现默认空树：
代码位置：index.html 中 <section id="view-home"> 默认没有 hidden 类，且 DOM 内已静态写死 … 的圣诞树、已挂上 0 份祝福 和整棵空树 #treeSvg；而 boot() 需先 await loadCurrentUser()，再 await loadTree(slug) 发起 /api/blessings 请求，最后才根据结果调用 showView('view-home') 或 showView('view-not-found')。
视觉影响：在网络请求完成前（尤其是访问不存在的 /t/xxx 路径时），用户会先看到一棵空树，随后才跳变成「这棵圣诞树还没有种下」卡片。
>24 份祝福时列表被 slice(0, 24) 截断：
代码位置：index.html renderOrnaments() 中 const visible = state.items.slice(0, 24);。
数据对照：后端 blessings.js 会返回全部未隐藏祝福（items: visible）及真实总数 totalVisible，槽位按 slotIndex = (orderNo - 1) % 24 循环分配。前端强行截断后，第 25 份及以后的祝福在树上完全不可见，也没有翻页/切换入口，与标题显示的 已挂上 N 份祝福 产生矛盾。
所有非网络错误都显示为「树不存在」：
代码位置：index.html loadTree(slug) 中：if (res.status === 404) { showView('view-not-found'); return; } 紧接着 if (!data.ok) { showView('view-not-found'); return; }。
视觉影响：无论后端返回 400 INVALID_TREE 还是 500 服务端异常，只要 !data.ok，一律展示 #view-not-found（「这棵圣诞树还没有种下」），误导用户以为树被删除；而 fetch 抛出网络异常时仅弹 Toast，页面停留在默认空树。
innerHTML 多处拼接（共 16 处）对视觉层的影响：
代码位置：index.html <script> 中共有 16 处 .innerHTML =（分布于 decodeHtmlEntities 1 处、openModal/closeModal 2 处、renderTopStar 3 个分支、renderLights 1 处、renderOrnaments 1 处、renderMusicPicker 1 处、loadAdminDashboard 7 处列表与统计条）。
视觉影响：每次刷新都整块销毁重建 DOM/SVG 子树，导致动画时间轴重置（树灯、挂件闪烁跳变）、滚动位置与焦点丢失；且模板字符串内夹杂大量内联 style="..."（如弹窗按钮宽高、字体大小），造成视觉规范碎片化，难以通过统一 CSS Token 控制主题与动效。
9. 与新设计目标的差距

维度
当前实现
与 Winterlight 2.0 目标的差距
一句话改进方向
电影感冬夜场景
460px 窄列 + 3 色线性渐变背景 + 13 颗静态位置圆点星 + 简笔画弯月
桌面端大片留白无构图，缺少宽画幅暗角、星云氛围与电影级层次
建立全屏响应式舞台，用多层深蓝夜空、柔和月光晕染与暗角构图替代窄列居中布局。
纵深雪地森林
2 条平涂锯齿远景树影 + 2 条半透明波浪雪线，无中景
扁平贴片感强，缺少北欧冬季村庄、木屋暖窗与远近空气透视
引入远景山林、中景北欧雪村剪影与点状暖窗光、前景起伏雪坡的三层景深结构。
暖金光源分布
36 个纯色圆点灯 + 树顶单点光晕 + 雪地单椭圆暖光，树身无受光变化
光源孤立、缺乏环境漫反射，树冠与雪地没有被暖光“照亮”的真实感
以树顶星与环绕灯串为核心光源，为树冠边缘、挂件表面和树下雪地叠加分层暖金环境反射。
精致挂件材质
4 种极简几何 SVG（单色填色 + 细描边）配高开销高斯模糊滤镜
塑料/扁平图标感明显，缺乏金属、玻璃、信封纸张的质感与高光细节
为四种挂件重绘带微高光、渐变与金属/玻璃质感的插画矢量，并减少高开销滤镜依赖。
完整动画系统
基础飘雪（后台不暂停）、单一呼吸灯、点击单次摆动、弹窗无过渡
交互反馈生硬，缺少自然风雪节奏、微风轻摆与低耗电生命周期管理
补齐弹窗/视图过渡、挂件微风缓摆与灯光律动，并接入 visibilitychange 暂停机制与完整交互态。
按我的判断，当前页面最致命的三个视觉问题是：全端锁死 460px 无响应式断点导致桌面端像贴在屏幕中央的简陋手机页、圣诞树由严格左右对称的纯色几何多边形拼成且缺乏纵深场景支撑、以及字号层级扎堆在 11.5–13px 区间且无品牌字体导致全站毫无视觉记忆点。
