# 吉祥物第二轮概念稿

[对比图](concept-sheet.png)把三个方案的待机、开心和 72 px 界面尺寸放在一起。SVG 为独立矢量文件，单个角色或场景的画板均为 256 × 256，背景透明。文件名里的英文仅用于区分素材。

| 方案 | 待机 | 开心 | 加载 |
|---|---|---|---|
| A · 蜜桃麻薯 | [SVG](peach-idle.svg) | [SVG](peach-happy.svg) | [动效 SVG](peach-loading.svg) |
| B · 奶油绒团 | [SVG](puff-idle.svg) | [SVG](puff-happy.svg) | [动效 SVG](puff-loading.svg) |
| C · 海玻璃水滴 | [SVG](dew-idle.svg) | [SVG](dew-happy.svg) | |

2D 场景样稿为蜜桃麻薯的[读绘本](peach-reading.svg)、[庆祝](peach-celebration.svg)和[打盹](peach-sleeping.svg)。加载文件可以在浏览器中打开查看。角色缓慢浮动，偶尔眨眼，三颗点依次变亮。减少动态效果开启时显示静态图。


## 八种表情资产

[全部角色和状态预览](states/state-overview.png)。三种角色各有一套独立的 SVG 和一套有立体质感的透明 PNG，共 48 个文件。

| 角色 | 文件夹名称 | SVG 示例 | 3D 风格 PNG 示例 |
|---|---|---|---|
| 蜜桃麻薯 | `peach` | [待机](states/svg/peach/idle.svg) | [待机](states/png/peach/idle.png) |
| 奶油绒团 | `puff` | [待机](states/svg/puff/idle.svg) | [待机](states/png/puff/idle.png) |
| 海玻璃水滴 | `dew` | [待机](states/svg/dew/idle.svg) | [待机](states/png/dew/idle.png) |

素材路径为 `states/svg/{角色}/{状态}.svg` 或 `states/png/{角色}/{状态}.png`。所有角色使用下面这八个状态 ID。

| 状态 | 画面 |
|---|---|
| `idle` | 静静站着，看向前方 |
| `wave` | 侧身打招呼，配两道动作线 |
| `happy` | 眯眼轻跳 |
| `celebrate` | 跳得更高，周围有星星 |
| `encourage` | 轻轻靠近，旁边有一颗暖色爱心 |
| `think` | 望向思考的小圆点 |
| `listen` | 歪向声音，配两道声波 |
| `sleep` | 闭上眼睛，躺在淡紫色小枕头上 |

SVG 画板为 256 × 256。PNG 输出为 1024 × 1024，从原始合图裁切、去底并放大，每格原始画幅约 443 px。3D 风格 PNG 为预渲染的静态素材。各套正方形画板可用同一个容器切换，跳跃姿势保留了预留的离地高度。

## 奶油绒团的 3D 互动

第一版只做一个动作。按住，绒团贴着地面被压扁，淡紫色绒毛向侧边伏下。松开，绒团轻轻弹起，落地后眼睛弯一下。压住多久由孩子决定，松手后的动作可在约半秒内完成。

可以用 3D 风格的预渲染姿势做成透明图片，由网页切换姿势、补上压扁和回弹的位移。这个实现保留按住和松开各自的反馈，技术上仍是平面的。实时 3D 模型适合在需要转动角色、从不同角度观察或任意方向拖拽时再考虑。
