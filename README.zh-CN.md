# DevWisp

[English](README.md) | **简体中文**

<p align="center"><img src="public/devwisp-robot.svg" alt="DevWisp 机器人标志" width="96"></p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/package-json/v/wottyup/devwisp?label=web%20version&amp;style=flat-square" alt="网页版本"></a>
  <a href="https://github.com/wottyup/devwisp/stargazers"><img src="https://img.shields.io/github/stars/wottyup/devwisp?style=flat-square" alt="GitHub 收藏数"></a>
  <a href="https://github.com/wottyup/devwisp/forks"><img src="https://img.shields.io/github/forks/wottyup/devwisp?style=flat-square" alt="GitHub 派生数"></a>
  <a href="https://github.com/wottyup/devwisp/issues"><img src="https://img.shields.io/github/issues/wottyup/devwisp?style=flat-square" alt="待处理的问题"></a>
  <a href="https://github.com/wottyup/devwisp/commits/main"><img src="https://img.shields.io/github/last-commit/wottyup/devwisp?style=flat-square" alt="最近提交"></a>
</p>
<p align="center">
  <a href="android/app/build.gradle"><img src="https://img.shields.io/badge/Android-8.0%2B%20%28API%2026%29-3DDC84?logo=android&amp;logoColor=white&amp;style=flat-square" alt="Android 8.0 及以上版本"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/React-19-149ECA?logo=react&amp;logoColor=white&amp;style=flat-square" alt="React 19"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Vite-7-646CFF?logo=vite&amp;logoColor=white&amp;style=flat-square" alt="Vite 7"></a>
  <a href="server/requirements.txt"><img src="https://img.shields.io/badge/FastAPI-Python-009688?logo=fastapi&amp;logoColor=white&amp;style=flat-square" alt="FastAPI Python 后端"></a>
  <a href="android/build.gradle"><img src="https://img.shields.io/badge/Kotlin-2.0.21-7F52FF?logo=kotlin&amp;logoColor=white&amp;style=flat-square" alt="Kotlin 2.0.21"></a>
</p>

DevWisp 是一个聚合 Codex、Claude Code、DeepSeek Harness、Antigravity 等 AI 编程工具的远程开发工作台。配合自行配置的内网穿透或组网服务，你可以通过浏览器或 [Android 原生应用](android/README.md)从外网连接家中或办公室的开发电脑，管理和恢复编程会话，使用电脑上已接入的开发工具。项目、开发环境和任务执行仍保留在开发电脑上。

使用支持的引擎时，可以授权 AI 接管内置终端，协助执行命令、排查故障和处理远程服务器任务。SSH 连接由本机管理，无需在对话中提供登录密码。跨模式的多会话、多窗口可以并行使用，将代码开发、文件操作和服务器运维集中在一个专注的工作台中。

[官方网站](https://d.wotty.org) · [更新与版本](CHANGELOG.md) · [问题反馈](https://github.com/wottyup/devwisp/issues)

## 功能演示

点击下方播放器观看中文演示，也可通过**打开视频**单独播放。

| 多模式并发 | 群模式 |
| --- | --- |
| <video controls src="site/media/modes.mp4" width="440"><a href="https://d.wotty.org/demos/modes.mp4"><img src="site/media/modes.webp" alt="Codex、Claude Code、DeepSeek Harness 和 Antigravity 并发开发搜索功能" width="440"></a></video><br>[打开视频](https://d.wotty.org/demos/modes.mp4)<br>多种 AI 模式一起开发，最多同时打开十个聊天窗口。 | <video controls src="site/media/group.mp4" width="440"><a href="https://d.wotty.org/demos/group.mp4"><img src="site/media/group.webp" alt="群成员并行开发，并将成果交给负责人验收" width="440"></a></video><br>[打开视频](https://d.wotty.org/demos/group.mp4)<br>在群里派任务，跟进并行开发、返工和负责人验收。 |

| 引用旧计划 | 聊天翻译 |
| --- | --- |
| <video controls src="site/media/plan.mp4" width="440"><a href="https://d.wotty.org/demos/plan.mp4"><img src="site/media/plan.webp" alt="在新建的 Codex 对话中引用之前的计划" width="440"></a></video><br>[打开视频](https://d.wotty.org/demos/plan.mp4)<br>引用之前的对话，在新聊天里接着实现原计划。 | <video controls src="site/media/translation.mp4" width="440"><a href="https://d.wotty.org/demos/translation.mp4"><img src="site/media/translation.webp" alt="发送前预览英文译文，收到回复后查看中文与英文原文" width="440"></a></video><br>[打开视频](https://d.wotty.org/demos/translation.mp4)<br>发送前预览译文，阅读 AI 回复时随时对照原文。 |

| AI 接管终端 | 手机接着聊 |
| --- | --- |
| <video controls src="site/media/terminal.mp4" width="440"><a href="https://d.wotty.org/demos/terminal.mp4"><img src="site/media/terminal.webp" alt="自行完成 SSH 登录，再将已连接的终端交给 AI" width="440"></a></video><br>[打开视频](https://d.wotty.org/demos/terminal.mp4)<br>你输密码，AI 干活，执行过程在终端里可见。 | <video controls src="site/media/android.mp4" width="220"><a href="https://d.wotty.org/demos/android.mp4"><img src="site/media/android.webp" alt="在 Android 应用中打开电脑上的搜索逻辑原对话" width="110"></a></video><br>[打开视频](https://d.wotty.org/demos/android.mp4)<br>打开电脑上的原对话，追加需求，再用手机内置浏览器预览验收。 |

## 主要功能

- 新建和恢复对话、查看回复与工具活动，并同时使用多个聊天窗口。
- 在协作群中派任务，由成员并行执行、群负责人审核和安排返工；单聊与群聊可并窗使用。
- 与已连接的外部 Agent 直接对话，或将其添加为群执行成员；可用操作由连接声明的能力与授权范围决定。
- 选择可用的模型、思考等级和权限，处理受支持的审批与提问；具体能力和附件支持因引擎及模型而异。
- 在网页对话中实时预览中文输入的英文译文，并阅读 AI 回复的中文译文。
- 浏览工作区文件，预览和编辑工作区内支持的文件，也可只读预览工作区外支持的文件；在对话中使用终端并查看文件更改。
- 排队或定时发送消息，管理项目地址，查看引擎返回的 Token 用量。

## 引擎及配置

按需安装和配置准备使用的引擎，无需安装全部引擎。可用的模型、权限、工具和附件能力取决于引擎、模型及服务商。

| 引擎 | 开发电脑上的配置 | 说明 |
| --- | --- | --- |
| Codex | 安装并登录 Codex CLI，确保 PATH 中有 `codex`，或通过 `DEVWISP_COMMAND` 指定程序。 | 使用本机 Codex 配置和会话历史；会话可在 DevWisp 与本地 CLI 之间交接。 |
| Claude Code | 安装并登录 Claude Code CLI。 | 使用引擎返回的模型和权限选项；支持的权限请求显示在对应聊天中。 |
| DeepSeek Harness | 在**设置 → DeepSeek API**填写服务商、协议、模型 ID 和密钥，点击**保存并应用**。 | 支持 DeepSeek 和兼容的第三方 API；使用的是 API，并非 DeepSeek 官网网页会话。详见[指南](guides/deepseek.zh-CN.md)。 |
| Antigravity | 安装官方 CLI，通过**设置 → Antigravity → 打开登录终端**登录。 | 网页预览版，受账号及地区资格限制；尚未集成轮中追加、DevWisp SSH／终端工具和插件管理。详见[指南（英文）](guides/antigravity.md)。 |

DeepSeek 设置支持 OpenAI Responses、Anthropic Messages 和 OpenAI Chat Completions 协议。填写服务商基础地址时不要带 `/chat/completions` 等具体接口路径。**测试连通性**会发送真实请求，可能产生费用。配置可包含多个模型，应用配置后从后续轮次切换服务商；新 DeepSeek 对话首次发送前可选择 Agent，更换 Agent 需要新建对话。

Antigravity 指南介绍官方 Linux CLI、登录、额度和预览版限制；原生工具与权限仍然生效。配置 API 不代表每个服务商或模型都有相同的搜索或工具能力。

## 对话与工作区功能

### 会话和消息

在侧栏新建或打开对话，查看其引擎和历史。PC 网页最多同时打开十个单聊或群聊窗口，底部共用一个输入区；切换窗口时同步切换发送目标，草稿和附件按对话分别保留。发送前可在输入框上方核对目标。回复、受支持的工具活动和文件更改会随进行过程显示。模型、思考等级和权限选项由当前引擎提供。

输入框支持普通发送、回复进行中排队，以及定时发送；排队中的文本可以编辑。引擎产生计划审核、权限请求或交互式提问时，聊天会显示相应操作，回答选择题不会授予无关权限。进行中的轮次能否立即追加取决于引擎。

网页输入框支持图片、PDF、其他文档和源码附件。电脑端可将图片粘贴到输入框，文件选择器用于文档和源码；手机端选择器也可选图片。图片支持 PNG、JPEG、WebP 和 GIF 等格式。每条消息最多添加 8 个文档，单个文档不超过 20 MB；提取内容可能被截断，模型能否理解取决于引擎和服务商。PDF 和支持的表格可作为原文件传递，其他文档可能提取为文本。请留意输入框提示并核对引擎能力。

| 引擎 | 网页附件处理方式 |
| --- | --- |
| Codex | 图片随轮次发送；PDF／Excel 原文件作为临时本地文件提供给工具读取。 |
| Claude Code | 图片和 PDF／Excel 原文件暂存在本机，供 CLI 访问。 |
| DeepSeek Harness | 图片放入 Harness 消息内容，PDF／Excel 原文件暂存后供工具读取；图片理解能力取决于所选模型及服务商。 |
| Antigravity | 图片支持根据 CLI 报告的能力检查，原文件为会话暂存；能否读取取决于 CLI 和模型。 |

临时附件路径不是原始文件所在目录，也不作为输出目录。引擎读取原文件可能需要相应工具和权限。

### 群模式

在左侧**协作群聊**旁点击 `+`，填写群名，加入已有单聊或新建成员会话，确认模型并指定一名群负责人。选择**群聊**进行讨论，选择**派任务 → 负责人分工**提交开发需求。群负责人分工和审核，执行成员交付后可按负责人意见返工。

点击群名打开或切换群聊；右键菜单提供**并发打开、重命名、群聊设置**。并发打开保留已有窗口，关闭使用窗口标签上的 `×`；右上角的“退出并发”按钮已移除。关闭窗口不会停止群任务。

点击消息中的任务进度卡查看工作流与操作记录，或通过**查看全部任务**进入总览。右上角文件夹入口可打开、关闭及重新打开群负责人的工作目录。详细操作与“已完成但页面未变化”的排查见[群模式指南](guides/group-mode.zh-CN.md)。

### 外部 Agent

在侧栏**Agent 单聊**旁点击 `+`，选择连接并点击**开始对话**，即可发送文字和链接、继续历史对话、查看执行记录及下载交付文件；无需创建群。连接也可在**群聊设置 → 添加成员 → 外部 Agent**中管理，并加入群作为执行成员，群负责人仍使用原生会话。

连接成功表示服务可达，实际可执行的代码、网站或容器操作取决于 Agent 实现和授权。详见[单聊说明](src/features/agent-chat/README.md)、[接入指南](docs/EXTERNAL_AGENT_INTEGRATION.md)和[接口规范](docs/外部Agent接入接口规范.md)。这些网页入口不代表原生 Android 已提供对应功能。

### 对话翻译

在网页的**设置 → 聊天翻译**中配置翻译服务并启用功能。输入中文时可预览英文，发送给 AI 的是英文；输入英文则原样发送。开启**聊天消息优先显示译文**后，可阅读 AI 回复的中文译文，也可以查看英文原文和复制译文。

支持 Google Cloud Translation、Microsoft Translator、DeepL、Codex、Claude Code 和兼容 API 等翻译方式，可保存多份配置。输入预览可能延迟或复用已有结果；回复内容生成后显示译文，速度取决于所选服务。

### 文件、终端和远程连接

工作区浏览器提供列表／网格视图、文件搜索和电脑端浮窗。工作区内支持的文件可以预览和编辑；工作区外支持的路径可以只读预览，不能通过该外部预览直接编辑。对话可显示文件更改，并提供返回文件的入口。

终端用于操作开发电脑。Linux／macOS 可使用 tmux 保持终端会话，原生 Windows 使用临时 shell。支持的引擎可通过**设置 → SSH MCP 服务器**配置远程主机。DeepSeek 的[指南](guides/deepseek.zh-CN.md)介绍 SSH MCP 和将已连接终端交给 AI；Antigravity 尚未集成 DevWisp SSH／终端工具。权限和审批依引擎及操作分别生效。

### 用量、外观和设备

当前对话、今日和总 Token 计数展示引擎返回的用量。**Token 用量 → 项目用量**提供筛选和已记录轮次详情；缺失或部分缺失的数值保持未知，不会估算，也不等同于服务商账单。历史 CLI 用量不会补录。

设置提供浅色、深色、暖色、复古、像素和自定义主题，可调整自定义颜色与背景。网页适配电脑和手机屏幕。[Android 应用](android/README.md)是原生客户端，不是网页套壳；具体界面和操作可能与网页不同，也受电脑服务版本影响。

## 首次配置

需要 Node.js 20.x 系列的 20.19 及以上版本或 22.12 及以上版本、pnpm 和 Python 3.10 或更高版本。设备可以在可信局域网内直连，也可以通过自行配置的远程连接访问。

将仓库克隆到 pnpm 工作区中。例如，创建工作区目录并将 DevWisp 克隆到其中：

```bash
mkdir code
cd code
git clone https://github.com/wottyup/devwisp.git
```

在上一级 `code` 目录创建 `pnpm-workspace.yaml`，内容如下。如果文件已经存在，将 `devwisp` 加入现有 `packages` 列表即可，不要覆盖原文件。

```yaml
packages:
  - 'devwisp'
```

在工作区根目录安装 Node 依赖：

```bash
pnpm install
```

在 `devwisp` 项目目录创建 Python 虚拟环境并安装后端依赖。Linux／macOS：

```bash
cd devwisp
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements.txt
```

Windows 请在工作区根目录打开 PowerShell，运行：

```powershell
cd devwisp
py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r server/requirements.txt
```

## 启动和配对

安装 Python 依赖后，当前位置是 `devwisp`。先返回上一级工作区根目录（示例中的 `code`），再运行：

```bash
cd ..
pnpm --filter devwisp start
```

命令会构建前端并启动本机服务。在电脑上打开 [http://127.0.0.1:26546](http://127.0.0.1:26546)，或在同一网络的设备上打开 `http://<电脑的局域网IP>:26546`，输入服务显示的配对码。配对后浏览器会保持受信任状态；更换浏览器、使用无痕窗口或清除站点数据后需要重新配对。Android 应用使用同一个电脑地址和配对码，详见 [Android 说明](android/README.md)。

局域网默认使用 HTTP，请仅在可信网络中使用；如有需要，在电脑防火墙中放行 26546 端口。设备连接的是访问地址对应的电脑；访问另一台电脑时，需要在那台电脑运行服务并单独配对。

## 外网访问与远程开发

需要在局域网外工作时，自行配置内网穿透或组网服务，连接开发电脑的 DevWisp 前端 `26546` 端口。在远端浏览器或 Android 应用中打开该服务提供的访问地址，使用电脑端显示的配对码配对。代理需要同时转发 HTTP 请求和 WebSocket 连接。穿透和网络配置由所选服务提供，DevWisp 本身不内置这些服务。

组网工具可参考 [Kotier](https://github.com/wottyup/kotier)，它提供基于 EasyTier 的 Android 和 Windows 客户端。访问设备与开发电脑接入同一虚拟网络后，可在浏览器打开 `http://<开发电脑虚拟IP>:26546`，或在 Android 应用中填写该地址，再用 DevWisp 配对码授权。安装与组网步骤见 Kotier 仓库说明。

对可从外网访问的地址，请使用 HTTPS 和网络服务提供的访问控制。如果代理保留自定义域名作为 HTTP `Host`，Vite 提示 `Blocked request` 时，可在启动 DevWisp 时通过 `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` 允许该确切域名（只填主机名，不含协议或端口）。如果代理已将 `Host` 改写为允许的本地地址，则无需设置；不要放开任意域名。

## 日常使用

1. 在开发电脑启动服务，在浏览器或 Android 应用中完成配对。
2. 选择引擎并新建对话，确认工作目录，以及引擎提供的模型和权限模式。
3. 发送消息或添加支持的附件；引擎提出权限请求、问题或计划时，阅读后再处理。
4. 从侧栏打开历史对话，或用多个窗口跟进不同会话；在工作区浏览器查看更改过的文件。
5. 在**设置**中配置引擎、连接、外观及可选的聊天翻译；通过**项目地址**管理地址表，在 **Token 用量**中查看已报告的用量。

如果要在本地 Codex CLI 中继续网页使用过的会话，先等待回复结束，点击**交还本机**；本机会话空闲后，可点击**接管**回到 DevWisp。

## Android

在原生应用中填写电脑网页地址及服务显示的配对码。应用使用电脑上配置的引擎；例如 DeepSeek API 设置在电脑端完成，手机无需重复填写密钥。应用支持聊天、文件及各引擎相应交互，但界面和功能不完全等同于网页。连接、构建、下载和限制请参阅 [Android 说明](android/README.md)。

## 常用命令和配置

以下命令均在工作区根目录运行：

| 命令 | 用途 |
| --- | --- |
| `pnpm --filter devwisp start` | 构建前端并启动本机服务，供日常使用。 |
| `pnpm --filter devwisp dev` | 启动前端热更新的开发服务。 |
| `pnpm --filter devwisp build` | 构建前端到 `devwisp/dist`，工作台入口为 `/`，产品介绍页入口为 `/site/`。 |
| `pnpm --filter devwisp site:dev` | 单独预览产品介绍页，无需启动后端或配对设备。 |
| `pnpm --filter devwisp site:build` | 只构建产品介绍页，可将 `devwisp/dist/site/` 中的内容独立部署到静态站点。 |

启动器通常自动找到项目的 `.venv`。必要时可用 `DEVWISP_PYTHON` 指定 Python，`DEVWISP_WORKSPACE` 指定默认工作目录，`DEVWISP_COMMAND` 指定 Codex 程序，`DEVWISP_ANTIGRAVITY_COMMAND` 指定 Antigravity CLI。`CODEX_HOME` 控制 Codex 数据位置；`DEVWISP_APP_SERVER_HOME` 可单独指定 Codex app-server 运行目录。

例如，在 Linux／macOS 的工作区根目录运行：

```bash
DEVWISP_WORKSPACE=/path/to/project pnpm --filter devwisp start
```

PowerShell 中可先设置 `$env:DEVWISP_WORKSPACE = 'C:\path\to\project'`，再运行相同的启动命令；该设置作用于当前 shell 会话。

Linux 用户可参考提供的 [systemd 服务](deploy/devwisp.service)和 [tmux 服务](deploy/devwisp-tmux.service)，安装前按自己的用户、路径和环境调整。可通过 `journalctl -u devwisp.service -f` 查看日志。后端更改需要重启正在运行的服务才能加载；重启会中断其管理的进程，请先等待活动任务完成。

更新源码或合并群任务成果后，生产页面还需要重新构建，并让实际访问的服务提供新产物。`pnpm --filter devwisp build` 生成产物；`pnpm --filter devwisp start` 会先构建再启动，使用前应停止已有的同一服务实例。单纯刷新页面不会构建代码，构建前端也不会自动重启后端。群任务的“验收通过”与“已合并”不代表已经发布，交付时还需核对访问地址及页面效果。

## 常见问题和限制

- **手机无法连接：**确认电脑服务正在运行，手机应访问电脑的局域网地址，而不是手机自己的 `127.0.0.1`；检查可信网络和防火墙 26546 端口。
- **再次要求配对：**新浏览器、无痕窗口或清除站点数据后需要重新配对。退出登录会撤销当前设备授权。受信任设备的令牌摘要保存在电脑上，Linux／macOS 通常为 `~/.codex/devwisp`，Windows 通常为 `%LOCALAPPDATA%\DevWisp`；已有 Windows 安装可能沿用旧目录。可通过 `DEVWISP_AUTH_FILE` 覆盖授权文件位置。
- **断线后对话加载失败：**恢复连接后重试或重新打开对话。重启服务可能中断活动任务；会话历史与进程状态是两回事，不应假定运行中的 shell 或回复会保留。
- **模型未出现或请求失败：**确认引擎已安装并登录。DeepSeek 还需核对协议、基础地址、模型 ID 和密钥，然后应用配置；服务商可能有可用性或地区限制。
- **终端里可用，systemd 下失败：**检查服务的环境和代理配置，systemd 不会自动继承 shell 环境变量；保持证书校验开启。
- **附件或工具不可用：**检查当前引擎、模型和服务商；网页、Android 与旧版电脑服务提供的选项可能不同。

## 指南和更新

- [群模式使用指南](guides/group-mode.zh-CN.md)和 [English guide](guides/group-mode.md)：创建群聊、并窗、重命名、任务审核、文件区与发布排查。
- [外部 Agent 单聊](src/features/agent-chat/README.md)、[接入指南](docs/EXTERNAL_AGENT_INTEGRATION.md)及[接口规范](docs/外部Agent接入接口规范.md)：连接、能力授权、任务与交付。
- [工作台使用指南](docs/WORKBENCH_USER_GUIDE.md)：草稿、图片标注、开发工具、预览和搜索。
- [DeepSeek 使用指南](guides/deepseek.zh-CN.md)和 [English guide](guides/deepseek.md)：服务商、Agent、权限和故障排查。
- [Antigravity 使用指南（英文）](guides/antigravity.md)：官方 CLI 配置、额度和预览版限制。
- [Android 说明](android/README.md)：连接、原生功能和构建。
- [更新记录](CHANGELOG.md)：版本历史和面向用户的更新。
