# 吉祥物与动画设计说明（交给设计 / 生成工具使用）

> 用途：把这份文档（或其中某一节）交给 ChatGPT / 图像生成工具 / 设计师，产出吉祥物、**单词插图**、贴纸、特别词角色和动画素材。
> Unit 1 已接入首批正式插图与芽芽动效。维护路径和 Rive 交接说明见下方。
>
> **产品负责人的反馈（第一轮）**：吉祥物芽芽很好，保留这个方向；**不要用 emoji**，所有图片都要是统一风格的可爱插画。

---

## 首批素材与维护路径

| 素材 | 路径与用法 |
|---|---|
| Unit 1 单词插图 | `pipeline/fixtures/images/*.png`。十张独立的 1024 × 1024 透明 PNG，从约 512 px 的原始画幅放大。运行 `make content` 生成 512 px WebP 并更新内容包。 |
| 芽芽静态素材 | `web/public/art/yaya/`。八种状态各一张 1024 × 1024 透明 PNG，`idle.svg` 可作矢量导入参考。 |
| 芽芽网页动画 | `web/src/components/Mascot.tsx` 和 `mascot.css`。作答反应优先于播放读音的聆听状态，支持系统的减少动态效果设置。 |
| 贴纸、特别词与空状态 | 农场贴纸和复习完成图在 `web/public/art/`。特别词角色、无任务和离线插画的矢量源在 `web/src/components/StudyArt.tsx`。 |
| 应用图标 | `web/public/favicon.svg`，另有 `web/public/icons/` 的 32、192 和 512 px PNG。 |

Rive 交接使用第 6 节的画板、状态机与输入。当前网页由 SVG 和 CSS 渲染，`mascot.riv` 尚待在 Rive 中制作及导出。贴纸和答题的星星反馈使用应用现有动效。

---

## 1. 产品背景（给设计方的一段话）

这是一个给**刚从中国来到美国的小学生**（6–11 岁）用的英语单词学习网页应用，在平板和电脑上使用。孩子们英语基础薄弱，主要任务是把课本单元里的单词学会、记牢。界面是中文，学习内容是英文。

风格关键词：**温暖、可爱、精致、略带手绘感、颜色鲜明但不刺眼**。参考的整体气质：Khan Academy Kids 的温暖奇想风格、Endless Alphabet 的“没有失败、没有压力”。
**必须完全原创**：不能像 Duolingo 的猫头鹰、Khan Kids 的角色、Endless 系列的小怪物，也不能像任何现有 IP。

## 2. 吉祥物：芽芽（Yaya）—— 已确认方向

产品负责人已认可这个方向。正式版在占位版的基础上细化即可：

- **形象**：一颗圆滚滚的小豆芽 / 种子精灵，头顶两片叶子。寓意“单词像种子，学会后发芽长大”。
- **身体**：圆润的水滴形或豆子形，嫩绿色（#8BD46E 左右），浅绿色肚皮，粉色腮红。
- **五官**：大而圆的黑眼睛，带高光；嘴巴简单；没有鼻子。
- **线条**：深靛蓝色描边（#2B2A4C），粗细略有变化，像手绘。
- **比例**：头身一体，Q 版，在 96×96 px 的小尺寸下也要认得出来。
- **性格**：好奇、温柔、爱鼓励人。孩子答错时它不会失望，而是“没关系，再试试！”。

> 正式版保持现在的形象（圆身体、两片叶子、深靛蓝描边、粉腮红），在细节、线条质感和表情上做得更精致。

### 给图像生成工具的提示词示例（英文）

```
An original cute mascot for a children's English learning app: a round little sprout/seed spirit
with two small leaves on its head, soft mint-green body, light green belly, pink blush cheeks,
big round dark eyes with highlights, simple smile, slightly hand-drawn thick dark-indigo outline
(#2B2A4C), flat colors with subtle texture, warm whimsical storybook style, friendly and gentle,
chibi proportions, readable at small sizes, white background, character turnaround sheet
(front, 3/4, side, back). Not resembling any existing brand mascot.
```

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
