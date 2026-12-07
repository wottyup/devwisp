# S3 / D1 交付与接线

基线：`f64db14fb`。独立分支 `feature/s3-review-execution`，不包含主工作区用户未提交修改。
本批路径：`src/features/execution/`、`server/devwisp/features/execution/`；不修改现有终端、S0 公共文件、全局版本或忽略规则。

## S0 接入

1. 创建 `ExecutionService(runtime_directory / "execution")`，调用 `create_execution_router(service, authorize=..., resolve_target=...)` 并挂载。两个适配器是必需参数。认证沿用配对认证；目标解析必须从服务端注册表验证 connectionId / machineId / workspaceId / cwd / targetVersion，并拒绝失效目标，不能原样信任客户端 cwd。读取历史记录时不要因为旧目录被删除而拒绝合法的只读记录。
2. 宿主提供 `<ProjectActionsPanel target={verifiedTarget} client={createExecutionClient(token)} />`。client 用 memo 保持引用稳定。没有真实身份时不构造虚假默认值；新工作区身份由 D2 接续。
3. 可选 `onAppendLog(originalTarget, text)` 必须追加至原目标草稿并返回确认，不发送消息、不覆盖正文和已有附件。`onOpenTerminal(run)` 可以打开现有终端到 `run.cwd`；此作业是独立非交互进程，不能宣称附着原 PTY 或把浏览器关闭当作停止。
4. 环境引用通过 service 的 `environment_resolver(ref, target)` 显式解析；未接入时返回 unsupported，不忽略配置。解析值不会包含在 API 回执中；监督器读取后删除临时运行规格。持久目录只可由服务账户访问。

## v1 字段与真实状态

Target：`{connectionId, machineId, workspaceId, cwd, targetVersion, threadId: string|null, windowId: string|null}`。
Action：`{id, name, command, cwd: ".", platform: "any"|"linux"|"darwin"|"win32", environmentRef: string|null}`。
动作集合有 revision；跨窗口旧 revision 写入返回 `409 revision_conflict`，保留编辑稿。

所有接口使用认证 JSON 请求。POST `/api/v1/execution/actions/read`、PUT `/actions`、POST `/runs/read`、POST `/runs`（额外 actionId / requestId / allowParallel）、POST `/runs/{id}/read|stop|logs`（日志 cursor / limit）。

RunSnapshot 保存 runId、requestId、原 target、action 命令快照、实际 cwd、createdAt / startedAt / finishedAt（Unix 秒）、state、exitCode、error、logCursor。
状态：starting → running → succeeded / failed；请求停止后 stopping → stopped，真实退出码仍保留。监督器心跳丢失为 unknown，exitCode 保持 null；不自动重启命令。无法由命令推断“等待用户”或 AI 思考状态，不编造等待事件。
日志 cursor 是字节偏移，nextCursor 用于续读；单页最多 256 KiB，UTF-8 分页保留完整字符，输出不渲染 HTML。任务目录保留完整日志，未实现自动清理或空间配额。

成功示例：`{runId:"<uuid>",state:"succeeded",exitCode:0,...}`；非零退出：`{state:"failed",exitCode:7,...}`；失联：`{state:"unknown",exitCode:null,error:"Supervisor is unreachable; the command has not been re-run",...}`。
失败统一 `{detail:{code,message}}`：target_invalid、unsupported、revision_conflict、request_conflict、run_missing、invalid_cursor 等。网络无回执在客户端为 network_unknown；保留本地 requestId，刷新后重试原请求。持久存储不可写时不提交运行。

动作和请求 ID 复用现有 `createId()`：安全上下文使用 randomUUID，非安全 HTTP 使用 getRandomValues 生成 UUID v4。生成方式不改变已保存的动作或待确认请求；重试继续读取原有 requestId，收到明确回执后才解除绑定。

## 验证与范围

```
PYTHONPATH=server /mnt/data/code/devwisp/.venv/bin/python -m unittest discover -s server/devwisp/features/execution/tests -v
node --test src/features/execution/client.test.mjs
DEVWISP_PYTHON=<已有项目 venv Python> DEVWISP_PLAYWRIGHT_MODULE=<已有 playwright/index.mjs> DEVWISP_CHROMIUM_EXECUTABLE=<已有 Chromium> node src/features/execution/http.browser.test.mjs
./node_modules/.bin/tsc -p tsconfig.app.json --incremental false
```

POSIX 本地真实命令、并发去重、显式并行、服务对象重建、停止进程组、未知恢复、UTF-8 日志分页、路径隔离、认证和旧目标拒绝已覆盖。测试每次停止并等待自建作业，不启动模型或正式服务。

HTTP 浏览器回归使用非 localhost 的真实非安全 origin，确认 randomUUID / subtle 缺失而 getRandomValues 可用。资源转发到本地 Vite 和独立 FastAPI fixture；fixture 使用实际 execution 路由／服务、临时 Git 仓库及受控 shell 命令，不替换执行 client。覆盖新增／保存动作、双击、后端已执行但回执丢失、刷新后同 ID 重试、实际命令只执行一次，以及 1280 / 390px 下批注创建／编辑／刷新与原生摘要一致。fixture 认证和目标来自临时环境，不是生产接线；域名映射不等于物理 LAN 验收。浏览器子进程隔离代理环境，finally 关闭服务、停止自建作业并删除临时目录。

Windows 代码路径尚未实机验证（psutil 缺失时明确 unsupported）；原生 Android 未实施。公网访问、真实引擎、生产页面未验收。S0 的持久身份、宿主挂载、认证、现有终端入口、S1 日志草稿和 S4 实际监听地址／预览尚待接入。没有把日志中任意 URL 当作已确认的运行地址。
运行事件当前由 snapshots 和 cursor 轮询消费；通知与共享事件总线交 H/S0 适配。D2 worktree 与 D3 调度仍为后续批次。

变更分类：New Feature / MINOR，新增可追踪、可恢复的项目后台作业能力。用户可见说明在同目录 CHANGELOG.md，产品版本及总历史由 S0 汇总。
