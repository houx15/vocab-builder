# 吉祥物与动画设计说明（交给设计 / 生成工具使用）

> 用途：把这份文档（或其中某一节）交给 ChatGPT / 图像生成工具 / 设计师，产出吉祥物形象、表情、贴纸和动画素材。
> 应用里现在用的是一个 SVG 占位版本（`web/src/components/Mascot.tsx`），拿到正式素材后会替换掉。

---

## 1. 产品背景（给设计方的一段话）

这是一个给**刚从中国来到美国的小学生**（6–11 岁）用的英语单词学习网页应用，在平板和电脑上使用。孩子们英语基础薄弱，主要任务是把课本单元里的单词学会、记牢。界面是中文，学习内容是英文。

风格关键词：**温暖、可爱、精致、略带手绘感、颜色鲜明但不刺眼**。参考的整体气质：Khan Academy Kids 的温暖奇想风格、Endless Alphabet 的“没有失败、没有压力”。
**必须完全原创**：不能像 Duolingo 的猫头鹰、Khan Kids 的角色、Endless 系列的小怪物，也不能像任何现有 IP。

## 2. 吉祥物：芽芽（Yaya）—— 暂定

占位版设定，可以推翻重来：

- **形象**：一颗圆滚滚的小豆芽 / 种子精灵，头顶两片叶子。寓意“单词像种子，学会后发芽长大”。
- **身体**：圆润的水滴形或豆子形，嫩绿色（#8BD46E 左右），浅绿色肚皮，粉色腮红。
- **五官**：大而圆的黑眼睛，带高光；嘴巴简单；没有鼻子。
- **线条**：深靛蓝色描边（#2B2A4C），粗细略有变化，像手绘。
- **比例**：头身一体，Q 版，在 96×96 px 的小尺寸下也要认得出来。
- **性格**：好奇、温柔、爱鼓励人。孩子答错时它不会失望，而是“没关系，再试试！”。

如果有更好的想法（比如小动物、小云朵、会变形的字母精灵），可以提出 2–3 个方向一起比较。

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

## 4. 其他需要的美术素材

1. **贴纸**（每个单元一张，完成单元后获得）：圆形或异形贴纸风格，带白色描边，主题和单元内容相关（如农场单元 → 小羊）。至少 512×512，PNG 透明背景。
2. **特别词角色**（spec 9.5）：每个不规则的特别词（the、said、one、was、you…）对应一个可收集的小角色，把这个词的字母“拟人化”（比如 said 是一个说话时 ai 发音很奇怪的小家伙）。风格要和吉祥物属于同一个世界。没收集时显示剪影。
3. **空状态插图**：今天的复习做完了、还没有布置任务、离线提示，各一张。
4. **App 图标 / favicon**：吉祥物的头像，适配 512 / 192 / 32 px。

## 5. 动画（Rive）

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

## 6. 装饰动画（dotLottie，可选）

星星迸发、彩带、收集动画（单词飞进篮子）、单元完成时的烟花。可以从 LottieFiles 选**可商用授权**的素材，或者定制。格式用 `.lottie`，每个文件尽量 < 100 KB。

## 7. 颜色参考（应用现在的设计 token，可以一起调整）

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
