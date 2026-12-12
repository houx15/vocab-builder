# 英语单词学习 Web App — 开发 Spec

> 本文档是给 coding agent（Claude Code）的开发规格说明。
> 标记说明：**【已定】** 为已确认的产品决策，不要自行更改；**【默认值】** 为可调参数的初始值，必须写成配置项；**【待定】** 为尚未确定的事项，开发时用占位方案，并保持易于替换。

---

## 0. 如何使用本文档

1. 先读第 1–2 节，理解产品目标和术语。
2. 开发顺序按第 15 节的里程碑推进，每个里程碑都有验收标准。
3. 所有接口以 `api/openapi.yaml` 为唯一约定，所有内容包以 `schemas/content.schema.json` 为唯一约定（见第 10 节）。修改约定时，必须同步重新生成 Go / TypeScript 代码。
4. 第 14 节列出的参数一律放在配置中，不得硬编码。
5. 遇到本文档没有覆盖的产品问题，优先选择更简单的方案，并在 `docs/decisions.md` 中记录你的决定和理由。

---

## 1. 产品概述

### 1.1 背景与用户【已定】

- 用户是一群从中国来到美国的小学生，英语基础薄弱，之前学的是国内小学英语教材体系。
- 使用者有两类：**学生**（在电脑或平板上使用）和**老师**（一位辅导老师，查看数据、布置任务）。
- 用户规模小（一位老师、若干学生），但架构按"足够好"的标准设计：安全、性能、可维护。

### 1.2 产品目标【已定】

**选择教材的某个单元 → 把这个单元的单词学会 → 记牢。**

- 学什么完全跟着课本走：单词和课文都来自所选教材的单元。
- 系统**不做内容推荐**，只决定"什么时候复习"和"以什么方式复习"。
- 系统记录每个学生每个词的掌握情况，并自动安排复习。

### 1.3 范围

**范围内：**
- 单元单词学习流程（含自然拼读拆分）
- 单元课文学习（圈词、重点句讲解、跟读、互动练习）
- 自动复习
- 动态掌握度（掌握 → 沉睡 → 唤醒）
- 教师端：建班、导入学生、布置单元任务、查看完成情况和单词掌握情况
- 内容生产流水线（开发阶段离线运行）

**范围外（不要实现）：**
- 字母入门教学、语法课程
- 根据学生水平推荐单词或调整学习内容
- 按年级区分不同的学习流程（所有学生使用同一套流程）
- 运行时调用大模型
- 语音识别打分（第一版只录音、回放）
- 家长端

---

## 2. 核心概念与术语

| 术语 | 定义 |
|---|---|
| 教材版本 (textbook) | 一套教材，如人教 PEP。第一版只支持一个版本【已定】，具体版本【待定】 |
| 册 (book) | 教材中的一册，如三年级上册 |
| 开通 (book grant) | 老师给学生开通某一册后，学生才能看到、学习这一册（decisions.md #75）。学生开始在这一册学习（或有这一册的任务）后，开通一直有效 |
| 毕业测试 (graduation test) | 从一整册抽 30–50 个词做的听写测试，所有学生同一组词，只用来测量，不影响掌握度（decisions.md #75） |
| 单元 (unit) | 一册中的一个单元，是学习和布置任务的基本单位 |
| 单元内容包 (content pack) | 一个单元的全部静态内容：单词、拼读拆分、图片、音频、课文、重点句讲解等。由内容流水线离线生成 |
| 拼读块 (phonics block) | 按自然拼读规则切分出的字母组合（grapheme）及其读音（phoneme），如 sheep → `sh` `ee` `p` |
| 例外词 (exception word) | 无法完全用拼读规则解释的词，如 the、one、said。需标出不规则的拼读块 |
| 学习环节 (stage) | 单词学习流程中的一步（S1–S6），课文学习中的一个活动（T1–T4） |
| 单词状态 (word status) | 学生对某个词的掌握状态：未学 / 学习中 / 已掌握 / 沉睡 / 已毕业（见第 6 节） |
| 复习阶段 (review stage) | 一个词处在复习时间表中的第几次复习 |
| 作答记录 (attempt) | 学生每一次作答的原始记录，是所有统计的数据基础 |

---

## 3. 内容与数据来源

### 3.1 内容来源【已定】

- 只使用两类原始数据：**教材单词表**和**课文文本**。不使用教材的配套音频、插图或其他资料。
- 版权方面已由产品负责人确认，开发时无需处理。
- 第一版只支持一个教材版本。

### 3.2 开发阶段的数据【已定】

- 先尝试寻找网上开源的小学英语教材单词表和课文；找不到时使用**自造的假数据**。
- 必须先产出至少一个完整的假数据单元（约 10 个词，含 1 篇对话和 1 篇短文），覆盖：普通拼读词、例外词、含词缀的词（如 -s、-ing）、单拼读块的短词（如 a、I）、有易混词的词（如 sheep / ship）。
- 代码不得依赖任何具体教材的内容。换成真实教材时，只替换内容包，不改代码。

### 3.3 内容包结构

内容包是静态文件，结构以 `schemas/content.schema.json` 为准（由 Python Pydantic 模型导出）。下面是示意：

```jsonc
{
  "schemaVersion": "1.0",
  "packVersion": "2026-11-28T00:00:00Z-<contentHash>",
  "textbook": { "id": "tb1", "name": "示例教材" },
  "book":     { "id": "tb1-g3a", "name": "三年级上册" },
  "unit":     { "id": "tb1-g3a-u1", "title": "Unit 1 Hello!", "order": 1 },

  "words": [
    {
      "id": "tb1-g3a-u1-w001",
      "text": "sheep",
      "zh": "绵羊",
      "pos": "n.",
      "ipa": "/ʃiːp/",
      "phonics": [
        { "grapheme": "sh", "phoneme": "ʃ",  "type": "consonant_digraph" },
        { "grapheme": "ee", "phoneme": "iː", "type": "vowel_team" },
        { "grapheme": "p",  "phoneme": "p",  "type": "consonant" }
      ],
      "isException": false,
      "irregularBlockIndexes": [],          // 例外词中不规则拼读块的下标
      "morphemes": [],                      // 如 [{"text":"cat","role":"root"},{"text":"s","role":"suffix"}]
      "defaultBlankOrder": [1, 0, 2],       // 默认挖空优先级（拼读块下标），见 4.4
      "blockAlternatives": {                // 挖空时每个块的干扰选项（常见拼读混淆）
        "1": ["ea", "e", "i"]
      },
      "confusableWordIds": [],              // 本单元或之前单元中的易混词
      "reviewDistractors": {
        "spelling": ["ship", "sheap", "shep"],   // 听音选拼写用
        "meaningWordIds": ["tb1-g3a-u1-w002", "tb1-g3a-u1-w005", "tb1-g3a-u1-w007"]
      },
      "exampleSentenceId": "t1-s3",         // 课文中包含该词的一句，可为空
      "image": "img/w001.<hash>.webp",
      "audio": "audio/w001.<hash>.mp3",
      "imageless": false                    // 抽象词无图时为 true，界面改用例句呈现
    }
  ],

  "texts": [
    {
      "id": "t1",
      "kind": "dialogue",                   // dialogue | passage
      "title": "Let's talk",
      "speakers": ["Mike", "Sarah"],
      "sentences": [
        {
          "id": "t1-s1",
          "speaker": "Mike",
          "text": "Hello! I'm Mike.",
          "zh": "你好！我是迈克。",
          "audio": "audio/t1-s1.<hash>.mp3",
          "wordTimings": [ { "token": "Hello", "startMs": 0, "endMs": 420 } ],
          "targetWordIds": ["tb1-g3a-u1-w003"],
          "isKeySentence": true,
          "keyExplanation": {
            "chunks": [ { "en": "I'm", "zh": "我是" }, { "en": "Mike", "zh": "迈克" } ],
            "pattern": "I'm ___.",
            "substitutions": ["Sarah", "Amy"],
            "noteZh": "I'm 是 I am 的缩写，用来介绍自己。"
          }
        }
      ]
    }
  ],

  "phonemeAudio": { "ʃ": "audio/ph/sh.<hash>.mp3", "iː": "audio/ph/ee.<hash>.mp3" }
}
```

**拼读块类型 (`type`) 枚举**：`consonant`、`consonant_digraph`（sh/ch/th/ph/wh/ck/ng）、`consonant_blend`（可选，第一版可不细分）、`short_vowel`、`long_vowel`、`vowel_team`（ee/ea/ai/oa/oo…）、`r_controlled`（ar/er/ir/or/ur）、`magic_e`（a_e 中的 e，不发音）、`silent`（其他不发音字母）、`irregular`。

**拼读音素音频**：全系统共用一套音素读音（约 44 个），由流水线生成一次，各内容包引用即可。

---

## 4. 单词学习流程

### 4.1 总体规则【已定 / 默认值】

一个单元的单词学习分为三个部分：前两部分按小组进行，第三部分整个单元一起进行。

- 一个单元的词按顺序分成若干**小组**，每组 `GROUP_SIZE` 个词【默认值：5】。

**每个小组：**

| 部分 | 内容 | 推进方式 |
|---|---|---|
| 第一部分：认识 | S1 建立联系 → S2 拼读拆分 | 逐词进行：一个词做完 S1、S2，再做下一个词 |
| 第二部分：练习 | S3 局部挖空 → S4 拼接 → S5 整词拼写 | 按环节推进：组内所有词先做 S3，再一起做 S4，最后一起做 S5。这样同一个词的两个环节之间隔开了几个词，避免刚看完就照抄 |
| 组末小测 | 闪卡 + 选择题（见 4.8） | 组内所有词混在一起、打乱顺序进行 |

**整个单元（所有小组完成后）：**

| 部分 | 内容 | 推进方式 |
|---|---|---|
| 第三部分：单元巩固 | S6 辨析 + 单元综合小测（见 4.9） | 单元内所有词混在一起、打乱顺序进行 |

- 第三部分完成后，进入该单元的课文学习（第 5 节）。
- 暂定**所有词都走完全部环节**【已定】，但以下情况自动跳过某个环节：
  - 只有 1 个拼读块的词（a、I）：跳过 S3、S4；
  - 没有易混词的词：跳过 S6。
- 学习进度（当前部分、当前组、当前环节、当前词）要实时保存，孩子中途退出后能从原处继续。

### 4.2 S1 建立联系

- **目的**：建立读音、意思、图片之间的联系。
- **交互**：单词卡片翻开的动画；自动播放读音 2 次；显示图片（图片有简单的入场动画）、词性和中文意思；下方显示一句包含该词的例句，可点喇叭听（词自己的例句 `example` 优先，否则用课文例句 `exampleSentenceId`；每个词都应有例句）。孩子可以点喇叭重听，点"下一个"继续。
- 抽象词（`imageless = true`）不显示图片，改为突出显示例句，并在例句中高亮该词。
- **判定**：无，不记录对错，只记录浏览事件。

### 4.3 S2 拼读拆分（拆分朗读，见 decisions.md #29、#72、#74）

- **目的**：让孩子看到这个词由哪些朗读块组成，每块怎么读。
- **交互**：
  1. 先读整词，再慢慢地一块一块读：每个朗读块在读到时才出现（jump，然后 ing）；有几个音的块先展开成拼读块逐个读（j-u-m-p → jump），再合起来读这一块；
  2. 最后各块合成整词，再读一遍整词；
  3. 读完后孩子可以点任意块或音重听；页面底部只有“下一个”按钮。没有“轮到你了”的跟点环节，也没有“再读一遍”。
- 同一册里已经展开读过的块（如 grandma 里的 grand），之后的词里不再展开，直接整块读（grandpa、grandfather 只读 grand）；孩子点它仍可展开重听（decisions.md #74）。
- 词里的一段本身就是一个词、读音也相同（grandfather 里的 father，taller 里的 tall，red panda 里的 red 和 panda）：读到这一段时先用虚线框框出来，显示这个词的图片和中文、“这也是一个词”，播放这个词自己的读音；然后照常一块一块拼读（f-a、th-er），读完这一段再读一遍这个词。不论这个词在课本里是否已经学过，都这样提醒（decisions.md #74）。
- 例外词：不规则的块用特殊样式标出（见 9.3），并配一句简短的中文提示，如"这里不按规则读"。
- 有词缀的词：在朗读块下方再显示一层词素划分（如 `cat | s`）。词根拼写变了的（wider = wide + er），显示原词和变化：`wide + er`，“wide 去掉 e，再加 er”（decisions.md #73）。
- **判定**：不计分，读完记录一条完成事件。

### 4.4 S3 局部挖空

- **目的**：在有部分提示的情况下，主动回忆拼写的难点部分。
- **交互**：播放读音；一个拼读块从词中"弹出"，留下空槽；下方浮着 3–4 个候选块（正确答案 + `blockAlternatives` 中的干扰项）；孩子把候选块拖进空槽。
  - 正确：块吸附进空槽并闪光，播放整词读音；
  - 错误：块轻轻晃一下弹回原处，**不出现红叉**。同一个空第 1 次错：空槽下显示并播放这一块的读音（如 /iː/）；第 2 次错：正确的候选块（和空槽）发光，再播放读音；错过之后放对时，先逐个读出字母名，再读这一块的音（e, e → /iː/）。S4 拼接的每个槽位用同样的提示（decisions.md #72）。
- 每个词做 `BLANK_ROUNDS` 轮【默认值：2】：第 1 轮挖 1 个块，第 2 轮挖 2 个块（拼读块不足 3 个时只做 1 轮）。
- **挖哪个块**：
  1. 默认按 `defaultBlankOrder`（内容流水线按规则生成：`irregular` > `vowel_team` / `r_controlled` / `magic_e` > `short_vowel` / `long_vowel` > `consonant_digraph` > `consonant`）；
  2. **个人化调整**：如果该学生在最近的作答记录中，某种拼读块类型或某个具体 grapheme（如 `ea`）的错误率高于 `PERSONAL_BLANK_THRESHOLD`【默认值：30%，至少 `PERSONAL_BLANK_MIN_ATTEMPTS` = 5 次作答】，则优先挖这类块。
- **判定**：每次拖放都记录；第一次就拖对为正确。错误时记录错在哪个块（下标和 grapheme）。

### 4.5 S4 拼接

- **目的**：把拼读块按顺序拼成完整的词。
- **交互**：播放读音；该词的拼读块打乱散开（另加 `ASSEMBLE_EXTRA_BLOCKS` 个干扰块【默认值：1】）；孩子按顺序拖入槽位。全部正确后，词"活过来"：完整显示、播放读音、播放一个小动画。
- **判定**：每个块放错都记录（错在第几个槽、放了什么）；没有放错过即为正确。

### 4.6 S5 整词拼写

- **目的**：在没有提示的情况下独立拼出整个词。这是判断"已掌握"的关键环节。
- **交互**：播放读音，显示图片和中文；孩子用**应用内自带的字母键盘**输入（不调用系统键盘，不允许自动纠错）；输入的字母实时按拼读块着色显示。
- **提示阶梯**（孩子点"提示"或答错后触发）：
  1. 提示 1：显示拼读块的结构，并给出第一个块，如 `sh _ _ p`；
  2. 提示 2：只空出一个块；
  3. 提示 3：显示完整答案，孩子照着拼一遍。
- **判定**：
  - 不用任何提示、第一次就拼对 → 正确，该词状态变为**已掌握**（见第 6 节）；
  - 用了提示才拼对 → 记录提示次数和出错位置，该词状态为**学习中**。
- 输入比对时忽略大小写；专有名词（如 Mike）在内容包中标记，比对时要求首字母大写。

### 4.7 S6 辨析（属于第三部分：单元巩固）

- **目的**：区分容易混淆的词。放在整个单元学完之后进行，因为易混的词最好在各自都已经学过之后再放在一起对比。
- **交互**：播放其中一个词的读音，屏幕上并排显示该词和它的易混词（来自 `confusableWordIds`，可能是本单元或之前单元的词）；孩子点出正确的词。每对易混词做 2–3 轮，随机播放其中一个。
- **判定**：第一次点对为正确。

### 4.8 组末小测：闪卡 + 选择题

- **目的**：在一组词学完之后，把这几个词混在一起快速过一遍，节奏轻快，有趣的动效多。
- **闪卡**：屏幕显示图片和中文 → 孩子在心里想这个词 → 点击翻转卡片，显示单词、拼读块，并播放读音 → 孩子点"我想到了"或"没想到"。闪卡结果是孩子自评，记录下来，但**不用于判定掌握度**。
- **选择题**：与复习选择题使用相同的三种题型（见 7.4），干扰项优先使用本组的其他词。
- 每个词出 1 张闪卡和 1 道选择题，全部打乱顺序。选择题答错或闪卡选"没想到"的词，在本轮最后再出现一次。
- **判定**：选择题第一次选择即为结果，记录作答。

### 4.9 单元综合小测（属于第三部分：单元巩固）

- 在 S6 辨析之后进行，单元内所有词混在一起、打乱顺序，每个词出 1 道选择题（题型同 7.4，干扰项优先使用本单元的其他词）。
- 这时离每个词刚学完已经隔了一段时间，所以这一轮也是一次很早的复习：答错的词，当场走一遍缩短版重新学习（见 7.5）。
- 完成后进入课文学习。

---

## 5. 课文学习

单元的所有单词小组完成后进入课文学习。单元内每篇课文依次进行 T1–T4。

### 5.1 T1 圈词

- 课文以对话气泡（`dialogue`）或段落（`passage`）的形式显示，每句带中文（可以折叠）。
- 第一遍：目标词发光，点击任意目标词播放读音；点击任意句子播放整句。
- 第二遍"找词"游戏：目标词不再高亮，屏幕上显示"还要找 N 个词"；孩子在课文中点击目标词，点对后该词被"圈住"并亮起，全部找到后播放收集动画。
- **判定**：找词时，点到非目标词记为一次错误。

### 5.2 T2 重点句讲解

- 重点句由内容流水线中的模型挑选，**开发阶段人工确认**【已定】（见 11.3）。
- 每个重点句的讲解页面：
  1. 播放整句读音；
  2. 句子按意群（`chunks`）拆开，每块下方显示中文；
  3. 句型部分高亮（如 `I like ___.`），然后用动画演示替换：`substitutions` 中的词依次滑入空位，每次替换后播放新句子的读音；
  4. 显示一句中文讲解（`noteZh`）。
- 新句子的读音也由流水线预先生成。
- **判定**：无，只记录浏览。

### 5.3 T3 一起读

- **听读模式**：播放整篇课文，当前读到的词按 `wordTimings` 逐词高亮（卡拉 OK 效果），对话按说话人切换气泡。
- **跟读模式**：逐句进行。系统播放一句 → 孩子点录音按钮跟读 → 回放孩子的录音 → 下一句。
  - **不做语音识别、不打分**【已定】；
  - 录音上传到服务器保存，作为学习过程数据；老师可以在学生详情中回放（见 8.4）；
  - 孩子拒绝麦克风权限时，跟读模式改为"听一句、点一下继续"。
- **判定**：无，只记录完成情况。

### 5.4 T4 互动练习

1. **句子排序**：对每个重点句，把打乱的词块（按意群或按词）拖回正确顺序。
2. **课文选词填空**：课文中的目标词被挖空，孩子从候选词中选出正确的词填入（候选词为本单元的其他目标词）。
3. **对话角色扮演**（仅限 `dialogue`）：孩子选择一个角色；系统播放另一个角色的台词；轮到孩子时，屏幕上给出 2–3 个候选句（正确句 + 同一篇课文中的其他句子），孩子选出正确的一句，然后播放该句读音（可选录音跟读，录音与 T3 一样上传保存）。
- **判定**：每题第一次就答对为正确，记录作答。

### 5.5 单元完成

满足以下条件时，单元标记为完成：
- 单元内所有词都至少完成过一次 S5（无论是否用了提示）；
- 单元内所有课文都完成了 T1–T4。

单元完成后，播放完成动画，并给出奖励（见 9.5）。

---

## 6. 掌握度状态机【已定】

### 6.1 状态定义

| 状态 | 含义 | 进入条件 |
|---|---|---|
| `not_started` 未学 | 还没学过 | 初始状态 |
| `learning` 学习中 | 学过，但还没有独立拼对过 | 完成了 S1，但在 S5 或复习中还没有一次无提示的正确作答 |
| `mastered` 已掌握 | 记住了 | 在 S5 中**无提示一次拼对**，或者在复习中答对 |
| `dormant` 沉睡 | 可能已经忘了，需要唤醒 | 见 6.2 |
| `graduated` 已毕业 | 长期记住了，不再自动复习 | 在最后一次排定的复习中答对（见 7.1） |

**一次做对就算掌握**；时间久了会沉睡，需要再次记忆来唤醒。

### 6.2 沉睡的判定

满足以下任一条件即为沉睡：
1. 在复习中答错（`needs_relearn = true`），且还没有完成重新学习；
2. 复习已经到期，但超过 `DORMANT_GRACE_DAYS`【默认值：1 天】仍未复习。

沉睡状态**不单独存储**，由 `needs_relearn` 和 `next_review_at` 实时计算，以避免状态和日期不一致。

### 6.3 唤醒

- 沉睡的词在复习中答对 → 回到 `mastered`；
- 因答错而沉睡的词，完成缩短版重新学习（见 7.5）并在其中的 S5 无提示拼对 → 回到 `mastered`。

### 6.4 状态计算的实现要求

- 状态计算、复习排期全部写成**服务端的纯函数**（输入：该词的作答历史或当前状态 + 新作答 + 当前时间；输出：新状态 + 下次复习时间），**只在 Go 服务端实现一份**。前端只负责显示服务端返回的结果，不重复实现这套逻辑。
- 必须对这些纯函数编写完整的单元测试（见 10.10）。

---

## 7. 复习系统【已定 / 默认值】

### 7.1 复习时间表

- 一个词在学习流程中第一次完成 S5 后，进入复习时间表（无论是否已掌握）。
- 复习间隔 `REVIEW_GAPS_DAYS`【默认值：`[1, 2, 4, 7, 16, 30]`】，即从学完开始，大约在第 1、3、7、14、30、60 天各复习一次。
- 下次复习时间 = 本次实际复习时间 + 当前阶段对应的间隔（因此推迟复习时，后续的复习会相应顺延）。
- 在最后一个阶段的复习中答对 → **毕业**（`graduated`），不再自动推荐复习。毕业的词在老师端显示为已掌握。
- 老师可以手动布置复习任务，包括已毕业的词（P2 功能，见 8.4）。

### 7.2 复习中答错后的阶段处理

- 答错 → `needs_relearn = true`，需要完成缩短版重新学习；
- 重新学习完成后，复习阶段按 `LAPSE_POLICY` 处理【默认值：`reset`，回到第 1 阶段，次日复习；备选：`step_back`，后退一个阶段】。

### 7.3 每日复习列表

- 每天第一次打开时，服务端生成当天的复习列表：
  1. 取出所有 `next_review_at <= 今天结束时间` 且未毕业的词；
  2. 按复习阶段从低到高排序（刚学的词优先，因为新记住的东西最不牢固）；阶段相同时，过期越久越靠前；
  3. 按每日上限截断：上限按时间计算，`DAILY_REVIEW_MINUTES`【默认值：5 分钟】÷ `AVG_SECONDS_PER_REVIEW_QUESTION`【默认值：4 秒】，约 75 题；
  4. 没轮到的词顺延到第二天，不做任何惩罚。
- 这样，即使孩子几天没有使用，积压的复习也会分摊到之后几天，而不是一次性涌出来。

### 7.4 快速复习：选择题

- 复习形式：快速选择题 + 有趣的动效，节奏要快。每个到期的词出 1 题。
- 题型（随机交替）：
  1. **听音选拼写**：播放读音，从 4 个拼写中选出正确的。干扰项来自 `reviewDistractors.spelling`，是按常见拼读混淆生成的错误拼写或相似的词（如 sheep / ship / sheap / shep）；
  2. **看图或中文选单词**：显示图片或中文意思，从 4 个单词中选出正确的。干扰项来自 `reviewDistractors.meaningWordIds`，优先使用同一单元的词；
  3. **看单词选意思**：显示单词并播放读音，从 4 个图片或中文意思中选出正确的。
- **判定**：第一次选择即为结果，不允许重选。记录作答用时，但第一版不把用时用于判定。
- **反馈**：答对时有短促的正向动效（星星、连击计数）；答错时显示正确答案约 1 秒，然后继续下一题。所有答错的词在本轮结束时收进"再学一次"的篮子里。

### 7.5 缩短版重新学习

- 复习结束后，"再学一次"篮子里的词依次走缩短版流程：**S2 拼读拆分 → S3 局部挖空（1 轮）→ S5 整词拼写**。
- 包含哪几个环节由配置项 `RELEARN_STAGES` 决定【默认值：`["S2", "S3", "S5"]`】。
- 完整流程（S1–S6）只在第一次学新词时使用。

### 7.6 学生首页上的复习入口

- 首页显示"今天要复习 N 个词，大约 M 分钟"，点击直接开始。
- 当天的复习列表完成后，显示完成动画；当天不再出现新的复习。

---

## 8. 教师端

### 8.1 老师账号

- 第一版只需支持少量老师账号，通过命令行工具或种子脚本创建（不需要开放注册）。
- 老师用用户名和密码登录。

### 8.2 学生与分组管理【已定，decisions.md #66】

- **没有班级**：老师带的是不同年级的一个个学生，不是一个班。每个学生属于一位老师；可以有多位老师使用系统，每位老师**只能看到自己的学生和分组**。
- **分组（可选）**：老师可以建分组（如"周六小组"），一个学生可以在零个或多个分组里。分组用于筛选学生列表、布置任务时快速选人、筛选数据页。可以新建、重命名、删除分组（删除分组不删除学生）。
- **开通的册**【已定，decisions.md #75】：学生只能看到、学习老师开通的册（一册或几册）。老师在学生列表勾选学生后"开通…册"、在学生详情"开通更多册"、或在教材内容页"开通给学生…"。每次开通和取消都记入 `book_grant_events`。学生还没有在这一册学习、也没有这一册的任务时，老师可以取消开通（误操作）；之后开通一直有效。学生的最后一册不能取消。
- **当前册**：每个学生有一个"当前册"（必须是开通的册），学生首页的单元地图默认打开这一册。老师可以逐个修改或批量"设为某册"（选还没开通的册会同时开通）；学生也可以在"我的书"里切换（很少用，所以不在首页）。当前册在添加学生时就保存下来，所以之后开通别的册不会改变孩子的首页。每次变化都记入 `current_book_events`。
- **学号全局唯一**【已定】：学生只用学号 + 密码登录。添加或导入学生时，如果学号已存在（包括其他老师的学生），要拒绝并提示（不透露其他老师的学生信息）。
- **添加学生**，两种方式（都可以同时选开通的册和分组；第一册为当前册；都不选时开通教材的第一册）：
  1. 手动逐个添加：学号、显示名，密码可以手填，也可以自动生成；
  2. **导入表格**：上传 CSV 文件，列为 `student_number, display_name, password`（password 可留空，留空则自动生成）。导入前显示预览，标出重复的学号或格式错误的行。
- 自动生成的初始密码使用 4–6 位易读的字符组合；添加、导入或重置密码后，可以**下载或打印账号信息表**（每个学生一张小卡片：姓名、学号、密码）。账号信息表属于老师：上一批还在有效期内时，新的账号合并进同一批。
- 学生列表：姓名、学号、开通的册（当前册高亮）、分组、最近活跃；按分组筛选；勾选学生后可以批量"开通…册""设为某册""加入组 / 移出组""布置单元"。
- **重置学生密码**、修改显示名、删除学生（删除前需要确认）。

### 8.3 布置单元任务

- 任务按学生布置：选择单元 → 勾选学生（快捷方式：选中整个分组；选中当前册就是这个单元所在册的学生；全选）→ 设置截止时间（可选）→ 发布。每个学生一条任务。
- 已经布置过这个单元的学生自动跳过（不改原来的截止时间），发布后提示"布置给 N 人，跳过 M 人"。
- 老师可以取消布置给某个学生的单元（学习进度不受影响）。
- 学生首页最上方显示被布置的单元和截止时间。
- 学生可以学习**开通的册里的任何单元**（不锁定）。布置的单元所在的册学生还没开通时，发布时一起开通（对话框里会提示"其中 N 人还没有开通…"）。
- 服务端统一检查：学生的单元目录、单元内容包、内容文件、作答、进度、单词状态、录音都只限开通的册（其他册返回 403/404）。
- **教材内容**页：按册 → 单元浏览每个词（图片、单词、拼读块颜色、中文、读音）和每篇课文（标题、每句的说话人、英文 + 中文、读音），并可以直接"布置给学生…"。

### 8.4 今日任务与数据查看

教师登录默认进入「今日任务」，可按姓名或学号查找、签到、确认推荐或自行布置、查看今日进度、近七天易错词及生成家长日报图片。学生交卷即计为完成，复核状态单列。新单元默认先推荐匹配课文的点读，复习仍使用个人排程。课后短听写默认推荐 5 词，由老师确认布置。规则按教师账号保存，范围与统计口径见[今日任务说明](teacher-today.md)。

**P1（第一版必须有）：**
数据页先选单元（可再按分组筛选），列出**被布置了这个单元、或已经开始学这个单元**的学生：
1. **完成情况**：每个学生的任务（截止时间 / 自己学的）、状态（未开始 / 进行中 / 已完成）、开始和完成时间、学习用时。
2. **单元单词掌握情况**：一张"学生 × 单词"的方格图，每格按单词状态着色（未学 / 学习中 / 已掌握 / 沉睡）。每列底部显示该词在这些学生中的掌握比例，每行末尾显示该学生的掌握比例。
3. **学生详情**：某个学生的当前册和分组（可修改）、开通的册（开通时间和方式、可否取消、每册的进度条、毕业测试成绩）、布置的单元（可取消）、各单元的进度、每个词的状态、最近的学习记录、累计学习用时、复习完成情况，以及跟读录音（按课文和句子列出，可以回放）。
4. **按册的学习情况**【decisions.md #75】：数据页默认"按册"：选一册（可按分组），列出开通了这一册的学生，每人一个进度条 `已掌握 / 全册词数`（按状态分段着色），点进度条打开这个学生这一册的完整单词表（每个词的状态，可筛选）。旁边是最近一次毕业测试的分数。学生首页也有当前册的进度条，点开是自己的单词表。
5. **毕业测试**【decisions.md #75】：老师在"布置任务"页布置：选一册、词数（30–50，默认 40）、学生（只能选开通了这一册的）、截止日期。词从这一册各单元平均抽取（每个单元至少一个，同样拼写只出现一次），所有学生同一组词、同一顺序。孩子听读音（读两遍），看图片和中文，自己打出整个单词（不显示拼写、拼读块和提示），中途可以暂停、换设备接着做；做完才显示分数（百分比）和每个词的对错。拼写按听写规则判定（忽略大小写，空格、撇号必须对）。**只用来测量**：作答记为 `context = book_test`，不改变单词状态和复习安排。老师看每个学生的分数、用时、写错的词（写成了什么），每个单元、每个词的正确率。（第一版是在 App 里打字；听写功能上线后可以加纸笔版。）

6. **纸笔听写**。老师可从已学词中为每名学生选出最多 50 个，预览并布置。学生听音后在纸上作答，提交 1 至 6 张照片。启用识别时，老师确认照片已匿名后可请求生成草稿，核对拼写、中文和词性，补充未识别项，再确认发布。也可直接对照原图复核。只有拼写计分，错词进入重学，并可再布置。未发布时不显示分数。另设独立的自练入口，学生在当前册练习并自己核对，不交卷、不记分。详见[验收范围和限制](qa-2026-12-12-round2.md)及[目标设计](dictation-design.md)。
7. **打印词表**【decisions.md #75】：老师（任何一册）和学生（开通的册）都可以打印：选册、单元，三种版本——完整版（单词按拼读块着色、音标、词性、中文，可选图片和例句）、默写版（看中文写英文）、看英文写中文。在浏览器里打印（A4，也可以存成 PDF）。

**P2（之后再做）：**
4. **常错的拼读规律**：按 grapheme 统计（全部学生或一个分组）的错误率，例如"ea：错误率 45%，常被写成 ee"。
5. **手动布置复习任务**：选择一个单元或一批词，给选中的学生布置一次复习（包括已毕业的词）。

---

## 9. 界面与动效

### 9.1 设计目标【已定】

动画和可视化要多，有趣的动效，设计可爱、精致。初版由 coder 参照下面的参考产品设计，再由产品负责人调整。

### 9.2 参考产品

| 产品 | 参考什么 |
|---|---|
| **Endless Alphabet / Endless Wordplay**（Originator） | 会说话的字母、把词重新拼起来、拼好后播放词义动画；"没有失败、没有压力"的反馈理念。主要参考 S2–S4 |
| **Teach Your Monster to Read** | 把字母组合匹配做成小游戏（气球、跳台）；把不规则词做成可收集的角色。主要参考复习选择题和例外词的呈现 |
| **Duolingo** | 角色对每次作答的即时反应（开心、鼓励）；用 Rive 状态机驱动角色动画；直奔主题、不浪费孩子的时间 |
| **Khan Academy Kids** | 整体视觉风格：鲜明的配色、略带手绘感的线条、温暖的奇想风格；老师端的数据呈现方式 |

**吉祥物必须原创**，不得使用或模仿以上产品的现有角色。

### 9.3 拼读块颜色规则

拼读块的颜色在全应用、所有环节中保持一致，让孩子在视觉上记住拼读规律。颜色以设计 token 的形式定义，由设计初版确定具体色值：

| 类型 | 颜色 token | 示例 |
|---|---|---|
| `consonant` | `--block-consonant` | p、t、m |
| `consonant_digraph` | `--block-digraph` | sh、ch、th |
| `short_vowel` / `long_vowel` | `--block-vowel` | a、e、i |
| `vowel_team` | `--block-vowel-team` | ee、ea、oa |
| `r_controlled` | `--block-r-controlled` | ar、er、or |
| `magic_e` / `silent` | `--block-silent`（半透明） | cake 中的 e |
| `irregular` | `--block-irregular`（特殊纹理或边框） | said 中的 ai |

### 9.4 反馈原则

- 答对：即时的正向动效（吸附、闪光、星星）+ 吉祥物开心的反应。
- 答错：块轻轻晃动、弹回，**不出现红叉、不扣分、不出现"失败"字样**；吉祥物做出鼓励的反应。
- 每次操作都要有即时反馈（动效或声音），延迟不超过 100ms。
- 支持系统的"减少动态效果"设置（`prefers-reduced-motion`）：开启时，用淡入淡出替代大幅度的动画。

### 9.5 奖励

- 第一版：完成一个单元获得星星和一张贴纸；例外词在第一次掌握后变成可收集的"例外词角色"，在收集册里展示。
- 不做排行榜，不做同学之间的比较。

### 9.6 设备与布局

- 目标设备：电脑浏览器（鼠标、键盘）和平板浏览器（触摸）。
- **横屏优先**，支持 1024×768 到 1920×1080；平板竖屏下也要能正常使用。
- 所有可点击和可拖拽的目标**不小于 56×56 px**；拖拽同时支持鼠标和触摸（使用 Pointer Events）。
- 拼写输入使用**应用内自带的字母键盘**，按键大、间距宽；同时也支持电脑的实体键盘输入。
- 浏览器禁止自动播放声音：首页必须有一个"开始"按钮，用这次点击解锁音频。

---

## 10. 技术架构

### 10.1 总体结构

```
┌────────── 开发阶段（本地运行） ──────────┐
│  Python 内容流水线                          │
│  教材单词/课文 → 模型生成 → 自动检查        │
│  → 人工确认重点句 → TTS → 图片 → 内容包     │
└──────────────────┬───────────────────────┘
                   │ 发布
                   ▼
   CDN / 对象存储（内容包、音频、图片、前端静态文件）
                   │  签名 URL
                   ▼
   浏览器：TypeScript 单页应用（学生端 + 教师端）
                   │  HTTPS（仅账号、任务、学习记录）
                   ▼
            Go API 服务  ────  PostgreSQL
```

**核心原则：**
1. 所有学习内容都在开发阶段**离线生成**为静态文件。运行时不调用大模型、不调用 TTS。
2. 运行时，服务端只负责账号、学生分组、任务、作答记录和单词状态。
3. 复习和掌握度的逻辑只在 Go 服务端实现一份。
4. 接口和内容包的结构各有一份唯一约定，所有代码从约定生成。

### 10.2 仓库结构

```
/api/openapi.yaml               接口约定（唯一来源）
/schemas/content.schema.json    内容包结构（由 pipeline 中的 Pydantic 模型导出）
/server/                        Go API 服务
/web/                           TypeScript 前端（学生端 + 教师端）
/pipeline/                      Python 内容流水线
/content/                       生成的内容包（开发用的假数据也放这里）
/docs/decisions.md              开发过程中的决策记录
```

### 10.3 前端

| 用途 | 选择 |
|---|---|
| 语言与框架 | TypeScript（strict 模式）+ React + Vite，单页应用。不使用服务端渲染框架 |
| 角色与互动动画 | Rive（`@rive-app/react-canvas`），用状态机响应答题结果 |
| 装饰动画 | dotLottie（`@lottiefiles/dotlottie-react`） |
| 界面动效与拖拽 | Motion（原 Framer Motion）+ Pointer Events |
| 音频 | Howler.js（预加载、跨浏览器兼容、音频解锁） |
| 样式 | Tailwind CSS + 设计 token（CSS 变量） |
| 状态管理 | Zustand |
| 接口客户端 | 由 `openapi.yaml` 用 openapi-typescript 生成类型，配合 openapi-fetch |
| 数据校验 | Zod：校验内容包和接口返回的数据 |
| 离线 | PWA（vite-plugin-pwa / Workbox）+ IndexedDB |
| 测试 | Vitest（单元测试）、Playwright（端到端测试） |

### 10.4 后端：Go

| 用途 | 选择 |
|---|---|
| 语言 | Go（当前稳定版） |
| 路由 | 标准库 `net/http`（ServeMux 路由）+ chi 中间件 |
| 接口代码 | oapi-codegen：从 `openapi.yaml` 生成服务端接口 |
| 数据库 | PostgreSQL；访问层用 pgx + sqlc（全部参数化查询） |
| 数据库迁移 | goose |
| 密码哈希 | argon2id（`golang.org/x/crypto/argon2`） |
| 日志 | 标准库 `log/slog`，结构化 JSON 日志，**不记录密码、会话令牌等敏感信息** |
| 部署 | 编译为单个二进制，打包为 distroless 容器镜像 |

### 10.5 内容流水线：Python

| 用途 | 选择 |
|---|---|
| 依赖管理 | uv |
| 数据结构 | Pydantic 模型 → 导出 JSON Schema → 前端由此生成 TS 类型 |
| 模型调用 | 通过 API 调用大模型（具体供应商可配置） |
| 发音词典 | CMUdict（用于自动检查拼读拆分） |
| TTS | 【待定】需支持返回词级时间戳（例如 Azure Speech 的 WordBoundary 事件，或 Google TTS 的 SSML mark） |
| 图片 | 【待定】模型生成插画，或使用可商用素材库，或两者结合 |

### 10.6 接口与内容的类型约定流程

1. 修改 `api/openapi.yaml` → 重新生成 Go 服务端接口和 TS 客户端类型；
2. 修改 `pipeline` 中的 Pydantic 模型 → 重新导出 `schemas/content.schema.json` → 重新生成 TS 类型；
3. 在根目录提供 `make generate`（或等价命令）一次性完成所有代码生成；CI 中检查生成的代码是否与约定一致。

### 10.7 数据模型（PostgreSQL）

```sql
teachers (
  id              uuid primary key,
  username        text unique not null,
  password_hash   text not null,
  display_name    text not null,
  created_at      timestamptz not null default now()
);

-- 没有班级（decisions.md #66）：学生属于老师，可以在老师的任意个分组里
students (
  id              uuid primary key,
  teacher_id      uuid not null references teachers(id),
  textbook_id     text not null,
  current_book_id text,                       -- 当前册（开通的册之一）；添加时保存
  student_number  text not null,              -- 未删除的学生中全局唯一，用于登录
  display_name    text not null,
  password_hash   text not null,
  last_active_at  timestamptz,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz                 -- 软删除
);

student_groups (
  id              uuid primary key,
  teacher_id      uuid not null references teachers(id),
  name            text not null,
  created_at      timestamptz not null default now()
);

student_group_members (
  group_id        uuid not null references student_groups(id) on delete cascade,
  student_id      uuid not null references students(id),
  primary key (group_id, student_id)
);

sessions (
  id_hash         bytea primary key,          -- 只存会话令牌的哈希
  user_type       text not null check (user_type in ('teacher','student')),
  user_id         uuid not null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  last_seen_at    timestamptz not null default now()
);

student_assignments (                        -- 每个学生一条
  id              uuid primary key,
  student_id      uuid not null references students(id),
  unit_id         text not null,
  due_at          timestamptz,
  assigned_by     uuid not null references teachers(id),
  created_at      timestamptz not null default now(),
  unique (student_id, unit_id)
);

unit_progress (
  student_id      uuid not null references students(id),
  unit_id         text not null,
  status          text not null check (status in ('not_started','in_progress','completed')),
  position        jsonb,                      -- 当前组、环节、词，用于断点续学
  started_at      timestamptz,
  completed_at    timestamptz,
  time_spent_ms   bigint not null default 0,
  primary key (student_id, unit_id)
);

word_states (
  student_id        uuid not null references students(id),
  word_id           text not null,
  unit_id           text not null,
  has_mastered_once boolean not null default false,   -- 是否曾经无提示答对
  review_stage      int,                              -- null 表示尚未进入复习
  next_review_at    timestamptz,
  needs_relearn     boolean not null default false,
  last_correct_at   timestamptz,
  first_mastered_at timestamptz,
  graduated_at      timestamptz,
  lapse_count       int not null default 0,
  updated_at        timestamptz not null default now(),
  primary key (student_id, word_id)
);
-- 展示用的状态（not_started / learning / mastered / dormant / graduated）由以上字段实时计算

attempts (
  id                uuid primary key,          -- 客户端生成，用于去重（幂等）
  student_id        uuid not null references students(id),
  word_id           text,                      -- 课文活动中可为空
  unit_id           text not null,
  context           text not null check (context in ('learn','group_quiz','unit_quiz','review','relearn')),
  activity          text not null,             -- S2_tap / S3_blank / S4_assemble / S5_spell / S6_discriminate / FLASHCARD_self / MC_listen_spelling / MC_meaning_word / MC_word_meaning / T1_find / T4_order / T4_cloze / T4_roleplay
  correct           boolean not null,
  hints_used        int not null default 0,
  error_block_index int,
  error_grapheme    text,
  answer            text,
  response_ms       int,
  client_ts         timestamptz not null,
  server_ts         timestamptz not null default now()
);

recordings (
  id                uuid primary key,          -- 客户端生成，用于去重
  student_id        uuid not null references students(id),
  unit_id           text not null,
  text_id           text not null,
  sentence_id       text not null,
  activity          text not null check (activity in ('T3_readalong','T4_roleplay')),
  storage_key       text not null,             -- 对象存储中的路径（私有，不公开访问）
  duration_ms       int,
  client_ts         timestamptz not null,
  server_ts         timestamptz not null default now()
);

create index on attempts (student_id, word_id, client_ts);
create index on recordings (student_id, unit_id);
create index on attempts (student_id, unit_id);
create index on word_states (student_id, next_review_at);
create index on word_states (unit_id);

-- 开通的册与历史（decisions.md #75；完整定义见 server/db/migrations/00005_book_access.sql）
book_grants (student_id, book_id, granted_by, granted_at, source teacher|assignment|migration, assignment_id)  -- 当前的开通
book_grant_events (student_id, book_id, action grant|undo, source, teacher_id, created_at)               -- 只追加
current_book_events (student_id, from_book_id, to_book_id, changed_by teacher|student|system, teacher_id, created_at)
data_backfills (name, done_at, detail)        -- 只运行一次的数据任务（已有学生的开通）
book_tests (id, teacher_id, textbook_id, book_id, word_ids[], unit_ids[], requested_size, content_version, due_at)
book_test_takers (test_id, student_id, position, started_at, completed_at, correct_count, total_count, time_spent_ms)
-- attempts.context 增加 book_test，attempts.book_test_id 指向测试
```

### 10.8 接口列表（以 `openapi.yaml` 为准）

所有接口前缀 `/api/v1`。

**认证**
- `POST /auth/teacher/login`：用户名 + 密码
- `POST /auth/student/login`：学号 + 密码
- `POST /auth/logout`
- `GET  /auth/me`：当前用户信息

**内容**
- `GET /content/units`：单元目录（学生：自己的教材；老师：`?textbookId=` 或默认教材）
- `GET /content/units/{unitId}/manifest`：返回内容包的签名 URL（有时效）

**学生**
- `GET  /me/home`：首页数据（被布置的任务、今日复习数量和预计时长、单元进度、当前册）
- `GET  /me/review/today`：今日复习列表（服务端按 7.3 生成）
- `GET  /me/relearn`：需要重新学习的词
- `POST /me/attempts:batch`：批量上传作答记录；返回受影响词的最新状态
- `PUT  /me/units/{unitId}/progress`：保存学习进度（断点续学）
- `GET  /me/word-states?unitId=`：某单元每个词的状态
- `POST /me/recordings:upload-url`：申请跟读录音的上传地址（有时效的签名 URL），上传完成后调用下一个接口登记
- `POST /me/recordings`：登记一条录音的元数据

**老师**
（只能访问自己的学生和分组，其他老师的返回 404）
- `GET  /students?groupId=`，`POST /students`：学生列表 / 手动添加学生（可带当前册、分组）
- `POST /students:import`：导入 CSV（先返回预览，确认后再写入；可带当前册、分组）
- `GET  /students:credentials?batchId=`：导出账号信息表（仅返回新生成或刚重置的密码）
- `POST /students:setBook`：批量设置当前册（没开通的同时开通）
- `POST /students:grantBooks`，`DELETE /students/{studentId}/books/{bookId}`：开通 / 取消开通（decisions.md #75）
- `GET /books/{bookId}/progress`，`GET /students/{studentId}/books/{bookId}/word-states`：按册的学习情况、单词表
- `GET/POST /book-tests`，`GET /book-tests/{testId}`：毕业测试
- `PUT /me/current-book`，`GET /me/books/{bookId}/word-states`，`GET /me/book-tests/{testId}`，`POST /me/book-tests/{testId}/answers`，`POST /me/book-tests/{testId}/complete`：学生切换当前册、单词表、毕业测试
- `POST /students/{studentId}/reset-password`
- `PATCH /students/{studentId}`（显示名、当前册、分组），`DELETE /students/{studentId}`
- `GET  /groups`，`POST /groups`，`PATCH /groups/{groupId}`，`DELETE /groups/{groupId}`，`POST /groups/{groupId}/members`
- `GET  /assignments`：按单元汇总的布置情况；`POST /assignments`：把一个单元布置给选中的学生（返回新建 / 跳过人数）
- `DELETE /students/{studentId}/assignments/{unitId}`：取消布置
- `GET  /units/{unitId}/dashboard?groupId=`：被布置或已开始的学生的完成情况 + 学生 × 单词状态方格图数据
- `GET  /students/{studentId}/progress`：学生详情
- `GET  /students/{studentId}/recordings?unitId=`：学生的跟读录音列表，每条带有时效的播放 URL

**密码的处理**：密码以哈希形式存储，服务端不保存明文。账号信息表只能在生成或重置密码的当下导出；之后老师只能重置，不能查看原密码。

### 10.9 安全

**认证与会话**
- 密码使用 argon2id 哈希。
- 会话：服务端会话表 + `HttpOnly`、`Secure`、`SameSite=Lax` 的 Cookie。**不使用存放在 localStorage 中的 JWT。**数据库只存会话令牌的哈希。
- 会话有过期时间：学生 `SESSION_TTL_STUDENT`【默认值：30 天，便于孩子在固定设备上免登录】，老师 `SESSION_TTL_TEACHER`【默认值：7 天】；支持在服务端撤销。
- 修改数据的请求需要 CSRF 防护（SameSite Cookie + CSRF token 或自定义请求头校验）。
- 登录限速：按 IP 和按账号分别限速；连续失败 `LOGIN_MAX_FAILURES`【默认值：10】次后锁定 `LOGIN_LOCKOUT_MINUTES`【默认值：15】分钟。学生密码很简单，这一项必须实现。
- 老师密码最少 10 位。

**权限隔离**
- 所有数据访问都按归属限定范围：学生只能读写自己的数据；老师只能访问自己的学生和分组。
- 权限检查统一在服务端中间件和 SQL 条件中实现，**不依赖前端**。
- 必须为权限隔离编写专门的测试（见 10.10）。

**传输与浏览器**
- 全站 HTTPS，开启 HSTS。
- 严格的内容安全策略（CSP）：禁止内联脚本；因 Rive 使用 WebAssembly，需允许 `'wasm-unsafe-eval'`。
- CORS 只允许本站域名。
- 设置标准安全响应头（`X-Content-Type-Options`、`Referrer-Policy`、`frame-ancestors` 等）。

**输入校验**
- 所有接口输入按 OpenAPI 定义校验；CSV 导入限制文件大小和行数，逐行校验格式。
- 作答记录批量上传限制每批条数（`ATTEMPTS_BATCH_MAX`【默认值：200】），并校验 `word_id` 属于该学生可访问的单元。

**学习数据**
- 完整保留学习过程数据：所有作答记录、学习进度、跟读录音。
- 数据库和对象存储开启加密存储；数据库定期自动备份。
- 录音文件存放在私有的对象存储中，只能通过有时效的签名 URL 访问，且只有该学生本人和他的老师可以获取。

**内容包访问**
- 内容包和资源文件放在对象存储中，不公开访问；通过 Go 服务签发的有时效签名 URL（或签名 Cookie）访问，只有登录用户能获取。

**密钥**
- 大模型、TTS 等 API 密钥只在开发阶段的内容流水线中使用，**不进入前端代码，也不部署到线上服务**。
- 所有密钥通过环境变量或密钥管理服务提供，不得提交到仓库；仓库中提供 `.env.example`。

### 10.10 测试要求

1. **复习与掌握度纯函数**（Go 单元测试，必须完整覆盖）：
   - 首次学习后进入复习；S5 无提示答对 → 已掌握；用提示 → 学习中；
   - 每个复习阶段答对后的下次复习时间；推迟复习时的顺延；
   - 答错 → `needs_relearn`；重新学习完成后按 `LAPSE_POLICY` 处理；
   - 最后一个阶段答对 → 毕业；
   - 沉睡的判定（包括 `DORMANT_GRACE_DAYS` 的边界）；
   - 每日复习列表的排序和截断；
   - 时区：按学生所在时区计算"今天"（配置项 `APP_TIMEZONE`【默认值：America/New_York】）。
2. **权限隔离测试**：学生 A 不能读写学生 B 的数据；老师甲不能访问老师乙的学生、分组和任务；未登录用户不能访问任何业务接口或内容包。
3. **作答记录去重**：同一批记录重复上传时，不产生重复数据，单词状态也不会被重复更新。
4. **端到端测试**（Playwright，平板和电脑两种视口）：学生登录 → 学完一个假数据单元 → 次日（模拟时间）完成复习 → 老师端看到正确的数据。
5. **内容包检查**：每个内容包都通过 JSON Schema 校验和第 11 节的自动检查。

### 10.11 性能

- 静态资源的文件名带内容哈希，设置永久缓存（`Cache-Control: public, max-age=31536000, immutable`）。
- 进入一个单元时，在后台预加载该单元的全部音频和图片；学习过程中不再出现加载等待。
- 图片使用 WebP，音频使用压缩格式；动画使用 Rive / dotLottie 矢量格式，不使用视频。
- 作答记录先写入 IndexedDB，按批（`ATTEMPTS_FLUSH_COUNT`【默认值：20】条，或每个环节结束、页面隐藏时）上传。每条记录带客户端生成的 UUID，服务端按 UUID 去重。
- 前端可以先乐观地更新界面；单词状态以服务端返回的结果为准。
- 首屏性能目标：在普通平板上，首页可交互时间 < 2 秒（已缓存时 < 1 秒）；交互反馈延迟 < 100ms；动画保持 60fps。

### 10.12 离线

- 已加载过的单元内容包和前端资源由 Service Worker 缓存，网络断开时仍可继续学习。
- 离线期间的作答记录保存在 IndexedDB，网络恢复后自动上传。
- 今日复习列表在联网时获取并缓存；离线时使用缓存的列表。
- 离线时不能登录、不能获取新单元，界面上要给出友好的提示。

### 10.13 部署与存储【已定，decisions.md #67】

- 对象存储：阿里云 OSS，两个私有 bucket：`content`（内容包、图片、音频；文件名带内容哈希，只增不改）和 `recordings`（跟读录音，保存 90 天后自动删除）。
- 内容只对已登录用户开放：`/content/<path>` 校验会话后 302 跳转到短时有效的 OSS 签名地址；Service Worker 按 `/content/<path>` 缓存。之后可以在 OSS 前加带 URL 鉴权的 CDN，客户端不用改。
- 发布内容与发布程序分开：`vbadmin publish-content <目录>` 只上传新文件，最后上传教材索引，API 重新加载目录。
- Go 服务：一台小型云服务器（测试环境为 kookat）；PostgreSQL：开启自动备份。
- 开发和端到端测试使用本地磁盘存储（同一个接口）。
- 提供 `docker-compose.yml`，可以在本地一键启动 Go 服务 + PostgreSQL + 前端开发服务器。

---

## 11. 内容生产流水线

### 11.1 输入

- 每个单元一个原始文件（JSON 或 CSV），包含：单词列表（单词、中文意思、词性）、课文列表（类型、标题、说话人、句子）。
- 原始文件放在 `pipeline/input/<textbook>/<book>/<unit>.json`。

### 11.2 处理步骤

1. **导入与规范化**：读取原始文件，统一格式，为每个词和每个句子生成稳定的 ID。
2. **模型生成**（对每个词）：拼读拆分（grapheme、phoneme、type）、例外词标记和不规则块、词素拆分、默认挖空顺序、每个块的干扰选项、复习用的拼写干扰项、易混词。
3. **模型生成**（对每篇课文）：每句的中文翻译、目标词匹配（课文中出现的单元单词，包括 -s、-ing 等变形）、**重点句候选**及其讲解（意群拆分、句型、替换词、中文说明）。
4. **自动检查**（见 11.4）：不通过的条目自动重新生成，最多 `MAX_REGENERATE` 次【默认值：3】；仍不通过的条目写入问题报告。
5. **人工确认重点句**（见 11.3）。
6. **TTS**：生成单词读音、课文逐句读音（含词级时间戳）、重点句替换后的新句子读音；音素音频库只生成一次。
7. **图片**：为每个可以图示的词生成或匹配插图；无法图示的抽象词标记 `imageless = true`。
8. **打包**：输出内容包 JSON（文件名带内容哈希）和资源文件，用 JSON Schema 校验后写入 `/content/`。

整条流水线可以按单元单独运行，也可以对整册运行；已经生成且输入没有变化的条目不重复生成（按输入内容的哈希缓存）。

### 11.3 重点句的人工确认【已定】

- 流水线把每篇课文的重点句候选（附讲解）输出到 `pipeline/review/<unit>.keysentences.yaml`，每条带 `confirmed: false`。
- 产品负责人在文件中把要保留的句子改为 `confirmed: true`，也可以直接修改讲解内容。
- 打包时只使用 `confirmed: true` 的句子；如果某篇课文还没有任何确认的重点句，打包时给出警告。

### 11.4 自动检查规则

1. **拼读拆分完整性**：所有拼读块的 grapheme 依次拼接，必须与原词完全一致。
2. **读音一致性**：所有块的 phoneme 依次拼接，与 CMUdict 中该词的发音比对（允许常见的变体）；不一致的标为可疑。
3. **类型合法**：`type` 必须是合法的枚举值；`irregularBlockIndexes` 中的下标必须存在。
4. **干扰项合法**：拼写干扰项不得等于正确拼写，也不得重复；意思干扰项必须引用已存在的词 ID。
5. **课文一致性**：`targetWordIds` 中的词必须在句子中真实出现；`wordTimings` 中的 token 依次拼接后应与句子文本一致（忽略标点）。
6. **模型复查**：用另一次模型调用复查拼读拆分和中文翻译，标出可疑条目。
7. 所有可疑和不通过的条目汇总到 `pipeline/review/<unit>.issues.md`，供开发阶段查看。

---

## 12. 学生端页面

1. **登录页**：学号 + 密码。按钮和输入框要大；登录失败时用孩子能看懂的中文提示。
2. **开始页**：一个大的"开始"按钮（同时解锁音频），吉祥物欢迎动画。
3. **首页**：
   - 今日复习卡片："今天要复习 N 个词，大约 M 分钟"；
   - 老师布置的单元（显示截止时间）；
   - 单元地图：开通的册中按教材顺序排列的单元，显示每个单元的进度和星星；上方是当前册的进度条（点开是单词表）；
   - 老师布置的毕业测试；
   - 收集册入口（贴纸、例外词角色）。
4. **单元学习页**：顶部显示当前进度（第几组、第几个环节），主体是当前环节的交互区。
5. **复习页**：快速选择题，连击计数，结束后进入"再学一次"。
6. **单元完成页**：完成动画、星星、贴纸。
7. **收集册**。
8. **我的书**（侧栏进入）：开通的册，每册一个进度条，可以设为当前、看单词表、打印词表（decisions.md #75）。
9. **毕业测试页**：听读音、看图和中文，打出单词；做完显示百分比和每个词的对错。

## 13. 教师端页面

1. 登录页
导航：学生 | 布置任务 | 教材内容 | 数据（没有班级，decisions.md #66）

2. 学生：学生列表（分组筛选、新建 / 重命名 / 删除分组、勾选后批量设为某册 / 加入或移出分组 / 布置单元；添加、导入、重置密码、打印账号信息表）
3. 布置任务：按单元汇总的布置情况；布置单元（选单元、勾选学生、截止时间）
4. 教材内容：按册 → 单元预览单词和课文，可直接布置
5. 数据：选单元（+ 分组）→ 被布置或已开始的学生的完成情况；"学生 × 单词"状态方格图
6. 学生详情：当前册、分组、开通的册、布置的单元，学习数据
7. 毕业测试结果（布置任务页进入）；打印词表（教材内容、数据页进入）

教师端以清晰为主，不需要学生端那样的大量动效，但视觉风格要保持一致。

---

## 14. 可配置参数

| 参数 | 默认值 | 说明 |
|---|---|---|
| `GROUP_SIZE` | 5 | 学习流程中每组的词数 |
| `BLANK_ROUNDS` | 2 | S3 挖空的轮数 |
| `PERSONAL_BLANK_THRESHOLD` | 0.3 | 个人化挖空的错误率阈值 |
| `PERSONAL_BLANK_MIN_ATTEMPTS` | 5 | 个人化挖空需要的最少作答次数 |
| `ASSEMBLE_EXTRA_BLOCKS` | 1 | S4 拼接中额外的干扰块数 |
| `REVIEW_GAPS_DAYS` | [1, 2, 4, 7, 16, 30] | 复习间隔 |
| `LAPSE_POLICY` | reset | 复习答错并重新学习后的阶段处理：reset / step_back |
| `DORMANT_GRACE_DAYS` | 1 | 复习过期多久后视为沉睡 |
| `DAILY_REVIEW_MINUTES` | 5 | 每日复习的时间上限 |
| `AVG_SECONDS_PER_REVIEW_QUESTION` | 4 | 用于把时间上限换算成题数 |
| `RELEARN_STAGES` | ["S2", "S3", "S5"] | 缩短版重新学习包含的环节 |
| `APP_TIMEZONE` | America/New_York | 计算"今天"时使用的时区 |
| `SESSION_TTL_STUDENT` | 30 天 | 学生会话有效期 |
| `SESSION_TTL_TEACHER` | 7 天 | 老师会话有效期 |
| `LOGIN_MAX_FAILURES` | 10 | 登录失败锁定阈值 |
| `LOGIN_LOCKOUT_MINUTES` | 15 | 锁定时长 |
| `ATTEMPTS_BATCH_MAX` | 200 | 每批作答记录的最大条数 |
| `ATTEMPTS_FLUSH_COUNT` | 20 | 前端攒多少条作答记录上传一次 |
| `MAX_REGENERATE` | 3 | 内容流水线中自动重新生成的最大次数 |

服务端参数放在服务端配置中；学习流程中前端需要用到的参数（如 `GROUP_SIZE`、`BLANK_ROUNDS`）由服务端在 `/me/home` 中下发，不在前端硬编码。

---

## 15. 开发里程碑

每个里程碑结束时，都要满足对应的验收标准，并更新 `docs/decisions.md`。

**M0 项目骨架与约定**
- 建立仓库结构、`docker-compose.yml`、`make generate`；
- 写出 `openapi.yaml` 初版和内容包 Pydantic 模型，导出 JSON Schema，生成 Go / TS 代码；
- 手写一个完整的假数据单元内容包（按 3.2 的覆盖要求）。
- 验收：一条命令启动本地环境；假数据内容包通过 Schema 校验。

**M1 单词学习流程（前端，使用假数据，暂不接后端）**
- 实现 S1–S6、三个部分的推进方式（4.1）、组末小测（4.8）、单元综合小测（4.9）、跳过规则、断点续学（先存本地）；
- 应用内字母键盘、拖拽（鼠标 + 触摸）、音频播放与解锁；
- 拼读块颜色规则和基础动效（可先用简单动画占位，后续替换为 Rive）。
- 验收：在电脑和平板上都能顺利学完假数据单元的所有词。

**M2 后端基础**
- 老师和学生登录、会话、限速、CSRF；
- 学生与分组（手动添加 + CSV 导入 + 账号信息表）、任务；
- 作答记录批量上传与去重、单词状态纯函数、学习进度保存；
- 权限隔离测试。
- 验收：前端接入后端，作答数据正确写入，状态计算的单元测试全部通过。

**M3 复习系统**
- 每日复习列表、三种选择题、"再学一次"缩短版流程、毕业、沉睡与唤醒。
- 验收：通过模拟时间的测试，复习排期、截断、顺延、毕业都符合第 7 节的规则。

**M4 课文学习**
- T1–T4：圈词与找词、重点句讲解（含替换动画）、听读与跟读（录音上传保存）、三种互动练习；单元完成判定。
- 验收：在假数据单元上完整走完课文学习。

**M5 教师端**
- 任务完成情况、学生 × 单词状态方格图、学生详情。
- 验收：老师端显示的数据与数据库中的作答记录一致。

**M6 内容流水线**
- 实现第 11 节的全部步骤，接入 TTS 和图片生成，跑通至少一个真实（或开源）单元。
- 验收：流水线输出的内容包通过全部自动检查，可以直接在应用中使用。

**M7 打磨与加固**
- 用 Rive 实现吉祥物和主要互动动画；收集册与奖励；
- PWA 离线、预加载、性能优化；
- 安全响应头、CSP、签名 URL；
- Playwright 端到端测试。
- 验收：满足第 10.9、10.11、10.12 节的要求；端到端测试全部通过。

---

## 16. 待定事项

| 事项 | 当前处理方式 |
|---|---|
| 使用哪个版本的教材 | 开发阶段用开源数据或假数据；代码不依赖具体教材 |
| 开源单词表和课文的来源 | 待查找 |
| TTS 服务商 | 先抽象成接口，开发阶段可用任一支持词级时间戳的服务 |
| 图片来源 | 先用占位图；流水线中把图片步骤抽象成接口 |
| 视觉风格与吉祥物 | coder 按第 9 节出初版，再由产品负责人调整 |
| 毕业之后的复习 | 第一版：毕业后不再自动复习，老师可手动布置（P2） |
| 服务器部署地区 | 根据测试结果再定 |

---

## 17. 总体验收标准

1. 老师可以导入学生、分组、设置当前册、打印账号信息、给学生布置单元任务。
2. 学生可以用学号和密码登录，在电脑和平板上学完一个单元的单词和课文。
3. 学完后，系统按第 7 节的规则自动安排复习；每日复习有上限，积压会分摊；答错的词进入缩短版重新学习。
4. 每个词的状态按第 6 节的规则变化，老师在方格图中能看到每个学生每个词的状态。
5. 所有作答都有原始记录，记录不重复、不丢失（包括离线期间的作答）。
6. 安全要求（10.9）和测试要求（10.10）全部满足。
7. 换成另一个教材单元时，只需运行内容流水线生成新的内容包，不修改任何应用代码。

