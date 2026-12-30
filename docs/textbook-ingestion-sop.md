# 教材入库与点读 SOP

适用于获授权用于学生学习的英语教材扫描件。每一册交付一套可追溯的词汇与课文内容包、一套点读数据和一份验收记录。三年级上册试跑见末节。

## 1. 登记册次和页码

- 以封面、版权页和目录核对出版社、系列、年级、学期、版本、ISBN、单元范围和附录范围。扫描件换版或换页时生成新的来源指纹。原 PDF 保存在授权工作区。
- 记录 PDF 的 SHA-256、PDF 页序号和印刷页码。PDF 页从 1 开始计数。封面、目录、版权页和插页通常需要单独标记。各扫描件检查全册页码顺序、跨页故事、重页和漏页。页差固定时用 `printedPageOffset`，页差变化时用 `printedToPdfPage` 写完整的印刷页到 PDF 页映射。
- 为每个印刷页标注单元、栏目和用途。阅读顺序按版面、气泡指向和故事分格人工指定。把每个栏目归为可点读、活动说明、练习、歌曲或附录。活动题的空白、待填答案、漏印或难辨文字都记录在验收表。

## 2. 渲染、OCR 和校对区域

- 渲染一套方向统一且保留完整页边的母图。试跑以 160 dpi 渲染，约 1323 × 1871 像素。歪斜、对页或裁切问题在 OCR 前处理，校对完成后保持同一画布。
- 提取英文和中文 OCR 初稿，保留原字符串、置信度、行框和英文词框。给人工读稿保留扫描图。特别检查双栏错序、彩色字、手写体、撇号、问号、断行、跨气泡的同一说话人和扫描导致的字母数字混淆。
- 一个点读片段可以是一句、一个连续气泡、一个短段或图旁标签。用有顺序的多个行框表示跨行片段，保留行间空隙。单词圈画使用与校对文本对应的词框。检查纠正 OCR 后的词框。无法对应的片段仍可整句点读，保留待复核标记。
- 每个框使用归一化的 `[x, y, width, height]`，原点在图像左上。坐标来自最终裁切和旋转后的母图。网页把框放在跟随图片实际宽高的容器里。避免使用会裁切图片的显示样式。
- 每次验收同时看原图、压缩图、选中框和放大后的字。先核对栏目内的全部可点读内容，再用窄屏验证换行、相邻气泡和点按位置。

## 3. 建立单元词库

- 逐条录入教材的「单元词汇表」。保留编排顺序、原书拼写、大小写、英式拼写、空格、撇号、中文释义和印刷页引用。用字母词汇表和正文初见页复核。独立记录出版社注明的学习要求。复习单元沿用已有单元词，只有出版社给出新增词表时才新增词条。
- 同形词按单元和教材义项建档。比如水果义的 `orange` 和颜色义的 `orange` 要分别关联各自的音频、语境和图片。词性按词条义项记录。句中词性与词表义项有差异时，在该语境留说明。
- 直接采用教材释义。课文简译、教学义项、拼读规则和语法提醒写在各自字段并注明来源。书中一个音标只标注短语的一部分时，注明标音范围。保留书中音标和教学用发音两列。
- 按现有 `Word.phonics` 和 `Word.readingChunks` 编写拼读块与读音分段。验证两种分段都能拼回原词。遇到可复用且意义明确的词内成分，如 `father` in `grandfather`，记录对应 `wordParts`、意义和发音。句中习惯表达放入语义短语标注，保留中文短语义和音频。
- 词卡、拼读、选项和测验只用与本义项匹配的项目原创插画。没有合适插图时设 `image=null`、`imageless=true`。禁止从教材裁图补词卡，包括抽象词和词内成分。教材原图只进入点读原页，人物对话使用首字母头像。
- 从语法附录、常用表达和已校对原句中挑选少量与该词紧密相关的记忆提示。优先覆盖不规则词形、特殊用法或容易误用的形式，例如 `fish` 的复数、`me` 的宾格和 `o'clock` 的整点用法。一条提示绑定一处可跳转的教材例句，并区分出版社条目与编辑说明。

## 4. 建立真实课文和关联

- 录入 Let's talk、Let's learn、Start to read、Reading time 等栏目中的真实对话和短文，保留作者的措辞、版面阅读顺序和人物。不清楚名字时用角色描述。复习、吟诵和常用表达保留原有栏目身份。
- 关联使用同单元的词条 ID。计算词跨度时检查上下文中的词义，先匹配最长的短语，保留原文词形与范围。人工核对屈折、同形异义和否定形式。比如 `red panda` 对应一个固定短语，`panda` 在那处不单独圈画。
- 每个词至少指定一个经过校对的原书语境。优先选清晰的对话或短文，再选原书词图标签。找不到可用出处时在验收记录登记。词卡显示出处并可跳到原句。附录表达可用于解释或复核。
- 挑选重点句，保存原文短语顺序、中文解读和必要的句型提示。句型替换练习另行审定并录制。点读数据保留长句的多个框，语义短语音频可单独播放。
- 从首页按单元推送点读。自由翻书保留可收起的单元目录，任务内隐藏目录。点原页文字统一播放所在气泡或短段。整框播放结束后邀请跟读，卡片下方按出现顺序列出去重后的重点词。点词只播放该词，保留跟读状态。点空白收卡。该页跟读完成才进入下一页，所有任务页完成后结束本单元点读。进度按学生和单元同步，不改动拼写进度。静音不算跟读，麦克风不可用时由学生自行跟读确认。

## 5. 生成媒体与打包

- 审定口音、语速、角色读法和专名读音后再定稿语音。为单词、可朗读的拼读分段、词内可复用成分、整句和重点词组生成可缓存的 MP3。单分段词可共享整词文件。允许引擎单独提供弱读、重音和专名词典。逐条自动验证音频时长和可解码性，复听专名、异常词和最短片段。
- 按原稿中的同一说话人、同一气泡录制整段，包括开头的 Hi 或 Hello。24 词以内的短段整体播放，较长的阅读材料按句播放，简短感叹语和问候语随相邻句一起读。保留原来的分句 ID 与单词框，首句的 turn 字段记录整框音频、行框及合并句数。完成时一次提交该框内所有分句的进度，旧记录可以续读。正文与语块采用项目豆包 Seed TTS 3.0，角色固定映射见 `reading_voices.py`。单词和拼读使用 Kokoro，练习中可用的单音素采用授权录音。禁止发布本地试跑的 eSpeak、say 或系统朗读。
- 图片按比例压缩成 WebP，长宽记录在 manifest。试跑页图最大宽度 1320 像素，词卡图沿用现有 512 像素流程。对高字密度、低对比度的页面调高质量并检查移动端放大。
- 继续用现有 `ContentPack` 的 `words`、`texts`、`Sentence.targetWordIds`、`Word.exampleSentenceId` 和词内分段。扫描版面、词框、来源页、语境用法与语法提醒走 `reader.json`。两份数据用同一组词、课文和句段 ID。修订后记录打包版本，更换正式已发布的 ID 前核对进度映射。

| 文件 | 内容 |
| --- | --- |
| `work/pages/p-NN.png` | 母图，编号为 PDF 页 |
| `work/ocr-pages/p-NN.json` | 原始 OCR、行框、英文词框 |
| `editorial/book.json` | 版本、页码映射、目录、附录、各单元预期词数 |
| `editorial/vocabulary.tsv` | 按单元分节。每条为附录页、初见页、原拼写、教材音标、原释义、词性，以竖线分隔 |
| `editorial/readings.tsv` | 按单元、印刷页、类型、栏目分节。每条为坐标定位、人物、校对英文、中文、可选重点短语，以竖线分隔 |
| `editorial/figures.tsv` | 单元、词、`art`、原创插图文件名、图意。旧的页码裁切记录不进入词卡 |
| `editorial/release.json` | 上线时采用的分句译文、听力填空坐标、配图、单词读音校订和兼容旧版的单元 ID |
| `editorial/word-parts.tsv` | 单元、词、审核通过的词内成分。只有语义和读音都吻合的成分才显示复用的释义和图 |
| `editorial/form-audio.tsv` | 单元、词、变形拼写、中文标签、教材音标、印刷页、可选的 eSpeak 读音 IPA |
| `editorial/grammar.tsv` | 单元、词、说明、印刷页、可定位的教材例句片段 |
| `editorial/usage.tsv` | 可选。单元、印刷页、词、匹配到的词面形式、例句用法 |
| `editorial/target-overrides.tsv` | 可选。单元、印刷页、定位符、词、跳过指令或校对后的词框 |
| `editorial/forms.tsv` | 可选。单元、词表原形、课文实际词形。每行一个已核对词形，例如 `u2\|run\|ran` |
| `editorial/glossary-only.tsv` | 可选。单元和词。用于经核查无法从本单元正文定位的词，另在原词汇表页标出独立标签 |
| `editorial/mandarin.tsv` | 可选。原拼写与汉字，用于 eSpeak 读出中文专名 |
| `editorial/speech-aliases.tsv` | 可选。对全部朗读片段生效的读音修正，如 PE 的字母读音 |
| `editorial/speech-overrides.tsv` | 可选。原句全文与只供语音引擎使用的脚本，例如过去式 read 的上下文发音 |
| `editorial/word-audio.tsv` | 可选。单元、词、指定 IPA，解决孤立词的多音问题 |
| `reader/content/<edition>/index.json` | 现有服务可读取的教材目录与六个标准内容包 |
| `reader/reader.json` | 点读册、扫描页、栏目、坐标和词卡侧车数据 |
| `verification.json` | 按单元的词、语境、带框词例、媒体资产统计 |

`readings.tsv` 每条保留五列，即使末列为空。可加第六列记录原文疑点。定位 `5,6` 使用两条行框，`14.2:4` 使用第 14 行从第 2 到第 4 个识别词的框。行和词从 1 开始编号。OCR 漏字或合并的词与词组标签可用 `@x,y,width,height` 指定人工框，英文列写原文。英文列留空表示使用 OCR 字符串。用 `en=zh` 写每个重点短语，两个短语间用英文分号分隔，短语合并后须与校对英文逐字一致。词表中的 `red=red` 表示音标属于短语里的 `red`。

编辑制作的词图放在 `editorial/art/`。在 `figures.tsv` 的页码列写 `art`，裁切框列写文件名。词图沿用 512 像素 WebP 打包。词形的点读音频写入应用内容包的 `formPronunciations`。对于拼写相同而发音不同的词形，在最后一列指定读音，例如过去式 `read` 的 `rɛd`。

## 6. 验收与服务接入

- 词表逐项核对教材页，并以目录中的记录核对各单元条数。每个词核对中译、词性、拼写、拼读、图意、音频和出处。每个关联回到原句再次确认义项。把异常、编辑和复核人写进交付记录。
- 运行打包校验和点读资源校验。检查盒子范围、页码、ID、反向链接、图片格式、音频解码和单元覆盖。用真实浏览器逐次验证切换单元、原页点按不同词是否播同一段、播完后点下方单词、听读中断、静音、拒绝麦克风权限、完成和刷新后的状态。
- 只向获授权的同学和教师提供教材程序资产。现有 Go 服务通过 `/content/<textbook>/preview/<book>/…` 按册授权，签名读取私有 OSS。长缓存用于带哈希的对象，短缓存或重验证用于目录。先上传不可变媒体，再原子切换目录，保留上一版引用以便回滚。对私有 CDN 缓存、续签、音频 Range、登出和权限回收按目标环境复核。
- 本地试跑目录是可直读的工作区成果。用 loopback 查看。标准内容包可用本机现有 `CONTENT_DIR` 配置读取。现有生产课堂的资源目录、学生权限、任务存储和点读路由接入留到发布流程。

## 三年级上册试跑

试跑采用 PEP《英语》三年级上册 2024 年 7 月第 1 版、2026 年 7 月第 3 次印刷，ISBN 978-7-107-38250-5。六个教学单元共 108 条教材词。复习单元整理为点读栏目。试用教材已有的发音标注与词卡插图作为教学资源复用，原书词形与释义重新逐条录入。语法提醒依据正文和 Appendix 5「常用表达法」另写，共九条。整册扫描均做了 OCR。可点读数据覆盖选定的教学栏目、复习段落和全部常用表达。练习说明、字母表和歌曲保留在扫描与 OCR 层。

下面命令在仓库根目录执行。依赖 `pdftoppm`、macOS Swift/Vision、eSpeak NG、FFmpeg、FFprobe 和现有 pipeline Python 环境。当前 Mac 的隔离会话需要本机授权才能调用 Vision。有人审过的 OCR 和编辑本可复用，无需每次重跑。

```bash
book_root=data/textbook-pilot
mkdir -p "$book_root/work/pages"
pdftoppm -r 160 -png resources/人教3上.pdf "$book_root/work/pages/p"
swiftc -O pipeline/textbooks/ocr.swift -o "$book_root/work/ocr"
"$book_root/work/ocr" "$book_root/work/ocr-pages" "$book_root"/work/pages/*.png

pipeline/.venv/bin/python -m vocab_pipeline.textbook inspect \
  "$book_root/work/ocr-pages" 4 9 --offset 5
pipeline/.venv/bin/python -m vocab_pipeline.textbook build \
  --pdf resources/人教3上.pdf --work "$book_root/work" \
  --editorial "$book_root/editorial" --output "$book_root/reader" \
  --phonics pipeline/input/pep/test/phonics.tsv --art pipeline/input/pep/test/images
pipeline/.venv/bin/python -m vocab_pipeline.textbook verify "$book_root/reader" --decode-audio
```

## 正式配音和分句

保留初审版目录。用初审版和同一版编辑资料生成单独的正式目录，避免重复拆句。先检查 `reading_voices.py` 的角色表，给同一段对话中的不同角色分配不同音色，别名沿用原音色。发布检查会拒绝未审定角色、音色冲突和未替换的试跑语音。用项目语音服务补录时加 `--synthesize`，已有完整缓存时可省略。更换音色后重新生成语音时间轴，核对单元和点读片段 ID 顺序，确保学生可以续读。

```bash
pipeline/.venv/bin/python -m vocab_pipeline.reader_release \
  "$book_root/reader" "$book_root/production-reader" \
  --editorial "$book_root/editorial" --synthesize
pipeline/.venv/bin/python -m vocab_pipeline.textbook verify \
  "$book_root/production-reader" --decode-audio
```

合并多册时，以添加这些书前的内容目录为基线。把每册正式目录依次传给 `vocab_pipeline.stage_textbooks --base <原练习目录> --output <新暂存目录>`。核对新目录中 `content` 的单元编号、词数和原有作业，并检查 `preview` 的角色表、音频与页图。设置 `STAGED_BOOKS` 为暂存目录的绝对路径，从 `web` 运行 `pnpm exec vitest run`。先传带哈希的资源，再发布目录，读回确认一致后切换应用。

## 多册本地验收

四册用各自的印刷页码和 PDF 页映射校对。与教材无关的插页可写入 `excludedPdfPages`。夹在正常扫描页边缘的无关图文可用 `renditionMasks` 标记 PDF 页、坐标和理由。原始 PNG、原始 OCR 和来源指纹保留，遮挡只应用于学生端 WebP。对每册校验原 PDF 指纹、逐词媒体、关联与音频解码，再将已完成的资源合并成书架和现有应用可读取的内容目录。

```bash
for grade in 3 4 5 6; do
  folder="data/textbooks/g${grade}a"
  pipeline/.venv/bin/python -m vocab_pipeline.textbook verify "$folder/reader" \
    --pdf "resources/人教${grade}上.pdf" --decode-audio > "$folder/media-verification.json"
done
pipeline/.venv/bin/python -m vocab_pipeline.publish_preview \
  --output data/textbooks/preview-release --textbook pep-test \
  pep-test-g3a=data/textbooks/g3a/reader pep-test-g4a=data/textbooks/g4a/reader \
  pep-test-g5a=data/textbooks/g5a/reader pep-test-g6a=data/textbooks/g6a/reader
```

生产环境用已配置私有 OSS 的 `vbadmin publish-preview <staging-dir>` 发布。发布器对照正式教材目录校验书册，再上传带哈希的内容包、图片、音频和点读目录。每册的 `index.json` 最后写入。应用和点读一起上线时，运行 `PREVIEW_SRC=<staging-dir> deploy/deploy.sh`。现有练习目录和教材授权继续管理学生可用的书。

在学生端逐册核对单元列表、原页翻页、点句、播放与跟读先后、进度恢复和任务完成。平板横屏宽度足够时显示连续双页，左页完成再读右页。竖屏与放大时显示单页。验收首页和练习的列表内部滚动，并确认词卡图源中没有扫描页。

### 原页对话补录

在 pipeline 目录用 `python -m vocab_pipeline.dialogue <reader.json> <work/ocr-pages>` 查漏。输出为印刷页码及候选 OCR 行号。词汇标签不算对话。该检查以发言人和标点筛选，仍须看原图排除填空、标题、听力附录并找出漏识别的框。

在私有 `editorial/release.json` 的 `dialogues` 数组中，每段独立对话填一项 `{page, turns}`。每轮按对话顺序填 `locator`（同 readings.tsv 的 OCR 行号）、原始 `ocr`、复核后的 `text`、`speaker`、`zh`。同一页的两段对话分开，纯空框不配音。只在末尾追加，保持原有进度索引。用 reader_release 从原 reader 编译，先不加 --synthesize 核对缓存。按原有整轮、分句两级检验，再发布对应的预览资源和清单。

## 拆读表和发布检查

新单词先由两人独立逐词写出拆法和每段音标。双方交稿之前不看对方的表。核对教材录音、印刷音标和 CMUdict 的音节数。意见相同且读音相符才能收入私有核定表。分歧、缩略语、静音字母和弱读另记理由，由编辑确认。禁止直接采用自动断词结果。教材、词表、录音和词典文件都留在版本库外。

核定表为 UTF-8 CSV，列为 word、split、sounds、dictionary、note 和可选的 pos。相同拼写有多种读法时，每种词性各列一行，找不到对应词性就停下核对。分段用 |，逐段拼回原词。双写辅音在两段各自发声，整词合并。弱读词尾的音标、色标及共享录音统一为短音。拼写练习沿用原拼写格，另经核定的格子按下表修正，拆读练习单独使用 readingChunks。

运行 python -m vocab_pipeline.stage_readings --base "$CONTENT" --table "$TABLE" --dictionary "$CMU" --output "$DELTA"。输出仅含增量，叠到原内容后以相同参数和 --verify 检查最终目录。核对新音频逐条可解码，音频先发布，索引最后发布。任一缺词、未核定拆法、字母缺失、读音或音频引用错误都不得发布。--replace-pilot 只在获得完整第一单元的发布许可、检查旧单元学习记录后指定，默认保留旧单元。

同一词在固定搭配里的读音若不同，把整条搭配单独列入表格，空格和标点保留在相邻段中。另有两份与核定表同名、同目录的私有文件，发布时须一起交接。

- `.slots.json` 以完整拼写为键，必要时加 `::词性`，值按顺序写成空格分隔的 `字母=音标`，静音写 `-`。不可跳过字母。改格时要重查挖空顺序和干扰项。检查拆读行、拼写格共同的字母边界，双写辅音在两段单读时可以重复。
- `.clips.json` 把审听过的拆音音标映射到本机缓存中 MP3 内容的 SHA-256 前 20 位。短音从闭音节截取时，先去掉尾辅音，检查过渡处，再对照共振峰和整词听审。缺文件或摘要不符时停止发布，不可改用同名旧音。
