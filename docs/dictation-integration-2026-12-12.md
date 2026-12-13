# 听写联调记录 · 2026-12-12

## 部署预检

现有目标为 `kookat`，部署入口为 [deploy/deploy.sh](../deploy/deploy.sh)。检查时运行版本为 `20261211172609`，服务 active，首页和健康检查均为 HTTP 200，数据库已应用 00005。未重启、未替换线上程序、未迁移线上库。服务器已有 OSS 和百炼账号，无需再开通或复制密钥。百炼凭证仅供手动运行的评测程序使用，不传入网站运行环境。

发布前使用已有备份流程并核对教材发布来源，避免把默认练习包覆盖到正式目录。新版本需要迁移 00006 至 00008，部署脚本已有 AUTO_MIGRATE。00006 在首次发布前已从临时的数据库照片方案改为对象存储。仅开发过程中跑过旧 00006 的临时库需重建。已部署的 00005 可正常升级。新版本上线后应再用专门测试账号确认上传、教师阅卷和成绩可见性。

## 照片

在 kookat 上使用服务原有 OSS 配置和新 Go 存储代码，往北京区私有数据桶中全新随机路径写入一张程序生成的灰度 JPEG。读回逐字节相同，删除后 HEAD 返回对象不存在。测试未读写任何已有作业。远端临时工具运行结束后已清理。

- 使用 OSS_RECORDINGS_BUCKET 或原有 OSS_BUCKET，独立路径为 `dictations/<学生UUID>/<听写UUID>/<上传UUID>/<页码>.jpg`。本地开发使用文件系统。数据库只保存对象路径、页码等元数据及批改结果。
- 前端仍经 API 上传，服务端先校验并重编码，清除 EXIF。教师查阅单份作业时由服务端鉴权读取，列表无图，页面拿不到对象路径。照片不走教材 CDN，避免分发读写链接。此处与设计稿中直接签名 PUT/GET 的设想有差异。
- 90 天后停止读取，启动和每日清理。上传回滚、删除失败和彻底删除学生时的待删对象有数据库记录供重试。清理不删除成绩。测试覆盖本地对象存储、PostgreSQL、迁移回滚再升级、竞态检查。生产构建的桌面和平板听写 6 项通过。录音专项需要开发环境，另跑两端录音和师生交卷共 4 项通过。

## 盲读对比

在 kookat 临时目录单独运行评测工具。模型只收到同一张十题合成 JPEG 和转写指令，没有姓名、账号、文件名或标准答案。该图片为程序排版的印刷体，不能代表真实手写、涂改、多页、光照和倾斜的表现。仅下表这一轮使用 Go 命令计数，前置的两次 API 连通性请求单独执行。

| 北京区百炼模型 | 英文逐字相同 | 判对错与预期一致 | 耗时 | 输入 / 输出 token | 本页按牌价估算 |
| --- | ---: | ---: | ---: | ---: | ---: |
| qwen3.5-ocr | 9/10 | 10/10 | 2.871 秒 | 952 / 216 | ¥0.00091 |
| qwen3-vl-plus | 10/10 | 10/10 | 6.546 秒 | 950 / 404 | ¥0.00499 |

两者都保留了故意写错的 sheap、redpanda、oclock、applle 和空白。OCR 将第 8 题的弯撇号写成直撇号，按项目的拼写规则等价。英文由程序按现有规则判定，中文和词性目前仅转写。按[阿里云北京区价格](https://help.aliyun.com/zh/model-studio/model-pricing)估算，未扣免费额度，不是账单或真实作业的单价。参考[千问 OCR](https://help.aliyun.com/zh/model-studio/qwen-vl-ocr)和[视觉理解](https://help.aliyun.com/zh/model-studio/vision/)。

建议先用 OCR 做批量基线，VL Plus 对照评测。二者同属千问。需要独立厂商复核时再测豆包。目前没有真实手写误判率，不能据此开启自动发布。评测命令不会写入学生成绩。本地新版已加入可选的教师复核草稿。仅在部署环境显式指定 DICTATION_READER_A 和 DASHSCOPE_API_KEY 后才开启，教师需要先核实图片已匿名，并主动请求生成建议。程序比对英文，中文和词性只预填明确匹配的项。复核后需教师确认发布。见[教师工作流程](teacher-today.md)。

## 复测与交样

可以直接照抄[12 题匿名手写样卷](dictation-handwriting-pilot.md)。无需提前整理成技术格式。首批可用 3 至 5 张成年人模拟的匿名手写卷，附题目顺序、实际写法及老师判断。保留错别字、漏空格、漏撇号、空白和涂改。避免姓名、人脸、学校、班级及其他识别信息。若涉及真实学生，请先确认获准处理的范围。完整标注和样本量见[设计第 9.2 节](dictation-design.md#92-grader-quality-your-benchmark)。

本地生成测试夹具并检查故意加入的一次误判和一次待复核，不会调用云服务。

```bash
node web/scripts/dictation-fixture.cjs
(cd server && go run ./cmd/vbadmin dictation-bench ../data/dictation-fixture)
```

评测目录每份卷一个子目录。放入 photo-1.jpg 至 photo-6.jpg，逐页连续命名，每张不超过 2 MiB，最长边 1600 像素。key.json 和 truth.json 使用从 1 开始的连续题号。可参考夹具，key 的 variants 可补充人工参考答案的可接受拼写，系统建议只额外接受 colour 对应 color、mum 对应 mom，truth 的 en 为空字符串表示空题。可选 spelling 为 correct、wrong 或 blank。离线模式读同目录 reader.json。每题显式提供 n、en、unclear，缺 en 或 unclear 时留给老师复核。

仅对专门准备、允许发往百炼的匿名目录运行下列命令。需要新版 vbadmin 和服务器端环境变量 DASHSCOPE_API_KEY。每张图每个模型单独计费。

```bash
vbadmin dictation-bench -live -model qwen3.5-ocr ./bench
vbadmin dictation-bench -live -model qwen3-vl-plus ./bench
```

Differences 是卷序号和题号，FalseAccepts 是错判为对的数量，FalseRejects 是对判为错的数量。Reviewed 只统计系统实际留给老师的拼写题。缺题、重号、模型标记不清的题进入复核，卷内出现超出试卷范围的题号则整卷复核。报告不打印学生答案。尚无自动中文判分、位置圈注、双厂商一致性、批量重试或自动发布。

## 2026-12-13 离线回归

网站和评测共用拼写与题号校验。AI 草稿里未填项需逐题确认，普通手动复核仍可批量补全。保留老师已经做出的判断，未经确认不会发布。

- FalseAccepts / Incorrect 只衡量错拼判对。FalseRejects / Correct 衡量正确答案被否定。BlankAccepted / Blank 单列空题被判对。
- Agreements / Scored 是能确定人工标准、且系统给出拼写建议的题里，正确、错误和没写三种判断与人工一致的比例。VerdictDifferences 记录不一致的卷号与题号。Reviewed / Lines 反映系统没有预填拼写的比例。
- MissedReviews / Ambiguous 单列人工认为有涂改或难辨认、系统仍给出拼写建议的题，具体位置见 UnflaggedAmbiguities。分母为零时不报告比例。
- 本机 10 题合成回放预设第 1 题误读为正确拼写，第 5 题标记不清。实际结果为逐字一致 9/10，系统给出 9 个建议，其中 8 个与预期一致，第 1 题错判为对，第 5 题待复核。另有单测模拟漏报疑难题。这些结果只验证工具和界面行为，未调用云模型，尚无真实手写准确率。
