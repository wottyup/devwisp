# 外部 Agent 接入与使用

版本：0.208.0-dev.1。变更分类：新功能。

DevWisp 后端主动请求外部 Agent。网页中的入口位于“群聊设置 → 添加成员 → 外部 Agent”。外部 Agent 需要实现 `devwisp.external-agent.http` 1.0，或在现有服务前增加适配器。

## 当前可用范围

- 添加、编辑、启停连接，设置独立 Bearer 令牌和能力、资源授权；保存后探测连接。
- 添加外部执行成员，按需填写目标项目和资源 ID。群负责人保持为原生成员。
- 群负责人派发任务，查看真实远端状态和事件；成功交付后，群负责人审核才完成群需求。
- 持久任务编号、原请求、配置版本、结果、事件和游标；刷新、断线、重启后核对原任务。
- 请求取消、答复 Agent 的结构化问题、通过配对认证代理下载产物。
- 原生群成员和旧记录继续使用原有接口。旧客户端无法修改包含外部成员的群，避免丢失配置。

外部代码写入、文件范围封存和原生工作区合并暂未开放，`project.*` 和非空 `scope.writePaths` 会明确拒绝。Docker 和网站操作需要 Agent 本身实现并获准相应能力。DevWisp 不会因连接成功而获得这些执行工具。

本次没有修改或部署 Sevencn，没有注册现网连接，也没有执行发布、容器或部署操作。Sevencn 仍需在自身服务中实现适配。

## 运行示例 Agent

在仓库根目录，使用已有 Python 环境启动：

```sh
export DEVWISP_EXAMPLE_AGENT_TOKEN='<自行生成的独立服务令牌>'
export DEVWISP_EXAMPLE_AGENT_DB='/绝对路径/example-agent.sqlite3'
PYTHONPATH=server .venv/bin/python -m uvicorn examples.external_agent:application --factory --host 127.0.0.1 --port 3012
```

Windows 可用当前项目 Python 环境运行相同模块，并使用 PowerShell 的环境变量语法设置上述变量。

在群设置中添加连接：

- 地址：`http://127.0.0.1:3012/agent/v1`。
- 令牌：上面的独立服务令牌。
- 允许能力：`example.echo`。
- 允许项目与资源：`*` 表示全部；实际业务服务按需缩小范围。

保存、探测、添加成员，并指定一位原生群负责人。选择“派任务”交给示例成员。示例只回显任务内容，声明的能力只有 `example.echo`，不会修改网站或执行系统命令。示例支持取消、持久去重和事件续读，重启后将未结束任务记为 `interrupted`。

群聊讨论只向外部成员派发以 `.read / .inspect / .logs / .query / .chat` 结尾的已授权能力；其他业务能力通过“派任务”使用。

## 第三方适配要求

完整生命周期约定见 [外部 Agent 接入接口规范](./外部Agent接入接口规范.md)，机器可读定义见 [OpenAPI](./external-agent.openapi.json)，共享数据模型见 [protocol.py](../server/devwisp/features/agent_providers/protocol.py)。

必须实现：

| 方法与路径 | 行为 |
| --- | --- |
| `GET /manifest` | 真实能力、并发限制及协议版本 |
| `PUT /tasks/{taskId}` | 认证、校验范围并持久接收；同 ID 同载荷返回原任务 |
| `GET /tasks/{taskId}` | 返回带版本号和真实执行结果的快照 |
| `GET /tasks/{taskId}/events` | 返回任务内稳定唯一、递增的持久事件及不透明游标 |
| `POST /tasks/{taskId}/cancel` | 停止实际执行层；支持先取消、后到达的派发请求 |

按功能提供 `/projects`、`/projects/{id}`、交互答复和产物下载。OpenAPI 描述核心接口；可选业务资源、交互和产物约定见完整规范。

`manifest.features` 的 `durableTasks/events/cancel` 必须为 `true`。支持本文的内嵌输入附件时增加 `inlineInputs=true`。`capabilities` 为稳定字符串 ID 数组。`agentId` 应唯一标识真实的 Agent 服务；同一服务通过多个连接接入时保持一致，用于并发约束。

任务的 `origin` 是来源元数据，可绑定群轮次、分支和尝试，也可用于独立任务。`context` 提供任务背景和返工意见；`inputs` 可包含 `{kind:"document",name,content}` 或 `{kind:"image",name,mediaType,data}`，图片数据为 Base64。模型凭据和服务令牌不进入这些字段。每个任务最多 32 MiB，原始 PDF 文件当前需要先转为文本。

连接授权、任务 `requiredCapabilities`、`scope.operations` 与 Agent 服务身份授权共同限制执行。Agent 必须在调用真实工具前再次核对操作、目标、资源版本和权限，不能依靠自然语言约束执行。

资源范围支持 `machineIds / projects / resourceIds / containers`，值为 ID 数组或 `*`。限制资源 ID 后，任务必须显式指定目标；容器能力另检查容器资源范围。项目 ID 和容器资源 ID 采用 Agent 返回的稳定编号。

## DevWisp 管理与任务 API

所有路径位于 `/api/v1`，沿用配对认证。连接管理使用规范第 5 节的接口。创建连接时提交 `token`，响应只返回 `credentialRef`；修改地址时必须设置令牌并重新探测。令牌保存在电脑端权限为 `0600` 的独立文件中，配置与历史只保存引用。

除群流程外，配对客户端也可提交独立任务：

| 方法与路径 | 用途 |
| --- | --- |
| `PUT /agent-providers/{providerId}/tasks/{taskId}` | 本地持久接收，后台按原 ID 投递 |
| `GET /agent-providers/{providerId}/tasks` | 最近 50 个本地任务 |
| `GET /agent-tasks/{taskId}` | 本地快照和连接观察状态 |
| `POST /agent-tasks/{taskId}/sync` | 立即与 Agent 核对 |
| `GET /agent-tasks/{taskId}/events?after=0&limit=100` | 本地已保存事件；`after` 是本地事件序号 |
| `POST /agent-tasks/{taskId}/cancel` | 保存取消意图并发送到执行器 |
| `POST /agent-tasks/{taskId}/decisions/{decisionId}` | 携带 `requestId/expectedRevision/answer` 答复 |
| `GET /agent-tasks/{taskId}/artifacts/{artifactId}` | 校验任务归属、大小及可选 SHA-256 后下载 |

本地任务响应包含 `snapshot` 和独立的 `observation`。`observation=unknown` 不代表任务已经失败或停止。运行中心跳超过 45 秒也显示未知，继续核对原 ID。后台轮询间隔约 2 秒，遵守远端数字秒数的 `Retry-After`。

连接禁用只阻止新任务。旧任务继续使用接收时的地址和凭据引用，以便查询与取消；远端撤销凭据后会显示连接未知。旧凭据文件作为历史任务引用保留，不能直接删除。

单页远端事件最大 256 KiB，普通响应最大 1 MiB，单个下载产物最大 64 MiB。事件与游标在同一事务提交，终态后继续补齐分页事件。游标过期保留本地记录并标记历史缺口。

## 验证

在仓库根目录运行：

```sh
PYTHONPATH=server:server/tests .venv/bin/python -m unittest test_external_agents -q
node tests/browser/externalAgents.mjs
pnpm build
```

浏览器验证覆盖桌面深色主题与手机浅色主题下的连接、添加成员、负责人限制、交互答复、日志纯文本展示、下载和停止。测试创建的临时页面和服务在结束时自动清理。
