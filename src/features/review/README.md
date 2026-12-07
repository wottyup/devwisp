# 代码改动审阅

主界面已移除独立的「开发工具」入口。本目录保留可复用的审阅组件与本地数据模型，以下说明组件行为和宿主适配合同；当前不提供独立审阅浮窗。

默认显示最近一次有记录的改动；旧轮次、代码、完整来源信息及构建／缓存文件按需展开。文件名以相对路径显示，冗余的绝对／相对路径别名只在展示时合并，原始记录保持不变。需要针对具体代码时，展开「查看代码改动」，点击行号；按住 Shift 可选多行。无改动时显示下一步提示。

## S0 / S1 适配点

1. S0 将每轮**已记录**的文件差异传给 `captureChangeSnapshot({target,source,baseline,files})`。`target` 使用 D1 ExecutionTarget，加必需 draftScopeId；未知连接／工作区身份不能用虚假默认值。`source` 为 `{threadId,turnId:string|null,messageId:string|null,sequence?:number|null}`；sequence 来自真实历史轮次顺序，不能由采集时间伪造。全部快照有 sequence 时按轮导航，否则仅提供按采集记录的“上一／下一快照”。baseline 为 `{kind:"recorded-turn"|"commit"|"branch"|"file-selection",ref:string|null}`。没有基线就保留 null，不能把整个脏工作区归为本轮工具修改。
2. file 输入为 `{path,oldPath?,kind,patch?,content?,added?,deleted?}`，kind 支持 added / modified / deleted / renamed / binary。行数没有记录时留 null，不猜为零。patch 必须是该文件本轮记录的完整 unified hunks。缺失、格式错误、纯重命名或二进制没有行锚点时显示不可用，绝不读取当前文件填充历史。普通文件批注使用 file-selection 基线和选取时的全文 content；不能把选区片段冒充从第 1 行开始的完整文件。
3. 宿主挂载 `<ReviewPanel target snapshots store maxDocumentCharacters onAppendDocuments? onOpenCurrentFile? onAddedToComposer? />`。store 为 memo 化的 `new ReviewStore()`，关闭宿主时调用 close；snapshots/target 也应保持稳定引用。maxDocumentCharacters 来自现有附件限制，超限整批失败并保留批注，未做自动截断。缺草稿适配器时仍可保存批注。可选 `onAddedToComposer()` 仅在回执确认且全部已保存意见都已添加后触发，宿主用它关闭工具窗口；它不会发送消息。
4. S1/S0 实现 `onAppendDocuments(command)`，command 为 `{requestId,target,documents:[{name,content}],commentIds,commentRevisions}`。**绑定原目标，幂等追加，不覆盖正文或已有附件，不隐式发送。** 回执 `{requestId,status:"applied"|"failed"|"unknown",error?}`；只有 ID 对应的 applied 才记为已添加。unknown 或断线后保留完整 command；刷新重试用原 ID。同一组批注版本使用确定的 ID，供多窗口共同去重。原目标失效时必须拒绝，不能改投当前草稿。
5. `onOpenCurrentFile(originalTarget,path)` 供文件浏览器入口接续；当前文件另开，历史快照保持原样。其他组件可通过 snapshot.id / source.turnId / file.id / anchor.side / startLine 定位。独立工具宿主已移除，接入其他界面时需由宿主提供这些回调。

## 存储与失败语义

ChangeSnapshot 保存 SHA-256 身份、完整来源、基线、文件身份与内容版本、hunk 身份及两侧行号。快照按目标保存在本机独立 IndexedDB `devwisp.review.v1`，**不是服务端同步，也不是 Android 原生存储**。同一 ID 禁止被修改内容覆盖，重复采集同一快照保留最早记录时间。快照超过 4 MiB 整体拒绝，原输入不被截断。

摘要始终使用原有 JSON 序列化及 UTF-8 字节。安全上下文使用 Web Crypto SHA-256；非安全 HTTP 使用本模块的 FIPS 180-4 SHA-256 实现，输出相同的 64 字符十六进制摘要，不改变历史快照、文件／hunk 或批注提交身份。批注 ID 复用现有 `createId()`，通过 HTTP 的 getRandomValues 生成 UUID v4。

ReviewComment：`{id,target,anchor:{scope?,snapshotId,fileId,fileVersion,hunkId,side,startLine,endLine,excerpt},note,revision,updatedAt}`。行意见的 scope 省略，side 为 old / new / file，选区必须是同一 hunk 已记录的连续行。文件意见通过 `anchorForFile(snapshot,fileId)` 创建，scope 为 file，hunkId 为空、side 为 file、startLine/endLine 为 0（不代表真实行号），excerpt 仅取本次记录的 patch 或 content；附件明确说明不代表完整文件内容。二进制／仅元数据记录也可提文件意见，不假装已读取文件内容。旧行意见无需迁移。

保存使用 IndexedDB 事务比较 revision；两个页面同时改同一版只成功一个，失败页面保留编辑稿。删除也校验 revision。已读标记按快照和文件隔离。未保存备注按原目标保留在当前标签页内，切换目标后返回可继续编辑；刷新／关页前需要手动保存。已保存批注才承诺刷新恢复。

添加附件请求持久保存后才调用适配器；成功后原批注作为审阅历史保留，后续编辑会重新进入待添加。待确认请求保留旧提交快照，修改批注不会替换该请求内容。保存／容量／回执失败以错误展示，不清空批注或备注。待确认时需要 S1 提供按 requestId 查询／重试的权威回执，模块本身不能证明实际聊天已发送。

文件版本改变时提示“文件后来有了新改动”，仍定位原快照，不自动迁移行号。新旧轮的同名跨目录文件身份不同。仅有重命名元数据、二进制或缺失记录时不能新建行内批注。此模块不调用真实引擎，不写 Git、不创建 worktree。

## 验证

```
node --test src/features/review/sha256.test.mjs src/features/review/model.test.mjs src/features/review/presentation.test.mjs src/features/execution/client.test.mjs
./node_modules/.bin/tsc -p tsconfig.app.json --incremental false
DEVWISP_PLAYWRIGHT_MODULE=<已有 playwright/index.mjs> DEVWISP_CHROMIUM_EXECUTABLE=<已有 Chromium> node src/features/review/browser.test.mjs
DEVWISP_PYTHON=<已有项目 venv Python> DEVWISP_PLAYWRIGHT_MODULE=<已有 playwright/index.mjs> DEVWISP_CHROMIUM_EXECUTABLE=<已有 Chromium> node src/features/execution/http.browser.test.mjs
```

Node 测试覆盖历史内容隔离、同名路径、两侧锚点、零行新增／删除、重命名／二进制／缺失记录、普通文件、过期标记、跨目标拒绝、Markdown 围栏、超限保留与稳定请求身份。
SHA-256 测试以标准向量及 Node 独立摘要实现核对 UTF-8、块／填充边界和 4 MiB 输入；另核对原生与兼容路径的快照／文件／hunk／提交身份一致。HTTP 浏览器回归使用实际非安全 origin、临时 Git 差异和 IndexedDB，覆盖批注创建／编辑／刷新；执行部分使用实际本地 API 和命令，范围详见 execution README。
浏览器测试使用**明确标记的模块 fixture**，真实 IndexedDB 和 React，模拟执行与草稿适配器。覆盖 1280px / 390px、深浅主题切换、跨文件批注、刷新恢复、原目标隔离、待确认请求刷新后复用、已添加状态、批注编辑／回跳、双页面事务冲突、不可变快照、作业按钮双击／停止及无页面溢出。测试服务与浏览器在 finally 中关闭，临时目录删除。

主界面保留功能的回归位于 `tests/features/workbench/app.browser.mjs`，覆盖草稿、消息与文件搜索、图片标注及多窗口；审阅模块使用上面的独立组件测试。
