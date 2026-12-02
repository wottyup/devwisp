# DeepSeek Harness

[English](deepseek.md) | **简体中文**

通过官方 Harness 运行时接入 DeepSeek 或兼容的第三方 API，支持单聊、并发和群聊。

## 安装与配置

完成[首次配置](../README.zh-CN.md#首次配置)即可安装包含 Harness 的服务端依赖。需要更新时，在项目目录运行：

```bash
.venv/bin/python -m pip install -r server/requirements.txt
```

Windows 使用 `.venv\Scripts\python`。

1. 打开**设置 → DeepSeek API**，新增一份具名配置。
2. 选择接口协议，填写 API 基础地址、密钥和服务商提供的模型 ID。
3. 点击**保存并应用**，再新建 **DeepSeek Harness** 对话。

支持 **OpenAI Responses**、**Anthropic Messages** 和 **OpenAI Chat Completions**。API 地址可带 `/v1`，不要包含 `/responses`、`/messages` 或 `/chat/completions`。

**测试连通性**会向表单中的每个模型发送简短的真实请求，可能产生少量费用，但不会保存或应用修改。密钥留空会保留所选配置已有的密钥。密钥保存在后端配置中；后端也接受 `DEEPSEEK_API_KEY` 和 `DEEPSEEK_BASE_URL` 环境变量。

## 模型与 Agent

可保存多个服务商配置，每份配置可添加多个模型并指定默认模型，聊天时通过模型选择器切换。**保存配置**只保存编辑；**保存并应用**从下一轮起切换服务商。单聊和群聊使用已应用的模型列表。

在新对话发送第一条消息前，可通过 **Agent** 菜单选择 **Standard**、**PTC**、**Minimal** 或 **Creator**。选定后，该对话的 Agent 固定，更换需新建对话。Minimal 不提供计划模式。

## 权限与远程工具

在输入框选择操作权限。计划模式在你批准计划前仅允许只读检查；其他审批设置决定哪些操作需要确认，不会要求每个操作都弹窗。

**设置 → SSH MCP** 中添加的服务器从下一轮起可用，并保留各自的权限和审批策略。**终端 → 交给 AI** 授权访问已连接的终端，直到你撤销授权。可加载 Harness 后端插件，但 Dev Wisp 尚未嵌入插件管理面板。

## 常见问题

连接失败时，核对协议、API 基础地址、模型 ID 和密钥。新增模型未显示时，先应用对应配置，再打开模型选择器。服务重启后会话历史保留，Harness 进程内部的 shell 状态不会保留。

不支持 AVX 的 Linux x64 主机若在启动时报告 Harness `flock` 扩展错误，可运行兼容修复：

```bash
.venv/bin/python scripts/repair-harness-flock.py
```

此修复需要 C 编译器和 Node.js 头文件。

[返回项目介绍](../README.zh-CN.md)
