# 吉祥物与动画设计说明（交给设计 / 生成工具使用）

> 用途：把这份文档（或其中某一节）交给 ChatGPT / 图像生成工具 / 设计师，产出吉祥物、**单词插图**、贴纸、特别词角色和动画素材。
> Unit 1 已接入首批正式插图与芽芽动效。维护路径和 Rive 交接说明见下方。
>
> **产品负责人的反馈（第一轮）**：**不要用 emoji**，所有图片都要是统一风格的可爱插画。
>
> **产品负责人的反馈（第二轮，2026-11-29）——吉祥物要重新设计**：现在这版粗黑描边的芽芽“不可爱、有点吓人、不自然、难看”。
> 新方向见第 2 节：**柔和的色块团子 + 简单的眼睛**，或者**毛茸茸的小东西**；**不要粗描边**。
> 单词插图、贴纸、界面卡片的粗描边风格**保持不变**（产品负责人认为可以），只重做吉祥物。

---

## 首批素材与维护路径

| 素材 | 路径与用法 |
|---|---|
| Unit 1 单词插图 | `pipeline/fixtures/images/*.png`。十张独立的 1024 × 1024 透明 PNG，从约 512 px 的原始画幅放大。运行 `make content` 生成 512 px WebP 并更新内容包。 |
| 伙伴与动效 | `web/src/components/MascotArt.tsx` 绘制桃桃、绒绒和露露的八种状态。`Mascot.tsx` 和 `mascot.css` 负责切换表情、作答反馈和系统减少动态效果设置。 |
| 首页与登录插画 | `web/public/art/reading-garden.webp`，三个伙伴围着一本书的绘本插画。 |
| 贴纸与特别词 | 农场贴纸随内容包发布，特别词角色和离线插画的矢量源在 `web/src/components/StudyArt.tsx`。 |
| 应用图标 | `web/public/favicon.svg`，另有 `web/public/icons/` 的 32、192 和 512 px PNG。 |

第 2–6 节保留早期概念、素材规格和 Rive 设计说明，便于后续扩展角色。当前网页使用平面 SVG 和 CSS 动画。

### 首页插画生成提示词

使用内置 ImageGen 生成横版画面。应用中使用裁切后的 WebP。

> Use case: illustration-story. Asset type: a single wide welcome illustration on the right side of a Chinese children's English vocabulary learning web app, a warm modern picture book. A small reading garden on a floating patch of butter-green grass, three ORIGINAL cute tiny armless friends sitting around a big open cream book on the ground: left peach-colored squishy round mochi with two sage sprout leaves, center a pale cream fluffy round tuft with a tiny lavender tuft on its head, right a broad low jade sea-glass pebble with a tiny floating round bubble. Each has two simple dark olive dot eyes, subtle blush and a tiny smile. Book pages have just abstract little ink strokes. A mint leafy sprig, small white daisies, a distant sage hill, sparse yellow four-point star details. Contemporary gouache picture book illustration with soft matte color blocks, delicate fine paper grain, gentle color-on-color edges, NO dark outlines, NO 3D render, no photo, no lettering or typography, no frame. Color palette warm light sage #EDF2E2, forest #30564A, buttery yellow #F4D372, peach #F1AA92, pale mauve. Landscape around 3:2, show all details with ample breathing room toward edges; scene sits in lower center. Flat uniform very pale sage background #edf2e2, vegetation is light, soft, and sparse at the edges. Polished and carefully art directed for a premium early learning product.

---

## 1. 产品背景（给设计方的一段话）

这是一个给**刚从中国来到美国的小学生**（6–11 岁）用的英语单词学习网页应用，在平板和电脑上使用。孩子们英语基础薄弱，主要任务是把课本单元里的单词学会、记牢。界面是中文，学习内容是英文。

风格关键词：**温暖、可爱、精致、略带手绘感、颜色鲜明但不刺眼**。参考的整体气质：Khan Academy Kids 的温暖奇想风格、Endless Alphabet 的“没有失败、没有压力”。
**必须完全原创**：不能像 Duolingo 的猫头鹰、Khan Kids 的角色、Endless 系列的小怪物，也不能像任何现有 IP。

## 2.0 第三轮（2026-11-29）：三个形象都要，孩子自己选

第二轮概念稿见 `docs/assets/mascot-concepts/`（[对比图](assets/mascot-concepts/concept-sheet.png)）。产品负责人的决定：**三个方案都保留，做成孩子可以自己选的伙伴**。所以三个角色都要画齐第 3 节的 8 个状态，然后应用里加“选择你的伙伴”。

| 角色 | ID（文件夹名） | 已有 | 还缺 |
|---|---|---|---|
| A · 蜜桃麻薯 | `peach` | idle、happy、celebrate（庆祝）、sleep（打盹） | wave、encourage、think、listen |
| B · 奶油绒团 | `puff` | idle、happy | wave、celebrate、encourage、think、listen、sleep |
| C · 海玻璃水滴 | `dew` | idle、happy | wave、celebrate、encourage、think、listen、sleep |

**这三个角色都没有手**，所以下面这些状态不用手来表达（不要为了这几个动作加手臂）：

- `wave`：身体向一侧轻轻歪，叶子（绒团是紫色小角，水滴是尖顶）像挥手一样弯向一边，眼睛笑。
- `encourage`：身体微微前倾、眼睛有神（小圆点，带高光），头顶一颗小星星或小火花，像在说“再试一次！”。**不能难过、不能失望、不能流汗。**
- `think`：眼睛看向上方一侧，头顶一串三个小圆点（和加载动效的三颗点一样）。
- `listen`：叶子 / 角 / 尖顶竖起来，身体旁边一个小音符，眼睛睁圆。
- `celebrate`、`sleep`：照蜜桃麻薯已有的庆祝和打盹样稿，换成各自的角色。

**水滴（C）请调整**：现在的“青色水滴 + 尖顶 + 微笑”和《勇者斗恶龙》的史莱姆很像，有版权风险。请改得明显不同，例如：更扁更宽的鹅卵石形状、尖顶换成一颗小气泡或一片小海草、颜色更偏海玻璃的灰绿，不要经典的“尖尖头水滴”剪影。

**格式**：和概念稿一样的 **256×256 透明 SVG**（首选）或 1024×1024 透明 PNG。同一角色所有状态的画板、身体大小和落地位置保持一致（切换状态时不跳）。文件放在 `web/public/art/mascots/<角色ID>/<状态ID>.svg`，例如 `web/public/art/mascots/peach/wave.svg`。已经画好的 idle / happy 等也按这个路径放一份。每个角色再给一个 `icon.svg`（只有身体正面，用于“选择伙伴”页面和 App 图标）。

## 2. 吉祥物：芽芽（Yaya）—— 重新设计（第二轮）

### 产品负责人想要的感觉

- **喜欢**：① 一团有质感的**柔和色块**（像软糖、麻薯、果冻），配**非常简单的眼睛**（两个小黑点或小椭圆）；或者 ② **毛茸茸的小东西**（绒毛球、小毛团）。
- **不要**：**粗黑描边**、贴纸式的硬轮廓、细长的手臂、复杂的五官、写实的手。上一版被评价为“不可爱、吓人、不自然”，主要原因就是粗描边和“插上去”的手臂。
- 关键词：**soft、squishy、round、gentle、calm**。像可以捏一捏的小团子。

### 形象要求

- **身体**：一个完整的圆润形状（团子 / 半球 / 绒球），没有脖子、没有分开的头和身体；可以没有手脚，或者只有很小的、贴在身体上的小手/小脚（不能是细长的“棍子手”）。
- **质感**：柔和渐变和高光代替描边（软糖的光泽，或者绒毛的毛边）。**没有深色轮廓线**；如果需要边缘，用同色系稍深一点的颜色，非常柔和。
- **五官**：只有两只简单的眼睛（小黑点 / 小椭圆，带一个小白高光），小小的嘴（可以没有），淡淡的粉色腮红。没有鼻子。表情靠眼睛形状变化：开心时眯成 ^ ^。
- **名字的由来**：芽芽 = 小芽。头顶可以有一片或两片**小嫩芽叶子**（同样没有描边），这是它唯一的“装饰”。
- **颜色**：柔和、偏粉彩（嫩绿、蜜桃、奶黄、淡紫都可以，请给 2–3 个配色方案让产品负责人选）。不要和拼读块的颜色撞（见第 8 节），不要高饱和。
- **在小尺寸下**（界面角落约 72–96 px）也要一眼认得出、不糊。
- **必须完全原创**：不能像任何现有 IP（包括煤炭精灵、史莱姆、Molang、Pusheen、Kirby 等）。

### 方向参考（Claude 画的粗略草稿，只表示“感觉”，不是最终图）

`docs/assets/mascot-style-drafts.png`：A 软糖团子、B 毛绒球、C 果冻水滴。正式设计要比草稿精致得多，可以自由发挥。

### 第一步：先出概念稿让产品负责人挑

请先画 **3–4 个不同的概念**（至少一个“软糖团子”、至少一个“毛绒球”），每个给 `idle` 和 `happy` 两个表情，放在同一张图里。产品负责人选定一个之后，再画第 3 节的全部状态。

### 给图像生成工具的提示词示例（英文）

```
An original, very cute mascot for a children's learning app: a soft, squishy, round blob
character, like a mochi / gummy candy, pastel color with gentle gradient and a soft glossy
highlight, NO outlines, NO black line art, no arms or only tiny nub hands attached to the body,
two simple small black oval eyes with a tiny white highlight, tiny mouth, faint pink blush,
one or two tiny sprout leaves on top (also no outline). Calm, gentle, huggable, minimal,
kawaii but not childish-busy. Readable at 80px. Transparent background, centered, full body.
Not resembling any existing character (not a slime, not Kirby, not Molang, not Pusheen).
```

毛绒球版本把第一行换成：`a fluffy round puffball character with soft fur texture at the edges, tiny feet`。

### 交付格式

- 每个状态一张 **1024×1024 透明 PNG**，角色居中、大小一致（身体约占画面 70%），同一个视角，方便在状态之间切换时不跳动。
- 文件名就是状态 ID：`idle.png`、`wave.png`、`happy.png`、`celebrate.png`、`encourage.png`、`think.png`、`listen.png`、`sleep.png`，放进 `web/public/art/mascots/<角色ID>/`（现在用 3D 渲染，见 2.0），或者直接发给 Claude。
- 另外一张 **App 图标**：只有头部/身体正面，512×512，背景用 #FFF8EC。
- 动画先由网页代码做（整体轻轻上下浮动、跳一下、眨眼用状态图切换），不需要额外的动画文件。

## 3. 需要的表情 / 状态

每个状态需要**一张静态图**（PNG 透明背景，至少 1024×1024）。如果能做动画，见第 5 节。

| 状态 ID | 什么时候出现 | 表情和动作 |
|---|---|---|
| `idle` | 平时待机 | 轻轻上下浮动，偶尔眨眼，叶子微微摆动 |
| `wave` | 登录页、开始页、首页欢迎 | 挥手打招呼，笑 |
| `happy` | 孩子答对 | 跳一下，眼睛弯成月牙，张嘴笑 |
| `celebrate` | 完成小测、单元、当天的复习 | 大跳 + 转圈，周围有星星或彩带 |
| `encourage` | 孩子答错 | 歪头、握拳打气（“加油！”），**不能是失望或难过的表情** |
| `think` | 加载中、等孩子思考 | 托腮或眼睛向上看，头顶有小问号或小点点 |
| `listen` | 播放读音时（可选） | 手放在耳边，叶子竖起来 |
| `sleep` | 单词“沉睡”的提示（可选） | 闭眼打盹，头顶有 zZ |

## 4. 单词插图（最重要，数量最多）

每个能画出来的单词都需要一张插图，出现在单词卡、拼写、选择题、闪卡、课文填空等几乎所有环节。**插图会被孩子用来理解词义，所以一眼就要认出画的是什么。**

### 4.1 统一规格

- **风格**：和芽芽属于同一个世界：扁平色块、深靛蓝（#2B2A4C）略带手绘感的粗描边、圆润可爱、粉色腮红和带高光的圆眼睛（适用于动物和拟人化的物体）。
- **构图**：主体居中，占画面约 70%，背后有一个浅色圆形底（每张图可以用不同的浅色）。
- **尺寸**：正方形，1024×1024 PNG，透明背景（圆形浅色底属于画面的一部分）。应用里会缩小到 100–220 px 显示，所以**小尺寸下也要看得清**，不要太多细节。
- **禁止**：画面里不能有任何**字母、文字、数字**（否则等于把拼写告诉孩子）；不能用 emoji 风格；不能模仿任何现有品牌或 IP。
- **表达概念时**：
  - 复数（cats）→ 画两个或以上；
  - 动作（jumping）→ 画正在做这个动作的孩子，加动作线；
  - 数字（one、two…）→ **画大大的阿拉伯数字**，旁边配同样数量的小圆点；**不要只画“一个苹果”**——孩子会以为 one 是“苹果”（QA 发现的真实问题）。总原则：图只能有一种理解，且就是这个词的意思；
  - 代词（I）→ 一个孩子指着自己；
  - 职业（farmer）→ 有明显特征的人物（草帽、背带裤）。
- **人物**：孩子形象要多样（不同发型、肤色、性别），但同一个风格。
- **抽象词不画图**：a、the、said 这类没法画的词，应用会改用例句来呈现（内容包里标记为 `imageless`）。

### 4.2 第一批：示例单元 Unit 1 On the Farm 需要的 10 张

| 文件名 | 单词 | 中文 | 画面要求 |
|---|---|---|---|
| `sheep.png` | sheep | 绵羊 | 一只毛茸茸的白色绵羊，羊毛像云朵，脸和腿是深色 |
| `ship.png` | ship | 船 | 一艘在小浪花上的船（帆船或轮船），**要和 sheep 一眼就能区分** |
| `cats.png` | cats | 猫（复数） | **两只**猫在一起 |
| `cake.png` | cake | 蛋糕 | 插着蜡烛的生日蛋糕 |
| `farm.png` | farm | 农场 | 红色谷仓、栅栏和田地 |
| `jumping.png` | jumping | 正在跳 | 一个孩子跳在半空，双手举起，有动作线 |
| `one.png` | one | 一 | 大大的数字 **1**，旁边一个小圆点；**不要画苹果等具体东西** |
| `i.png` | I | 我 | 一个孩子用手指着自己，笑着 |
| `rabbit.png` | rabbit | 兔子 | 一只可爱的兔子 |
| `farmer.png` | farmer | 农民 | 戴草帽、穿背带裤的友善农民，可以拿着一根胡萝卜 |

现在的占位图（`pipeline/fixtures/images/*.svg`）可以作为构图参考。

### 4.3 给图像生成工具的提示词模板（英文）

```
A cute flat illustration of {SUBJECT} for a children's English vocabulary app.
Style: warm whimsical storybook, flat colors, slightly hand-drawn thick dark-indigo outline (#2B2A4C),
round friendly shapes, pink blush cheeks and big round eyes with highlights on characters,
subject centered on a pale {TINT} circle background, simple and instantly recognizable at small size,
1024x1024, transparent background outside the circle.
No text, no letters, no numbers, no emoji style, not resembling any existing brand or character.
Same visual world as the mascot: a round mint-green sprout spirit with two leaves.
```

把 `{SUBJECT}` 换成上表的“画面要求”（翻译成英文），`{TINT}` 换成一个浅色（pale green / pale blue / pale yellow / pale pink / pale lavender）。**建议同一批图在同一个对话里连续生成**，风格更统一。

交付方式：PNG 文件按上表命名，放进 `pipeline/fixtures/images/`（同名的 `.svg` 占位图可以删掉），重新运行 `make content` 即可，流水线会自动转换并打包。

## 5. 其他需要的美术素材

1. **贴纸**（每个单元一张，完成单元后获得）：圆形或异形贴纸风格，带白色描边，主题和单元内容相关（如农场单元 → 小羊）。至少 512×512，PNG 透明背景。
2. **特别词角色**（spec 9.5）：每个不规则的特别词（the、said、one、was、you…）对应一个可收集的小角色，把这个词的字母“拟人化”（比如 said 是一个说话时 ai 发音很奇怪的小家伙）。风格要和吉祥物属于同一个世界。没收集时显示剪影。
3. **空状态插图**：今天的复习做完了、还没有布置任务、离线提示，各一张。
4. **App 图标 / favicon**：吉祥物的头像，适配 512 / 192 / 32 px。
5. **界面小图标**（可选）：现在用的是代码画的线条图标（主页、复习、收集册、提示灯泡、麦克风、耳朵、篮子、星星等，见 `web/src/components/Icon.tsx`）。如果要统一成插画风格，可以按同样的描边风格出一套 SVG。

## 6. 动画（Rive）

应用按 spec 10.3 计划用 **Rive** 做角色动画，用状态机响应答题结果。给 Rive 动画师（或自己在 Rive 编辑器里制作）的要求：

- **画板（Artboard）**：`Mascot`，正方形，角色居中，四周留出跳跃的空间。
- **状态机名称**：`main`
- **输入（Inputs）**——应用代码只通过下面这几个输入控制动画：

| 输入名 | 类型 | 含义 |
|---|---|---|
| `happy` | Trigger | 播放答对反应，结束后回到 idle |
| `encourage` | Trigger | 播放答错鼓励，结束后回到 idle |
| `celebrate` | Trigger | 播放庆祝 |
| `wave` | Trigger | 挥手 |
| `thinking` | Boolean | 为 true 时保持思考动作 |
| `listening` | Boolean | 为 true 时保持听的动作（播放读音期间） |

- 默认状态 `idle` 循环播放，包含呼吸浮动和随机眨眼。
- 每个触发动画在 0.6–1.2 秒内完成，节奏要快（spec 9.4：反馈要即时）。
- 文件尽量小（< 150 KB），只用矢量，不嵌入位图。
- 需要考虑“减少动态效果”：可以额外加一个 Boolean 输入 `reducedMotion`，为 true 时只做小幅度的动作。

导出 `.riv` 文件放到 `web/public/rive/mascot.riv`，应用这边会把 `Mascot` 组件换成 Rive 版本，接口保持不变（`react('happy' | 'encourage' | ...)`）。

## 7. 装饰动画（dotLottie，可选）

星星迸发、彩带、收集动画（单词飞进篮子）、单元完成时的烟花。可以从 LottieFiles 选**可商用授权**的素材，或者定制。格式用 `.lottie`，每个文件尽量 < 100 KB。

## 8. 颜色参考（应用现在的设计 token，可以一起调整）

| 用途 | 色值 |
|---|---|
| 背景（奶油色） | #FFF8EC |
| 描边 / 文字（深靛蓝） | #2B2A4C |
| 阳光黄 | #FFC23D |
| 珊瑚红 | #FF6B6B |
| 草绿 | #6CC551 |
| 天蓝 | #4CC9F0 |
| 葡萄紫 | #9B5DE5 |

拼读块的颜色（在全应用中都代表固定的含义）：辅音 #4C8DFF、辅音组合 #17B3A3、元音 #FF5D73、元音组合 #FF9F1C、r 控制元音 #9B5DE5、不发音（半透明灰）、特殊读音 #F5B700 加斜纹。吉祥物的主色**不要和这些拼读颜色撞**，避免孩子误以为吉祥物的颜色也有含义。
