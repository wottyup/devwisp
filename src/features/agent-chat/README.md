# 外部 Agent 单聊

网页端可直接与已连接的外部 Agent 对话，无需创建协作群或选择群负责人。电脑与手机浏览器使用同一入口；本次未增加原生 Android 客户端入口。

## 使用

1. 展开对话列表，点击「Agent 单聊」旁的 `+`，或点击侧栏「新建对话」后选择机器人图标「新建 Agent 单聊」。
2. 在现有连接下点击「开始对话」。新连接可在这里添加、设置授权范围并探测。
   连接只授权指定项目或容器时，先展开「限定目标（可选）」，填写对应项目和资源 ID。
3. 发送指令，例如「检查本机所有容器的运行与健康状态」，随后可继续问「把它的最近日志发给我」。
4. 历史保存在服务端，从侧栏重新打开即可继续。执行中可停止，回复下方可查看执行记录及下载交付文件。

连接与群模式共用，授权能力和资源限制继续生效。当前 Sevencn 连接可查询和管理网站内容、导入 GitHub APK 及图片、查看本机容器与日志，并执行授权的容器启停；尚不支持任意终端命令、代码修改或构建部署。群成员与单聊历史相互独立。

## 接口

以下接口沿用 DevWisp 配对认证，后端升级后需要重启加载：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/agent-chats` | 最近的独立对话 |
| PUT | `/api/v1/agent-chats/{chatId}` | 使用客户端 UUID 创建对话，接收 `providerId`、可选 `projectId` 和 `resourceIds` |
| GET | `/api/v1/agent-chats/{chatId}` | 读取最近 50 条消息及任务状态；`before` 查询更早消息 |
| PUT | `/api/v1/agent-chats/{chatId}/messages/{messageId}` | 使用客户端 UUID 幂等发送 `{ "text": "指令" }` |

每条消息对应一个持久外部任务。消息与任务在同一事务中记录；响应丢失时，相同 ID 和文本复用回执，改变文本则拒绝。同一单聊同时只接受一条执行中的消息，多个对话仍共享服务声明的并发限制。

后续消息携带本对话最近 8 轮用户与助手历史，最长约 40 KB；历史工具摘要仅用于定位，执行写操作前仍需重新读取目标。外部服务需理解 `origin.kind=direct_chat`、`origin.chatId` 和 `context.conversation`，Sevencn 从 `3.3.0-dev.4` 开始支持。第三方 Agent 是否保留连续对话取决于其实现。

执行详情、停止、交互答复及下载复用 `/api/v1/agent-tasks`。当前输入框支持文字与链接；附件能力及下载大小限制沿用既有外部 Agent 通道。

## 验证

```sh
PYTHONPATH=server:server/tests .venv/bin/python -m unittest test_agent_chats test_external_agents -q
node src/features/agent-chat/browser.test.mjs
```

浏览器测试使用实际 App 入口和隔离的 HTTP/WebSocket 样例，验证电脑与手机浏览器中的新建、连续消息、刷新恢复、回执丢失后不重复执行、停止、文件下载和返回原有单聊，并检查创建失败重试。临时页面及浏览器进程在结束时清理，不修改网站内容或真实容器。
