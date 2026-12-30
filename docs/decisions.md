# 开发决策记录

Spec 没有覆盖、或需要取舍的地方都记在这里（spec 第 0 节第 5 条）。按里程碑分组，新的写在后面。

## 协作约定（2026-11-28 与产品负责人确认）

- 流程：读 spec 讨论问题 → **先做界面原型**，产品负责人试用并反馈 → 实现全部功能并测试 → 产品负责人验收。
- 界面语言：中文。学习内容：英文。
- 测试服务器：`kookat`（与其他应用共用，资源有限）。域名和 HTTPS 稍后由产品负责人配置，届时用 certbot。
- TTS：在流水线里一次性生成并保存（运行时不调用，spec 10.1）。原型阶段先用 macOS `say` 生成占位音频。
- 吉祥物和 Rive 动画：开发者先做占位版本，并写一份设计说明（`docs/mascot-and-animation-brief.md`），产品负责人交给其他工具出图。
- 代码定期 commit 并 push 到 `origin/main`。

## M0 项目骨架与约定

| # | 决策 | 理由 |
|---|---|---|
| 1 | 内容包增加 `isProperNoun` 字段 | spec 4.6 要求专有名词比对首字母大写，但内容包示意里没有这个字段。`I` 也标为 true（必须大写） |
| 2 | `keyExplanation.substitutions` 由字符串数组改为 `{word, audio}` 对象数组 | spec 5.2 要求替换后的新句子有预生成读音，需要一个地方存放音频路径 |
| 3 | 内容包路径一律相对于内容根目录（如 `tb1/tb1-g3a-u1/audio/w001.<hash>.mp3`）；音素库放在 `shared/ph/` | 音素库全系统共用（spec 3.3），不属于某个教材 |
| 4 | 新增 `content/<textbook>/index.json`（`ContentIndex` 模型），列出每个单元的打包文件 | 内容包文件名带哈希，需要一个入口找到最新文件；之后由 Go 服务读取并签发 URL |
| 5 | 音素读音为占位：macOS `say` 的音素模式，辅音后面加一个弱读元音（如 "shuh"） | 单独的辅音会被 `say` 当成字母读，导致 sh 和 s 发音相同。正式的 44 个音素建议真人录音，或在 M6 用支持 SSML phoneme 的 TTS |
| 6 | 词级时间戳在占位 TTS 中按字母数估算 | `say` 不提供时间戳；正式 TTS（M6）需要支持词级时间戳（spec 10.5） |
| 7 | 占位图片为 emoji SVG，抽象词（a、the、said）标 `imageless` | spec 16：图片先用占位图 |
| 8 | 自动检查（spec 11.4）先实现第 1、3、4、5 条，并加了几条额外检查（`defaultBlankOrder` 必须是下标的排列、词素拼接后要等于原词等）；第 2 条（CMUdict）和第 6 条（模型复查）在 M6 做 | M0 还没有接入 CMUdict 和模型 |
| 9 | 前端 TypeScript 用 5.9，而不是脚手架默认的 7.x | openapi-typescript 还不支持 TS 7（TS 7 没有编译器 API） |
| 10 | Zod schema 从 JSON Schema 生成（`web/scripts/gen-content-zod.mjs`，先把 `$defs` 展开） | spec 10.3/10.6：前端类型和校验都从同一份约定生成 |

### 接口约定（`api/openapi.yaml`）

| # | 决策 | 理由 |
|---|---|---|
| 11 | CSRF 作为第二个安全方案 `csrfHeader`（请求头 `X-CSRF-Token`），所有修改数据的接口都要求带上。令牌在登录和 `/auth/me` 时返回，同时写入 `vb_csrf` cookie（双重提交） | spec 10.9 |
| 12 | 作答的 `activity` 枚举增加了 `S1_view`、`T2_view`、`T3_complete` | S1 浏览会让单词从“未学”变成“学习中”（spec 6.1），需要记录这个事件 |
| 13 | 个人化挖空用的错误统计：分母 = 包含该 grapheme（或该块类型）的词上的拼写类作答次数，分子 = `errorGrapheme` 与之相同的作答次数，统计窗口为 `PERSONAL_STATS_WINDOW_DAYS`（30 天） | 作答记录只存了“错在哪个块”，没有存“考了哪些块” |
| 14 | CSV 导入不在服务端暂存：客户端提交两次（预览、确认），服务端每次都重新校验；确认时只要有一行无效就整体拒绝 | 明文密码不在服务端停留 |
| 15 | 账号信息表：新建、导入、重置密码时返回一个 `credentialBatchId`，可在 60 分钟内导出（服务端加密存储），过期后返回 410。老师手填的密码也会出现在卡片上 | spec 10.8：“只能在生成或重置密码的当下导出”。为了每个学生都能打印卡片，老师手填的密码也包含在内 |
| 16 | 删除学生是软删除（`deleted_at`）；学号唯一性只在未删除的学生之间检查 | spec 10.9 要求完整保留学习数据 |
| 17 | 额外的表：`login_throttle`（限速/锁定）、`daily_reviews`（每天的复习列表生成后固定不变）、`credential_batches` | spec 7.3 / 7.6 / 10.9 |
| 18 | 批量上传作答：单条无效时只拒绝那一条（`rejected[]`），重复的条目在 `duplicateIds` 中列出 | 避免一条坏数据让离线队列永远传不上去 |
| 19 | `unit_progress` 增加 `position_client_ts`，离线时较旧的进度写入不会覆盖较新的进度 | spec 10.12 离线 |

## Phase A 界面原型（M1 + 各页面的界面）

| # | 决策 | 理由 |
|---|---|---|
| 20 | 拖拽之外，候选块也可以**点击**放入下一个空格 | 孩子手小、鼠标拖拽难，点击更容易；拖拽依然可用 |
| 21 | S3 / S4 的候选块显示为白色，放进空格后才显示拼读颜色 | 如果候选块带颜色，孩子可以按颜色猜答案，不用真正回忆拼写 |
| 22 | S3 有多个空时，候选块合在一个池里，孩子自己决定先填哪个空 | 更简单 |
| 23 | 单元综合小测中答错后，当场的缩短版重新学习，作答记为 `unit_quiz`，**不影响复习排期和 `needs_relearn`** | spec 6/7 只规定了“复习中答错”的处理；学习阶段的小测不应该打乱复习时间表 |
| 24 | 断点续学的粒度是“环节”。小测在环节内部的进度不保存，中途退出后从这个小测的开头重新开始 | 小测很短；spec 4.1 要求的部分 / 组 / 环节 / 词都能恢复 |
| 25 | 字体：英文单词用 **Andika**（专门为初学阅读者设计，a、g 是单层写法，和孩子书写的字形一致），标题用 Fredoka，中文用系统字体 | 低年级认读 |
| 26 | 原型的单元页右上角有一个“⏭ 跳转”菜单，可以直接跳到任意环节 | 方便产品负责人逐个查看界面，Phase B 去掉（或只在开发环境保留） |
| 27 | 音效（点击、答对、答错）用 WebAudio 实时合成，不用音频文件 | 原型阶段没有音效素材；之后可以替换 |
| 28 | 字母键盘用 QWERTY 布局（小写，带 Shift 输入大写），另有一个大的“写好了”按钮 | 和平板/电脑键盘一致；输入大写的 I 和 Mike 需要 Shift。**请在反馈中确认**，是否改成按字母顺序排列 |

## 第一轮反馈后的修改（2026-11-28）

产品负责人试用原型后的反馈，以及对应的改动：

| # | 反馈 | 决策 / 改动 |
|---|---|---|
| 29 | 按每个拼读块拆分来教“读”很奇怪（ing 被拆成 i + ng）；应该按自然的意群 / 音节拆，例如 jumping → jump \| ing，再 j-u-m-p → jump → jumping。拆块的方式很适合“拼写” | **S2 改为“拆分朗读”**。内容包新增 `readingChunks`（每个词的朗读块：文本、IPA、该块自己的拼读块、`atomic` 标记、读音）。朗读块和拼写用的 `phonics` 相互独立（rabbit 拼写是 r-a-bb-i-t，朗读是 rab \| bit）。`atomic` 的块（如 ing、er、复数 s）作为一个整体来读，不再拆开。流程：读整词 → 拆成朗读块 → 每块从音素拼读到块（j-u-m-p → jump）→ 合回整词 → 孩子按顺序自己点一遍。**去掉了“听音点块”小检查**，S2 不再计分（记录一条完成事件）。S3–S5 仍按拼读块拆分。产品负责人表示还没完全想清楚，这一版供下一轮试用 |
| 30 | TTS 问题很多，尤其是单个音素 | 查明原因：新版 macOS 的 `say` 已不支持 `[[inpt PHON]]` 音素输入，会把字母一个个念出来（“pAX”被读成 P-A-X）。音素和朗读块的读音改用 **espeak-ng** 按 IPA 合成（声音偏机械，但发音正确），辅音后面带一个轻声 “uh”；整词和整句仍用 macOS 的 Samantha。**正式方案待定**：建议用支持 SSML 音素的云端 TTS（如 Azure Speech，也提供词级时间戳），44 个音素最好请老师真人录音 |
| 31 | 不喜欢 emoji，要用可爱的图片 | 单词插图改为和吉祥物同风格的 SVG 占位插画（`pipeline/fixtures/images/`），正式插画按 `docs/mascot-and-animation-brief.md` 第 4 节由图像生成工具产出。流水线支持直接放入 PNG / WebP，自动转为 512px 的 WebP。界面中的 emoji 全部换成线条图标（`web/src/components/Icon.tsx`）。占位贴纸用单元的第一张插图，特别词角色用占位的小圆团形象 |
| 32 | 有些环节只听读音就选单词，看不到词义，不好 | **听音选拼写**题现在同时显示图片（或中文）；**S6 辨析**的选项卡片显示图片、单词和中文。原则：任何选择题都要能看到词义 |
| 33 | 找词游戏和学习无关 | T1 第二遍改为 **“看图找词”**：显示某个词的图片（或中文），孩子在课文中找到这个词，把词义和课文中的书面形式联系起来。只考实词，a / the / I 这类词不考 |
| 34 | 像 the、a、I 这样的词不需要拆分环节 | 内容包新增 `isSightWord`（高频的整体认读词）。整体认读词和只有一个拼读块的词跳过 S2、S3、S4，只做 S1 认识和 S5 拼写；缩短版重新学习也只做 S5 |
| 35 | 一个组只有一个词时很奇怪 | 分组改为“尽量平均”：组数 = ⌈词数 ÷ `GROUP_SIZE`⌉，各组大小相差不超过 1（11 个词 → 4/4/3，13 个词 → 5/4/4） |
| 36 | 课文选词填空有时每个词都能填进去 | 空格里显示该词的图片（无图的词显示中文），上方显示这句话的中文意思；整体认读词不挖空、也不作为干扰项 |
| 37 | 需要更长的词来测试新的拆分方式 | 假数据单元增加 rabbit（rab \| bit）和 farmer（farm \| er），共 13 个词；短文改为 6 句 |

## M2/M3 后端（2026-11-28）

| # | 决策 | 理由 |
|---|---|---|
| 38 | 登录限速：按账号 `LOGIN_MAX_FAILURES`（10 次）锁定；按 IP 的上限是它的 5 倍（50 次） | 一个班的孩子通常共用学校的同一个公网 IP，如果按 IP 也是 10 次，一个孩子输错就会锁住全班 |
| 39 | 内容包和资源文件由 Go 服务直接提供（`/content/...`），每次请求都校验会话：学生只能访问本班教材，老师只能访问自己班级用到的教材。`manifest` 返回的地址不带签名，有效期跟随会话 | spec 10.9 要求“只有登录用户能获取”。由同一个服务提供时，按会话校验比签名 URL 更严格，而且 URL 不变，前端缓存和离线缓存都更简单。将来改用 CDN 时，换成签名 Cookie |
| 40 | 跟读录音保存在私有目录 `STORAGE_DIR`，上传和播放都通过带 HMAC 签名、有时效的 `/blob/...` 地址；登记录音时校验存储路径必须是发给这个学生、这条录音的路径 | spec 10.9。接口形状和对象存储的预签名 URL 相同，以后可以无缝换成 S3 / OSS |
| 41 | 学生密码统一为小写（生成时只用小写字母和数字），登录时把输入转成小写再比对 | 孩子在平板上常常不小心打开大写，避免因此登录失败 |
| 42 | 重置学生密码、删除学生时，同时撤销该学生的所有会话 | 平板丢失、换人使用等情况 |
| 43 | 每日复习列表在当天第一次请求（首页或复习页）时生成并固定；需要重新学习的词不进入复习列表，而是出现在“再学一次”列表中 | spec 7.3 / 7.6 |
| 44 | 复习间隔按 `APP_TIMEZONE` 的自然日计算（遇到夏令时切换，复习保持同一个钟点），“今天”同样按该时区计算 | spec 10.10 时区要求 |
| 45 | 所有 `/api/v1` 请求先按 `openapi.yaml` 校验参数和请求体（kin-openapi），不合格直接返回 400，不进入业务代码 | spec 10.9 输入校验 |
| 46 | 掌握度相关的细节：复习中答对与是否用提示无关；重新学习中无提示拼对时，也会设置“曾经掌握过”；以后缩短 `REVIEW_GAPS_DAYS` 时，超出范围的阶段按最后一个阶段处理 | 见 `server/internal/mastery` 的测试用例 |

## 前后端联调、离线、端到端测试（2026-11-29）

| # | 决策 | 理由 |
|---|---|---|
| 47 | 作答记录先写 IndexedDB，攒够 `ATTEMPTS_FLUSH_COUNT` 条、每个环节结束、页面隐藏、网络恢复、每 30 秒时上传；服务端拒绝的记录直接丢弃，避免队列卡住 | spec 10.11 / 10.12 |
| 48 | 学习进度同时写本地和服务端（`PUT /me/units/{id}/progress`），打开单元时取较新的一份，所以换设备也能接着学；学习用时按“两次保存之间的时间”累计，单次最多计 5 分钟（防止页面开着没人用） | spec 4.1 断点续学、8.4 学习用时 |
| 49 | 离线：前端资源由 Service Worker 预缓存；内容包和音频图片（文件名带哈希）第一次使用时缓存；单元目录、manifest、今日复习列表、首页数据保存最近一次的结果，断网时使用 | spec 10.12 |
| 50 | 原型的“⏭ 跳转”菜单保留，但默认隐藏：开发环境，或在浏览器里设置 `localStorage.vb.dev = 1` 时才显示。端到端测试用它直达各个拼写环节 | 方便产品负责人逐页检查，也方便测试 |
| 51 | 端到端测试（`scripts/e2e.sh`）使用独立的数据库和 API 进程；“第二天”通过以 `DEV_CLOCK_OFFSET=25h` 重启 API 来模拟（只在启动时读取，线上不设置） | spec 10.10.4 要求模拟时间；不在运行中开放任何改时间的接口 |
| 52 | 单元贴纸作为内容包的一部分（`unit.sticker`，由流水线从 `fixtures/images/sticker-<unitId>.png` 打包），代码中不再写死某个单元的图片 | spec 3.2：代码不得依赖具体教材内容 |
| 53 | 跟读录音：本地立即回放；同时通过签名地址上传并登记，失败时在网络恢复后重试 | spec 5.3 / 8.4 |

## 全流程 QA 之后（2026-11-29）

| # | 决策 | 理由 |
|---|---|---|
| 54 | “最近活跃”存在学生表（`students.last_active_at`），登录和每次已登录请求（最多每分钟一次）更新；不再从会话表推算 | 会话在退出、重置密码、过期时会被删除，原来的推算会让“最近活跃”消失 |
| 55 | 复习情况按最近 30 个**自然日**统计：没打开 App 的日子根据单词到期日推算为“有词到期但没复习”（missed）；指标改为“按时复习 X / Y 天” | 复习列表只在打开 App 时生成，原来的“完成率”只统计打开过的日子，几乎总是 100% |
| 56 | 同一台平板上的收集册、单元进度、未上传的作答记录都按学生区分；上一个孩子离线时留下的作答记录不会以下一个孩子的身份上传 | 学校里平板常常多人共用 |
| 57 | 账号信息表：上一批还在有效期（60 分钟）内时，新增或重置密码的学生合并到同一批，可以一次打印 | 逐个添加学生时原来只能打印最后一个 |
| 58 | 同一个单元不能重复布置给同一个班（409） | 重复布置会让孩子看到两张一样的任务卡 |
| 59 | CSV 导入的行号是文件里的物理行号（与表格软件一致）；文件先按 UTF-8 严格解码，失败再按 GB18030 解码 | 空行会让“去掉错误行”删错行；中文 Excel 默认存 GBK |
| 60 | 每组结束、进入课文前加一个“休息一下”的过渡页 | QA：孩子被直接扔进下一个环节，不知道进度 |
| 61 | 数字类单词（one、two…）的图用大号阿拉伯数字加同样数量的圆点 | “一个苹果”会让孩子以为 one 是“苹果” |
| 62 | 音素读音优先使用老师录音（`pipeline/fixtures/phonemes/<名字>`，清单见 `docs/phonics-recording-list.md`），自动裁静音、统一响度；没有录音的音素继续用合成音 | 免费合成语音读单个音素很生硬 |
| 63 | 端到端测试 `full-unit.spec.ts` 像孩子一样不跳步地走完整个单元：界面上用 `data-qa-next` / `data-qa-type` 标出“懂答案的孩子下一步点哪里”；任何一步 20 秒内无事可做即失败并截图 | S2 的死胡同曾因测试跳过 S2 而上线；这些属性对孩子不可见，生产环境保留无害 |
| 64 | 步骤切换时，正在退出动画中的旧页面再被点击不会让流程多前进一步 | QA：S6 最后一轮的迟到点击曾跳过整个单元小测 |

65. **Mascot = three selectable companions (2026-11-29).** 桃桃 (peach mochi), 绒绒 (cream puff), 露露 (sea-glass drop), each in the same 8 moods, using GPT's 3D-style renders (sources in docs/assets/mascot-concepts/states, shipped as 384 px WebP in web/public/art/mascots/<id>/<mood>.webp, ~15 KB each). A child picks on first start (StartPage) and can change via the start page link or by tapping the mascot on home. The choice is stored on the device per student id (shared tablets); default peach (also on the teacher side). Not synced to the server yet.

66. **No classes: teacher-owned students, optional groups, per-student assignments, 当前册 (2026-11-29).** The product owner clarified this is not a school: a teacher has individual students in different grades. Supersedes the class parts of #39 and #58.
    - Every student belongs to one teacher (`students.teacher_id`) and keeps a `textbook_id` (only tb1 today) plus a nullable `current_book_id` (当前册; null = the textbook's first book). Student numbers stay globally unique; login is unchanged. Several teachers can use the system; every teacher endpoint is scoped to the calling teacher and returns 404 for other teachers' students/groups (same as the old ownership checks). A duplicate-number error never names another teacher's student.
    - Optional groups (`student_groups`, many-to-many `student_group_members`, hard delete) filter the student list and the data page and are a quick selection when assigning.
    - Assignments are per student (`student_assignments`, unique per student + unit). Assigning a unit to students who already have it skips them (the old due date is kept) and reports created/skipped counts instead of the old 409; a teacher can remove one student's assignment.
    - Students may learn any unit of any book; the home 单元地图 opens on `StudentHome.currentBookId` with tabs / ‹ › to switch books. Teachers can read every textbook's catalog and packs (new 教材内容 preview page), so #39's "only their classes' textbooks" no longer applies to teachers.
    - The data page is per unit (+ optional group) and lists students who were assigned the unit **or** have started it. Credential sheets belong to the teacher (merging into the latest unexpired batch as in #57).
    - Migration 00003 keeps existing data: each class became a group with the same id/name and its non-deleted students; each class assignment became one row per non-deleted student of that class; open credential batches (≤ 60 min old, encrypted with the class id) are dropped; `classes` and `assignments` are dropped. The Down migration puts each teacher's students into one class "全部学生".
    - PATCH /students/{id} uses `currentBookId: ""` (not null) to clear the book, because the generated Go server cannot tell an explicit null from a missing field.

67. **Storage, resource loading and student data (2026-11-30).** Content no longer ships inside the app release.
    - **Object storage = Aliyun OSS** (set up by the product owner), two private buckets: `content` (unit packs, pictures, audio; immutable, content-hashed keys) and `recordings` (students' read-along audio). Learning records stay in PostgreSQL. Storage sits behind one Go interface with a local-disk backend for development and e2e.
    - **Content is login-only.** `GET /content/<path>` checks the session, then redirects (302) to a short-lived signed OSS URL (local backend: serves the file). The service worker caches by the canonical `/content/<path>`, so signed query strings never break caching. A CDN with URL signing can be put in front later without changing clients.
    - **Publishing content is separate from deploying the app:** `vbadmin publish-content <dir>` uploads only new files, uploads the textbook index files last, and the API reloads its catalog (startup, or `vbadmin reload-content`). Old files stay in the bucket, which is also the content backup.
    - **Loading:** app shell precached; after login only catalog + student state; entering a unit loads the pack, then prefetches the first group's pictures/audio first, the rest of the words, then the text audio; home prefetches packs and word audio for words due for review once a day; offline cache keeps the current, assigned and review-due units (cap ≈ 200 MB, least-recently-used units evicted); a missing picture or audio never blocks the child.
    - **Student data:** answers → IndexedDB at once, uploaded every 20 / stage end / page hidden / reconnect (server dedupes by id); unit position + study time → device every step, server at most every ~10 s and at stage end; word states are computed by the server only; recordings → device, then background upload by signed URL; companion choice moves to the server. Not collected: real names, email, location, device identifiers.
    - **Retention / privacy (COPPA):** recordings are deleted after **90 days** (OSS lifecycle rule on the bucket + daily cleanup of the DB rows); a teacher can delete one student's data completely (rows + recordings); recording should only be enabled with parental consent.
    - **Teacher sees** (own students only): spec 8.4 — unit completion/time, student × word grid, student detail (book, groups, assignments, progress, word states, recent answers incl. what was picked, study time, review completion, recordings). Not shown: raw response times, device data.

| 68 | Volcano (豆包语音) TTS for words and sentences; keys stay on the server | The pipeline gathers the words and sentences with no cached audio, sends the list to kookat, runs `pipeline/src/vocab_pipeline/tts_volc.py` there with `VOICE_APP_ID` / `VOICE_ACCESS_KEY` from its `.env` (Seed TTS 3.0: `voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice}/streaming` with `VOICE_API_KEY`; 1.0/2.0: HTTP chunked V3 `openspeech.bytedance.com/api/v3/tts/unidirectional`), and copies the mp3s plus word timings back into `pipeline/.cache/tts`. `uv run python -m vocab_pipeline.pep_test --tts volcano`. Voice / rates: `VOICE_SPEAKER` (default multi_female_dacey_v3_uranus_bigtts, American English, Doubao Seed TTS 3.0), `VOICE_RESOURCE` (seed-tts-3.0), `VOICE_WORD_RATE` -20, `VOICE_SENTENCE_RATE` -10. Sentence timings come from the API (`enable_timestamp`, 1.0 voices; `enable_subtitle` for 2.0) and are matched to the app's tokens in order, falling back to estimates. Phoneme sounds and reading chunks stay espeak until teacher recordings replace them. Nothing calls TTS at runtime |
| 69 | Single words: Kokoro (open source, af_heart, 0.9×); sentences stay Volcano | Testers heard Volcano read a lone word like a word inside a sentence (wrong stress / intonation). Kokoro-82M (Apache-2.0, `hexgrad/Kokoro-82M`) voice `af_heart` was picked by ear. It needs PyTorch, so `tts_kokoro.py` runs `kokoro_batch.py` in its own `uv run --with kokoro==0.9.4` environment on the build machine; leading/trailing silence is trimmed and loudness normalised. `--tts volcano` now means Volcano sentences + Kokoro words. `KOKORO_VOICE` / `KOKORO_SPEED` override. Reading chunks and phoneme sounds are unchanged (still espeak) |
| 70 | Phonics sounds: the licensed set in OSS, used as it is | The product owner licensed a phoneme set and put it in OSS at `content/shared/phonemes/` (01–46, British-style symbols as PEP teaches them). It is the final audio: packs reference those files directly (`phonics_sounds.SET_FILES` maps our IPA onto them; r-controlled sounds use the British vowel, e.g. ɑːr → ɑː, ɛr → ɛː, ɪr → ɪə); nothing is downloaded, processed or kept in git. The two-part sounds 47-ks, 48-kw, 49-juː and 50-wʌ were joined from the set's own clips and uploaded there. Teacher recordings / espeak remain only for sounds the set lacks. Reading chunks (grand / fa / ther) are still espeak |
| 71 | No robotic voice anywhere | Every sound a child hears comes from the licensed phoneme set (#70), Kokoro (#69) or Volcano TTS (#68). Reading chunks (grand / fa / ther): a one-sound chunk plays the set's clip; the others are read by Kokoro af_heart from their IPA (`tts_kokoro.to_misaki`: misaki symbols, the chunk's first vowel stressed, a lone schwa read as ʌ / ɜ). With `--tts volcano` a phonics sound missing from the set stops the build instead of falling back to espeak (espeak stays only for local development builds) |
| 72 | **Product feedback (2026-12-01): S2 without the replay loop; hints before answers in S3/S4; word class on options; an example sentence for every word.** (1) S2 拆分朗读 is one slow read-through: the word is read, the chunks appear one at a time as they are read (a chunk with several sounds opens into them first), then they join and the word is read again; afterwards any piece can be tapped to hear it again and the only button is 下一个 at the bottom. The "your turn" tap-through and 再读一遍 are gone (testers felt stuck in a loop). (2) S3 / S4, per blank or slot: 1st miss → the slot shows the block's sound (/iː/, or 不发音) and plays it; 2nd miss → the right tile shines (and the slot) and the sound plays again; placed right after a miss → its letters are said by name, then its sound (e, e → /iː/). The correct tile no longer lights up straight away. Packs gain `letterAudio` (a–z names: Kokoro from IPA with `--tts volcano`, espeak in development builds), shared under `shared/letters/`; older packs without it show the letters silently. (3) Quiz options (MC, S6) show the word class; `ChoiceOption.pos` is new (the PEP lexicon's options were tagged), and unit-word distractors of the same class are preferred. In the PEP test packs every own option set now has at least one distractor with the target's exact class label (57 sets rewritten on 2026-12-02 with same-class look/sound-alikes or close meanings; welcome's label unified from excl. to interj. like hello / hi / bye), so the class alone never gives the answer. (4) `Word.example`: a sentence of the word's own, read by the sentence voice, wins over `exampleSentenceId`; the PEP test packs get them from `pipeline/fixtures/pep-test-examples.json` (gitignored like the other PEP fixtures; 52 sentences, original; reviewed 2026-12-02: purple now used as an adjective, 母亲 / 父亲 in the glosses match the cards, a more natural farm sentence; a teacher's check is still welcome). Every PEP test word now has an example; S1 always shows a speaker for it |
| 73 | **Chunk scan (2026-12-01): double consonants split, base words with a changed spelling, CDN prewarm** | A scan of all 214 reading chunks (and a listening page for the product owner) found doubled consonants kept together: hello / puppet / letter are now hel\|lo, pup\|pet, let\|ter like rab\|bit. wider is taught as wide + er: reading chunks must use the word's own letters, so they stay wid\|er, and `Morpheme.base` (new, optional) carries the base word: S2 shows `wide 词根 + er 后缀` and “wide 去掉 e，再加 er” (a doubled letter reads 双写 g). Content is shared by every child, so after `vbadmin publish-content <dir> <keys-file>` the deploy asks the Aliyun CDN to prefetch the newly uploaded hashed files (`deploy/cdn_warm.py`, PushObjectCache, 1000 URLs/day quota); the online e2e had seen a 5+ s cold CDN miss on a new chunk stall S2 |
| 74 | **Product feedback (2026-12-05): spell a chunk out once; point out a word inside the word** | (1) In unit 2, grandma / grandpa / grandfather / grandmother each opened grand into g-r-a-n-d, and ther was opened five times (grandfather … brother): too verbose after the first time. The build marks a chunk `seen` when an earlier word of the same book already opened it (same letters and sound; words with several chunks only, so a whole word that comes back, as in the revision unit, is still sounded out; sight words skip S2 and do not count). S2 reads a seen chunk whole; tapping it afterwards still opens it. Decided at build time so every device and offline behave the same. (2) When a run of reading chunks spells a course word and sounds the same (`Word.wordParts`: father in grand\|fa\|ther, mother, tall in tall\|er, red and panda in red panda; not pet in pup\|pet, read /pət/, nor ten in lis\|ten), S2 frames it, shows that word's picture, meaning and 这也是一个词, and plays its own recording (Kokoro, the same audio as the word itself); then the chunks are sounded out as usual and the word part is read again. The product owner chose to do this whatever the textbook order (a reminder, not "already learnt"), and to always sound it out afterwards. Checked by checks.py (chunk range, letters) and the full-unit e2e (every expected word part is shown). |
| 75 | **Books are granted per student (2026-12-10, from the teacher, 2026-12-09)** | Design in `docs/book-access-design.md`. (1) A student sees only the 册 granted to them (`book_grants`; every grant and undo also goes to the append-only `book_grant_events`, and 当前册 changes are logged too: the product owner wants such facts kept in the database even before anything uses them). A grant can be undone only while the student has no learning record in the book; after that it is permanent. Assigning a unit in a book the student lacks grants it. Existing students keep every book they have used or been assigned. 当前册 is still set by the teacher; the student can switch among granted books from a 我的书 rail entry (rare, so not on the home page). (2) Book progress is one bar per student and book, `mastered / words in book`, segmented by status; clicking opens the book's word list with each word's status. No comprehension labels or thresholds. (3) The book test is a graduation test: a 听写 of a 30–50-word sample of the whole book (teacher picks the size, default 40, spread evenly over units; fixed per test, same for every student), percentage shown to the child, measurement only (attempts `context = book_test`, never fed to the state machine). Built after the 听写 feature. (4) Printable word lists in the browser (完整版 / 默写版 / 看英文写中文, by book or units); teacher any book, student granted books only; no per-student weak-word sheet. |
| 75a | **Book access, as built (2026-12-10)** | Built in one pass with the 听写 feature developed in parallel (merged before deploy). (1) **当前册 is stored** when a student is added (the first chosen book), and a student whose 当前册 was never stored is pinned to the book they were on before a new grant lands (`current_book_events.changed_by = system`): granting an earlier book must never move the child's home (found by the e2e: granting 三年级上册 to a 四年级上册 student switched their home). Undoing the current book's grant moves it to the first remaining book. (2) Choosing an ungranted book as 当前册 (single or bulk 设为某册) grants it (`source = teacher`), like assigning a unit does (`source = assignment`, `assignment_id` kept). An assignment alone locks the grant like learning does. The last book cannot be undone. (3) Existing students: a one-off backfill in Go at server start (`data_backfills.book_grants_v1`) grants the current book (or the first book) plus every book with progress / word states / attempts / assignments, `source = migration`; it never runs twice, so an undo is never re-granted. (4) The server gate covers the catalog, manifest, content files under `<textbook>/<unit>/`, attempts, progress, word states and recordings. (5) **Graduation test input is typed for now**: 听写 in its own design is paper + photo + vision grading, not built yet; the test reads the word twice, shows picture + 中文 (homophones), and the child types with the S5 keyboard (space / apostrophe keys always shown so the layout gives nothing away). Graded by `internal/spelling` (听写 §3.1 normalize, case ignored) — to be shared with the dictation grader after the merge. `BT_spell` attempts can't be uploaded through `/me/attempts:batch`. (6) 数据 opens on 按册; links with `?unit=` open 按单元. (8) From the acceptance run: a word repeated in a later unit (a revision unit repeats 6 words of 三年级上册) is **one word of the book** for the progress bar and the word list (same spelling and meaning, so orange 橙子 and orange 橙色的 stay two words; counted once, listed under its first unit, with the best status of its occurrences; 三年级上册 = 108 words, not 114). The graduation test already samples distinct spellings, so a revision unit made only of repeats gets no words (the dialog says so). Per-word / per-unit test figures count finished tests only. Opening an ungranted unit by URL shows 这本书还没有开通 with 回首页 instead of loading forever. (9) Sessions now follow the app clock (expiry check and cookie Max-Age): the integration tests had started failing once their fixed clock fell a week behind real time. |

## 2026-12-30 · 课文找词（更新第 33 条）

用户选择“学生的：学完单词后，自己在课文里把刚学过的词都找出来（最早那版）”。第一遍亮词听读，第二遍自己找，顺序自由。同一个词出现多次，一次全圈，读出词音并保留图和词义。看图找词改为主动提示，只影响该词的 T1_find 记录。点到其他词不扣分，旧记录和单元完成条件保留。
