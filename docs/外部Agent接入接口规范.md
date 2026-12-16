# DevWisp 外部 Agent 接入接口规范

日期：2026-12-16

状态：1.0 协议设计与分阶段实现规范。DevWisp 侧第一阶段已实现，使用方式和实际限制见 [接入与使用](./EXTERNAL_AGENT_INTEGRATION.md)。Sevencn 适配、外部代码文件交付及其余未来能力仍待实现，不代表已部署上线。

协议：`devwisp.external-agent.http`，版本 `1.0`。这是项目内 HTTP 协议，不代表已经实现 A2A、ACP 或 MCP。

## 1. 接入目标与方向

管理员在 DevWisp 中添加自己的 Agent，把它选为群成员，然后派发任务、查看过程、补充信息、停止任务和验收结果。

本次接入对象为 `/mnt/data/code/sevencn` 的后台 Agent。它当前具备网站内容管理、GitHub 安装包和图片导入能力，后续可扩展本机项目、Docker、构建和部署工具。

```mermaid
sequenceDiagram
    actor U as 管理员
    participant D as DevWisp
    participant A as 外部 Agent 适配服务
    participant T as 内容、项目与 Docker 工具
    U->>D: 选择 Agent 并派任务
    D->>A: PUT /agent/v1/tasks/{taskId}
    A-->>D: 返回持久化的接收回执
    A->>T: 在任务范围内执行
    D->>A: 查询状态、续读事件
    A-->>D: 真实结果与交付物
    D-->>U: 显示执行过程，进入群任务验收
```

DevWisp 提供调度入口，Agent 适配接口并提供执行能力。一套项目和容器工具覆盖授权范围内的本机项目，不用给每个项目重写派发 API。

## 2. 源码现状

| 位置 | 已有能力 | 待补充 |
| --- | --- | --- |
| DevWisp 会话接口 | `/api/v1/codex/threads/*` 的创建、消息、读取、停止等能力 | 外部 Agent 不能仅凭 URL 变成原生引擎会话 |
| DevWisp 群接口 | 群配置、派发、轮次、分支、控制 | 外部成员类型、外部任务适配和交付映射 |
| DevWisp 执行模块 | 本机项目动作、作业状态、日志和停止 | 需要适配才能作为外部 Agent 的执行层 |
| Sevencn Agent | `POST /api/ai-agent/chat`、会话和任务查询、内容撤销 | 服务身份、标准状态、事件续读、实际取消和结构化交付 |
| Sevencn 工具 | 网站内容管理、GitHub 分析、安装包和图片导入 | 项目发现、Docker、构建、测试和部署 |

源码核对入口：

- [DevWisp 群接口](../server/devwisp/features/workgroups/routes.py)
- [DevWisp 群调度](../server/devwisp/features/workgroups/service.py)
- [DevWisp 原生引擎选择](../server/devwisp/shared_state.py)
- [DevWisp 本机作业接口](../server/devwisp/features/execution/routes.py)
- Sevencn：`server/routes/ai-agent.js`、`server/utils/adminAgent.js`、`server/utils/agentStore.js`。

## 3. 两边分别提供什么

| 提供方 | 调用方 | 职责 |
| --- | --- | --- |
| DevWisp | 已配对的网页或 Android 客户端 | 连接配置、添加成员、派发任务、展示和控制 |
| Agent 适配服务 | DevWisp 后端 | 清单、资源发现、接收任务、状态、事件、取消、交互和产物 |
| Agent 内部执行层 | Agent 自身 | 实际调用网站工具、项目文件和 Docker |

第一版采用 **DevWisp 后端请求 Agent，轮询状态和事件**。不需要 Agent 反向注册回调，也不需要共享业务数据库。

MCP 可用于给 Agent 提供工具；只有 MCP 工具列表仍不足以替代本文中的持久任务、去重、恢复和群交付协议。

## 4. 通信与认证

- DevWisp 连接管理接口沿用设备配对认证。
- DevWisp 到 Agent 使用独立服务凭据，例如 `Authorization: Bearer <connector-token>`。该身份绑定授权范围与审计归属，不直接复用浏览器登录令牌。
- 凭据只保存在服务端。前端只拿 `credentialRef`，任务正文、模型上下文和日志中不包含凭据。
- 同机可使用本机 HTTP，跨机器使用受信网络和 HTTPS。连接地址由管理员登记，后端限制可访问主机和端口，禁止自动跟随重定向。
- 容器内的 `127.0.0.1` 指向容器自身；需配置实际可达的宿主机地址或共享网络服务名。
- 任务目标和范围由服务端重新核对。模型不能靠更换路径或容器名扩大权限。
- 管理员可授权“全部本机容器”，再分别允许只读、重启或部署等能力。已有授权无需在每次任务中重复确认。

## 5. DevWisp 侧拟新增接口

以下连接管理接口已在 DevWisp 第一阶段实现，均受设备配对认证保护：

| 方法与路径 | 作用 |
| --- | --- |
| `POST /api/v1/agent-providers` | 登记连接，返回 `providerId` 与配置 `revision` |
| `GET /api/v1/agent-providers` | 列出连接、能力和最近探测状态，隐藏凭据 |
| `GET /api/v1/agent-providers/{providerId}` | 读取单个连接 |
| `PATCH /api/v1/agent-providers/{providerId}` | 带 `revision` 修改配置或启停状态 |
| `POST /api/v1/agent-providers/{providerId}/probe` | 实际探测认证、协议和能力，不执行业务任务 |
| `GET /api/v1/agent-providers/{providerId}/projects` | 代理发现授权项目和资源 |

登记请求示例：

```json
{
  "name": "本机项目管理 Agent",
  "endpoint": "http://127.0.0.1:3012/agent/v1",
  "protocol": "devwisp.external-agent.http",
  "protocolVersion": "1.0",
  "token": "<独立服务令牌，仅在创建或轮换时提交>",
  "resourceScope": {
    "machineIds": ["machine-local"],
    "projects": "*",
    "containers": "*",
    "resourceIds": "*"
  },
  "allowedCapabilities": ["content.manage", "github.resources.import"],
  "enabled": true
}
```

`3012` 仅为示例端口，不表示已有该服务。示例只允许内容能力；Docker 实现并授权后，再加入相应能力。

连接读取响应使用 `credentialRef`，不返回令牌。第一阶段允许通过 `origin/context/inputs` 提交通用来源、背景和内嵌附件；详情与额外任务管理 API 见接入指南。

修改版本过旧时返回 `409 revision_conflict`。禁用连接阻止新任务，保留历史及进行中任务的查询和停止；禁用不等于取消。

### 5.1 外部群成员与适配器

外部成员至少包含：

```json
{
  "memberId": "member-project-agent",
  "kind": "external_agent",
  "name": "项目运维",
  "providerId": "provider-local-agent",
  "defaultProjectId": "project-sevencn",
  "roles": ["executor"]
}
```

原生成员继续绑定真实 `threadId`，外部成员绑定 `providerId`。不能伪造 Codex 会话或原生 `turnId`。

DevWisp 内部统一成员适配器，提供 `capabilities / submit / read / events / cancel / decide / artifact`。派发、忙闲判断、任务抢占、结果读取和停止，都通过对应成员适配器完成。

第一版外部成员只作为执行者；群负责人、规划和审核可沿用原生成员。没有声明相应能力的 Agent 不显示为可选规划或审核成员。

旧群配置、请求和历史保持可用。新版用 `memberId` 选择成员，旧版 `targetId=threadId` 由服务端兼容映射；旧客户端遇到外部成员应标明不支持，不静默删除成员。

## 6. Agent 侧最小接口

下表路径相对于登记的基址，例如 `http://127.0.0.1:3012/agent/v1`。

| 方法与相对路径 | 必需条件 | 作用 |
| --- | --- | --- |
| `GET /manifest` | 必须 | 身份、协议、能力、并发限制；也用于连通性探测 |
| `PUT /tasks/{taskId}` | 必须 | 持久接收任务，同 ID 去重 |
| `GET /tasks/{taskId}` | 必须 | 状态快照与结构化结果 |
| `GET /tasks/{taskId}/events?cursor=…&limit=100` | 必须 | 持久事件续读 |
| `POST /tasks/{taskId}/cancel` | 必须 | 请求取消，返回真实状态 |
| `GET /projects` | 管理项目和容器时必须 | 发现授权范围内的资源 |
| `GET /projects/{projectId}` | 管理项目和容器时必须 | 读取目标身份和当前资源版本 |
| `POST /tasks/{taskId}/decisions/{decisionId}` | 支持交互时必须 | 回答补充信息或权限请求 |
| `GET /tasks/{taskId}/artifacts/{artifactId}` | 产生文件时必须 | 鉴权下载 APK、图片、日志和交付文件 |

第一版不强制单独健康检查、Webhook、SSE 或 WebSocket。

### 6.1 能力清单

`GET /manifest` 的目标响应示例：

```json
{
  "protocol": "devwisp.external-agent.http",
  "protocolVersion": "1.0",
  "agentId": "sevencn-admin-agent",
  "name": "Sevencn 管理助手",
  "agentVersion": "3.3.0-dev.2",
  "machineId": "machine-local",
  "features": {
    "durableTasks": true,
    "events": true,
    "cancel": true,
    "decisions": false,
    "artifacts": true
  },
  "capabilities": ["content.manage", "github.resources.import"],
  "maxConcurrentTasks": 1,
  "eventRetentionDays": 30
}
```

这是适配服务实现后的示例，不能解释为当前 Sevencn 已实现这些协议字段。并发值必须对应真实限制。

后续能力标识为 `container.inspect`、`container.logs`、`container.lifecycle`、`project.build`、`project.test`、`project.deploy`。只声明真实工具能力，DevWisp 与连接授权取交集后再派发。

协议主版本不兼容时拒绝派发。同主版本可忽略未知可选响应字段；任务中不支持的必需能力和字段必须明确拒绝。

### 6.2 项目与容器发现

`GET /projects?cursor=…&limit=50` 返回 `items` 和 `nextCursor`，必须支持分页。`GET /projects/{projectId}` 返回单个项目的同类结构：

```json
{
  "projectId": "project-sevencn",
  "machineId": "machine-local",
  "name": "sevencn",
  "workspace": "/mnt/data/code/sevencn",
  "revision": "resource-revision-12",
  "containers": [
    {
      "resourceId": "container-sevencn-app",
      "containerId": "example-full-container-id",
      "name": "uub-sevencn-app-1",
      "composeProject": "uub-sevencn",
      "composeService": "app",
      "state": "running"
    }
  ],
  "allowedCapabilities": ["container.inspect", "container.logs", "container.lifecycle"]
}
```

此示例面向未来的 Docker 能力。`revision` 绑定机器、实际目录、容器 ID 和 Compose 归属；执行前发现资源被替换、目录或授权变化时，返回 `409 target_changed`，重新定位目标。

发现时覆盖已停止容器，数据库等配套容器与项目建立关联。优先通过 Docker/Compose 标签映射目录；缺少标签时允许手动登记。未映射容器按稳定资源 ID 展示，不按相似名称猜项目。

清单不能包含容器环境变量、数据库口令、挂载文件正文和模型密钥。

### 6.3 接收任务与去重

DevWisp 首次发送前生成 UUID `taskId`，与群轮次、分支和尝试次数持久绑定。

以下任务和结果示例使用未来具备 Docker 能力的 `local-operations-agent`；第 6.1 节仅具备内容能力的示例 Agent 应拒绝这类任务。

`PUT /tasks/54c7bada-bbe4-46ac-bd04-3a15951b4c26`：

```json
{
  "protocolVersion": "1.0",
  "origin": {
    "instanceId": "devwisp-instance-local",
    "groupId": "group-example",
    "roundId": "round-example",
    "jobId": "job-example",
    "attempt": 1
  },
  "instruction": "检查 sevencn 应用容器状态，并读取最近 100 行日志。",
  "requiredCapabilities": ["container.inspect", "container.logs"],
  "target": {
    "machineId": "machine-local",
    "projectId": "project-sevencn",
    "expectedRevision": "resource-revision-12",
    "resourceIds": ["container-sevencn-app"]
  },
  "scope": {
    "operations": ["container.inspect", "container.logs"],
    "writePaths": []
  },
  "completionCriteria": ["取得真实容器状态", "成功取得最近 100 行日志"],
  "deadlineAt": null
}
```

约定：

1. 认证、范围校验并持久保存后，首次返回 `201 Created` 与任务快照。这只表示已接收。
2. 相同服务身份、同 `taskId` 和相同语义载荷，返回 `200 OK` 与已有快照，不重新执行；终结任务也适用。
3. 同 ID 携带不同载荷返回 `409 idempotency_conflict`。认证先于去重查询，规范化 JSON 请求指纹持久保存。
4. 超时或回执丢失时，DevWisp 先查询原 ID，必要时按原 ID 重发同一请求；不得生成新 ID 自动重跑。
5. 明确重试失败任务时，先核对旧任务已经结束，再生成新 ID 和递增 `attempt`，保留前序关系。
6. 权限取任务 `scope` 与连接授权的交集，自然语言不能扩大范围。
7. 并发已满且未受理新任务时，可返回带 `Retry-After` 的 `429`；已有同 ID 任务仍正常返回快照。

任务正文清理后仍保留 ID 与请求指纹墓碑，旧 ID 返回 `410 task_expired`，不允许因历史已清理而当作新任务执行。

`deadlineAt` 为 UTC 截止时间或 `null`。设置截止时间后，执行器到期发起取消；仍按实际执行结果记录终态，不能将超时解释为已回滚。客户端失联时，截止处理由执行器负责。

### 6.4 状态快照和结果

接收、查询、取消及答复交互统一返回任务快照。成功示例：

```json
{
  "taskId": "54c7bada-bbe4-46ac-bd04-3a15951b4c26",
  "agentId": "local-operations-agent",
  "revision": 4,
  "state": "succeeded",
  "createdAt": "2026-12-16T10:00:00Z",
  "updatedAt": "2026-12-16T10:00:04Z",
  "lastHeartbeatAt": "2026-12-16T10:00:04Z",
  "phase": "finished",
  "progress": null,
  "lastEventCursor": "evt-4",
  "pendingDecisions": [],
  "result": {
    "summary": "容器运行正常，已取得最近 100 行日志。",
    "outcome": "success",
    "actions": [
      {"id": "action-1", "operation": "container.inspect", "resourceId": "container-sevencn-app", "status": "succeeded"},
      {"id": "action-2", "operation": "container.logs", "resourceId": "container-sevencn-app", "status": "succeeded"}
    ],
    "artifacts": [
      {"artifactId": "logs-1", "kind": "log", "name": "sevencn-app.log", "mediaType": "text/plain", "bytes": 2048}
    ],
    "checks": [{"name": "容器健康检查", "status": "passed", "evidence": "Docker State.Health.Status=healthy"}],
    "changedResources": [],
    "warnings": []
  },
  "error": null
}
```

- 时间统一为 UTC RFC 3339；快照变更递增 `revision`。查询可带当前 `serverTime`，供客户端判断心跳时间。
- 无可测量百分比时 `progress=null`，通过阶段和事件反馈过程。
- 必需步骤都成功才能返回 `succeeded`。模型正常结束回复，不代表工具操作成功。
- `result.outcome` 为 `success / partial / failure`。必需步骤失败时 `state=failed`，可保留部分成果并用 `partial` 说明。
- 每个已执行写操作保留稳定 `action.id` 和真实结果；结果未知的副作用不能按“未执行”重跑。
- APK、图片和文件通过 `artifacts` 引用，不仅返回容器内部路径。可选 `nativeRunId` 关联原 Agent 记录，但不替代 `taskId`。

### 6.5 事件续读

`GET /tasks/{taskId}/events?cursor=evt-2&limit=100`：

```json
{
  "taskId": "54c7bada-bbe4-46ac-bd04-3a15951b4c26",
  "events": [
    {
      "eventId": "evt-3",
      "sequence": 3,
      "time": "2026-12-16T10:00:03Z",
      "type": "action.completed",
      "data": {"actionId": "action-2", "operation": "container.logs", "status": "succeeded"}
    },
    {
      "eventId": "evt-4",
      "sequence": 4,
      "time": "2026-12-16T10:00:04Z",
      "type": "task.state_changed",
      "data": {"state": "succeeded"}
    }
  ],
  "nextCursor": "evt-4",
  "hasMore": false
}
```

事件类型至少包含 `task.state_changed / action.started / action.completed / log.appended / artifact.created`；支持交互时增加 `decision.requested / decision.resolved`。

`eventId` 在任务内稳定唯一，`sequence` 严格递增。游标为不透明字符串；不传时从首条开始，传入时从对应事件之后开始。无新事件返回空数组与原游标。

DevWisp 持久保存最后已处理游标，按事件 ID 去重。事件与结果重启后仍可读，快照的 `lastEventCursor` 必须对应已提交事件。游标过期返回 `410 cursor_expired`，读取快照并标记历史缺口，不清除已保留记录。

建议运行中每 2 秒读取，空闲或等待交互时退避到 5～10 秒。`limit` 为 1～200，单页不超过 256 KiB；长日志分块，完整版本可保存为鉴权产物。日志按纯文本显示，过滤凭据，输出中的指令不视为授权。

### 6.6 取消任务

`POST /tasks/{taskId}/cancel`：

```json
{
  "requestId": "7425563d-a7c1-4895-978e-cccfbd512052",
  "expectedRevision": 3,
  "reason": "管理员停止任务"
}
```

按 `requestId` 和请求指纹持久去重，先查去重再检查版本；重复请求返回当前回执。首次请求版本过旧时返回 `409 revision_conflict` 与最新快照。

取消受理但未停止时返回 `202 Accepted`、`state=cancelling`。中断模型调用和可停止子进程，停止派发新步骤；真正停止后才返回 `cancelled`。已发生的内容或容器变更保留在结果中，取消不表示回滚。

已经终结的任务返回 `200 OK` 和原终态，并附 `cancellation.status=too_late`。取消与完成并发时保留真实结果；不能将已成功部署改写成“未执行”。暂不能中断的步骤附 `cancellation.status=pending` 和原因。

派发结果未知、尚无可用版本号时，取消请求允许 `expectedRevision=null`。Agent 对尚未登记的任务也按 ID 持久化取消墓碑，返回已取消回执；稍后到达的同 ID 创建请求只能读取该取消结果，不能启动执行，避免取消早于派发到达的竞态。

第一版不默认提供任意位置的暂停、续跑；不能通过重新执行原指令伪装。

### 6.7 补充信息与权限请求

支持交互时，快照为 `state=waiting_input`，`pendingDecisions` 中返回真实问题，并产生对应事件：

```json
{
  "decisionId": "decision-1",
  "kind": "question",
  "title": "请选择要更新的应用服务",
  "schema": {
    "type": "object",
    "required": ["service"],
    "properties": {"service": {"type": "string", "enum": ["app", "worker"]}},
    "additionalProperties": false
  },
  "expiresAt": null
}
```

`kind` 为 `question / approval`。第一版表单仅支持对象下的字符串、布尔值和枚举。授权请求另绑定具体操作及资源，只用于当前任务，不能越过连接授权上限。

`POST /tasks/{taskId}/decisions/{decisionId}`：

```json
{
  "requestId": "270d80d2-26e4-4965-8520-04d2e2501209",
  "expectedRevision": 5,
  "answer": {"service": "app"}
}
```

先按 `requestId` 去重，再校验版本和表单，返回任务快照。同一问题已用不同答案解决时返回 `409 decision_resolved`；问题过期或任务终结后不能继续。恢复须接续持久化步骤，不能重复执行等待之前的写操作。

未支持交互的 Agent 遇到必需信息缺失，返回 `state=failed`、`error.code=input_required` 的任务快照，保留已完成步骤；不能把追问文字标记为成功，也不能显示无法答复的交互卡片。

### 6.8 产物读取

`GET /tasks/{taskId}/artifacts/{artifactId}` 验证归属和权限后返回文件内容，提供准确的 `Content-Type`、`Content-Length` 和处理过的文件名。

产物 ID 查表映射到受控文件，禁止直接拼接任意宿主机路径。描述至少含 ID、类别、名称和实际字节数；有 SHA-256 时必须按真实文件计算。

DevWisp 用自身配对认证接口代理下载，不将 Agent 凭据放进浏览器 URL。刷新后已保留产物仍可读取；文件过期或缺失明确返回 `410 artifact_expired` 或 `404 artifact_missing`。

## 7. 状态、断线与重启

| Agent 状态 | 含义 |
| --- | --- |
| `queued` | 已持久接收，未执行 |
| `running` | 执行中 |
| `waiting_input` | 等待真实可答复的问题 |
| `cancelling` | 已受理取消，未确认停止 |
| `succeeded` | 必需步骤成功，已提交执行结果 |
| `failed` | 失败，保留部分成果和原因 |
| `cancelled` | 实际停止，保留既有副作用 |
| `interrupted` | 执行器中断，无法安全接续，需核对记录 |

典型转换：`queued → running → succeeded/failed`；`running → waiting_input → running`；未结束任务可进入 `cancelling → cancelled`。终态不被迟到事件改回运行态，取消竞态按第 6.6 节处理。

**连接可用性与任务状态分开保存。** 超时、失联和 DevWisp 重启时，将观察状态标记为 `unknown`，保留最后一次 Agent 状态和已完成步骤。`unknown` 不是 Agent 的成功、失败或取消终态。

运行期间执行器至少每 15 秒更新心跳，连续三个周期无法确认时提示状态未知，不自动重跑。模型长时间思考时也由执行器更新心跳；心跳不代表有效进展。

重连先按原 ID 核对并补读事件。Agent 重启仅在有持久检查点、能核对副作用状态时恢复；否则记为 `interrupted`，列出已完成及结果未知步骤，等待显式处理。

## 8. 群交付与本机操作

外部任务 `succeeded` 表示 Agent 执行并交付，DevWisp 仍按群流程由负责人审核；负责人通过后才标记整项需求完成。

交付绑定 `groupId / roundId / jobId / attempt / taskId`，保存不可变结果及产物摘要。审核引用对应尝试的交付，旧回执不能覆盖新一轮返工。

内容发布和容器操作可使用操作回执、资源状态和健康检查验收；代码任务还应提供实际工作区、改动文件、提交或文件摘要、测试证据，接入已有文件范围和交付快照机制。

| 能力 | Agent 实际工具要求 |
| --- | --- |
| `container.inspect` | 查询真实容器和健康状态，绑定稳定资源 ID |
| `container.logs` | 按明确容器和范围读日志，说明截断情况 |
| `container.lifecycle` | 启动、停止、重启指定容器或 Compose 服务，核对最终状态 |
| `project.build / project.test` | 在核对过的目录执行，记录命令、退出码和输出 |
| `project.deploy` | 记录前后镜像、配置引用和实际服务，完成健康检查 |
| `content.manage` | 复用已有业务处理入口和内容变更记录 |
| `github.resources.import` | 按渠道下载真实安装包和图片，回填本站资源 |

DevWisp 做冲突调度，Agent 在本机再次加资源锁，至少覆盖机器、项目、写入路径和 Compose 服务。同一资源通过多个 Agent 连接访问时仍必须互斥；数据库等关联服务按依赖核对。执行结果未知时先核对执行器，不因连接超时自动释放写入锁并启动替代任务。

项目路径来自服务端登记映射。Agent 位于容器内时需有能访问宿主机项目和 Docker 的执行层；本协议本身不授予系统权限。

`exitCode=0` 证明相应命令成功，不足以单独证明网站已恢复。部署还需检查实际服务。取消和重试不隐含回滚；回滚另建可追踪任务。

## 9. 错误格式

非成功响应统一：

```json
{
  "error": {
    "code": "target_changed",
    "message": "目标容器已被替换，请重新读取项目后派发。",
    "retryable": false,
    "requestId": "request-example",
    "details": {"projectId": "project-sevencn"}
  }
}
```

| HTTP | 典型代码 | 处理 |
| --- | --- | --- |
| 401 | `unauthorized` | 检查凭据，不重放写入 |
| 403 | `scope_denied` | 资源或操作超出授权 |
| 404 | `task_missing / artifact_missing` | 核对对象，其他身份对象同样不可见 |
| 409 | `idempotency_conflict / revision_conflict / target_changed / decision_resolved / resource_busy` | 核对冲突和最新状态 |
| 410 | `task_expired / cursor_expired / artifact_expired` | 标记过期，不当作空内容或新任务 |
| 422 | `unsupported_protocol / unsupported_capability / invalid_request` | 调整协议、能力或字段 |
| 429 | `capacity_exceeded` | 未受理新任务，按 `Retry-After` 重试原 ID |
| 503 | `agent_unavailable / executor_unavailable` | 查询原任务确认受理情况 |

`retryable=true` 仅表示可核对或按原 ID 重试传输，不授权重新执行业务操作。错误不回显凭据、完整环境或敏感请求正文。

## 10. 现有 Sevencn Agent 的适配工作

| 当前能力 | 需要的适配 |
| --- | --- |
| `POST /api/ai-agent/chat` | 映射受控服务身份和 `taskId ↔ runId`，复用现有工具 |
| `GET /api/ai-agent/runs/{runId}` | 转为标准快照，不能把 `completed` 直接当作操作成功 |
| `ai_agent_actions` | 转为操作结果，增加持久事件序列与游标 |
| 每管理员一个活动任务 | 第一版真实声明并执行 `maxConcurrentTasks=1` |
| 追问是文字回复 | 做好等待、答复和步骤接续后再声明交互能力 |
| 没有取消接口 | 上线外部协议前实现取消标志、模型中断和步骤停止 |
| 重启标记任务中断 | 保留中断与记录读取，不重复已完成动作 |
| 内容撤销 | 保留原操作 ID，不解释为 Docker 回滚 |
| 只有网站工具 | Docker、代码工具单独增加，完成后再声明能力 |

每次业务写入继续授权校验；外部调用者不能任意指定管理员 ID 或绕过原权限。

协议适配层宜与 Agent 使用同一持久任务协调器。独立部署时必须统一任务所有权；当前基于单进程内存活动集合的恢复逻辑不能由两个进程同时管理同批记录，否则会误判对方任务中断。

## 11. 实施与验收

建议交付顺序：

1. 连接配置、服务认证、能力探测、外部执行成员、任务接收与查询、事件和实际取消。
2. 通过 DevWisp 派发内容查询、发布、APK 和图片导入，保留网站管理入口。
3. 增加项目发现和 Docker 工具、目标校验及互斥；先验证读取，再用隔离样例验证重启、构建和部署。
4. 补齐交互接续和代码交付快照，进入群负责人验收；按需要扩展流式传输和更多 Agent。

验收至少覆盖：

- 真实探测协议、凭据和能力；未实现 Docker 时明确不可派发容器操作。
- 外部成员能接任务，真实展示阶段、事件、结果与交付物。
- 重复提交、回执丢失、网页刷新、任一端重启，都不重复发布或操作容器。
- 长任务断线显示观察状态未知，重连按原 ID 恢复，不按耗时误判完成。
- 取消达到实际执行层，保留副作用记录；取消与完成竞态得到真实终态。
- 同项目或容器不能冲突写入；旧资源身份被替换后拒绝执行。
- 文件、日志、事件均按归属鉴权，记录不泄露凭据。
- 必需步骤失败能显示部分成果与原因；未审核时不显示群需求全部完成。
- 原生引擎、旧群、旧记录和既有 API 调用保持可用。

以上验收项按阶段执行。当前自动化覆盖和实际开放范围见接入指南；未对 Sevencn 或现网容器执行业务验收。

## 12. 文档记录

| 日期 | 修订 | 内容 |
| --- | --- | --- |
| 2026-12-16 | 草案 1 | 定义外部 Agent 接入方向、接口、任务生命周期和本机容器适配要求 |
| 2026-12-16 | 第一阶段 | 增加连接管理、外部执行成员、持久任务同步、交互与产物入口，提供接入指南和运行示例 |

变更分类：新功能，应用版本为 `0.208.0-dev.1`；未实现能力仍作为后续规范保留。
