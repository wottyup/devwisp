# DevWisp（远程开发工作台）

[English](README.md) | **简体中文**

<p align="center"><img src="public/devwisp-robot.svg" alt="DevWisp 机器人标志" width="96"></p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/web%20version-0.170.0--dev.1-orange?style=flat-square" alt="网页版本 0.170.0-dev.1"></a>
  <a href="https://github.com/wottyup/devwisp/stargazers"><img src="https://img.shields.io/github/stars/wottyup/devwisp?style=flat-square" alt="GitHub 收藏数"></a>
  <a href="https://github.com/wottyup/devwisp/forks"><img src="https://img.shields.io/github/forks/wottyup/devwisp?style=flat-square" alt="GitHub 分支副本数"></a>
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

通过手机浏览器或原生 Android 应用，远程查看和控制开发电脑上运行的 Codex 与 Claude Code。支持会话历史、实时消息、模型选择、附件、工作区文件和终端；编程助手在开发电脑上运行。

## 项目地址

点击侧栏底部与 Token 用量、设置同排的 **项目地址**。表格从右侧浮窗打开，桌面端可移动、调整宽高并记住布局。支持增删行列、修改列名和单元格，修改会自动保存在本机服务，已配对设备可共用。

## 工作区文件浏览器

使用文件浏览器顶部的列表／网格按钮切换布局。电脑端可选择“在窗口中打开文件浏览器”，拖动、调整大小或最大化窗口；选择“停靠到右侧边栏”可恢复侧栏布局。网格列数随可用宽度自动调整，超出区域的内容可以滚动查看。布局偏好、窗口位置和大小会保存在本机。

在网格视图中打开文件夹即可进入该目录，点击“上一级”返回父目录。切换停靠状态时，搜索、文件操作和未保存的编辑草稿仍然可用。移动端沿用抽屉布局，并提供列表／网格切换。

## Antigravity（网页预览版）

在 Dev Wisp 中使用官方 Antigravity CLI。安装 CLI 后，通过**设置 → Antigravity → 打开登录终端**完成登录，再为对话选择 Antigravity。预览版支持单聊、并发、文件更改、审批和交互式选择题。账号额度可在设置中查看，仍受 Google 账号资格及地区限制。此模式暂不支持插件管理。

安装、支持的功能及故障排查请参阅 [Antigravity 使用指南（英文）](guides/antigravity.md)。

## 环境要求

- 已安装并登录 Codex CLI，可通过 `codex` 命令运行
- Node.js 20.19+ 和 pnpm
- Python 3.10+
- 手机和电脑位于同一可信局域网

## 首次配置

在项目目录中创建 Python 虚拟环境，并安装服务端依赖：

```bash
cd /code/devwisp
python3 -m venv .venv
. .venv/bin/activate
pip install -r server/requirements.txt
```

前端依赖由 `/code/pnpm-workspace.yaml` 统一管理。在工作区根目录运行一次 `pnpm install` 后，即可使用下方的启动命令。

## 启动

日常远程使用时，在电脑终端运行以下命令：先构建网页前端，再启动本地 Codex 引擎和局域网页面。

```bash
cd /code
pnpm --filter devwisp start
```

构建后的资源支持压缩和缓存，适合在手机上长时间使用。只有在修改前端、需要热更新时才使用 `pnpm --filter devwisp dev`；开发服务器会加载较大的调试资源。

启动完成后，终端会输出配对码，用于授权新浏览器。在手机上打开 `http://<computer's LAN IP>:26546`，将地址中的占位符替换为电脑的局域网 IP。配对成功后，该浏览器会被记录为受信任设备，即使本地服务重启也无需再次输入配对码；只有更换浏览器、使用无痕窗口或清除站点数据后才需要重新配对。也可以在电脑本机访问 `http://127.0.0.1:26546`。

网页版只连接当前访问地址对应的 DevWisp 服务。要访问另一台电脑，打开那台电脑的网页地址并单独配对即可。

如需后台常驻运行，安装仓库提供的 systemd 服务单元：

```bash
sudo install -m 0644 /code/devwisp/deploy/devwisp.service /etc/systemd/system/devwisp.service
sudo install -m 0644 /code/devwisp/deploy/devwisp-tmux.service /etc/systemd/system/devwisp-tmux.service
sudo systemctl daemon-reload
sudo systemctl enable --now devwisp-tmux.service devwisp.service
```

这些服务单元会在启动时构建网页前端，并提供构建后的资源。更新已安装的服务单元后，运行 `systemctl daemon-reload`；已运行的服务需要等聊天任务完成后重启，才能加载新的后端。服务同时管理 Codex 子进程，因此重启会中断仍在进行的任务。

使用以下命令查看常驻服务的配对码和日志：

```bash
journalctl -u devwisp.service -f
```

网页服务会将 API 和 WebSocket 请求转发到电脑上的 `127.0.0.1:18766`。Codex App Server 仅通过本地标准输入输出连接，不开放网络端口。手机与电脑之间使用局域网 HTTP 连接，请仅在可信网络中使用，并允许电脑防火墙接收端口 26546 上的连接。

支持 Windows 和 Linux。在原生 Windows 上，先在项目目录的 PowerShell 中创建 `.venv`，再运行 `pnpm --filter devwisp start`，或双击 `start-devwisp.bat`。启动器会自动使用 `.venv\Scripts\python.exe` 和共享的 `F:\1code\node_modules` 工作区依赖，并支持 `codex.cmd`／`codex.exe`。如果 PATH 中没有 Codex，可显式设置：

```powershell
$env:DEVWISP_COMMAND = "C:\Users\<your username>\AppData\Roaming\npm\codex.cmd"
$env:DEVWISP_WORKSPACE = "C:\path\to\your\project"
pnpm --filter devwisp start
```

在 Linux／macOS 上，聊天终端使用 tmux 保持会话：Linux 运行 `sudo apt-get install tmux`，macOS 运行 `brew install tmux`。使用 systemd 时，还需安装上文的 `devwisp-tmux.service`，以便 tmux shell 在 Python 服务重启后重新连接。电脑重启、手动停止 tmux 服务、输入 `exit`、会话空闲 30 分钟或未连接的会话超过 10 个时，会触发会话清理。原生 Windows 终端仍使用临时 shell。

如果 API 在普通终端中可用，但在 systemd 服务中失败，请检查服务的代理环境。服务不会自动继承 shell 的代理设置。在服务环境文件或 systemd 覆盖配置中，将 `HTTP_PROXY` 和 `HTTPS_PROXY` 指向已有的 HTTP 代理，并在 `NO_PROXY` 中加入 localhost 及你使用的局域网地址。对于使用内置 fetch 的 Node.js 24 运行时，还需设置 `NODE_USE_ENV_PROXY=1`。等其他对话空闲后重启服务，使环境变量生效；保持 TLS 证书校验开启。即使 API 密钥有效，服务商的国家或地区限制也可能返回 HTTP 403。

## SSH MCP 远程服务器

在网页的**设置 → SSH MCP 服务器**中填写服务器 IP 或主机名、端口、用户名和密码，可添加多台主机。SSH 密码保存在运行 DevWisp 的电脑上，设置页面不会回显已保存的密码。保存后，新建或重新打开的 Codex 对话使用最新设置，正在运行的对话不受影响。目前 SSH MCP 仅接入 Codex；Claude Code 的命令审批尚不能转发到网页。

后端必须与其驱动的 Codex 安装在同一台主机上；Linux 后端无法直接查看另一台 Windows 主机上的 Codex 进程。

受信任设备的令牌摘要保存在用户数据目录中，原始令牌和配对码不会写入该文件。Windows 默认使用 `%LOCALAPPDATA%\DevWisp`，避免将应用数据存入项目目录或受限制的 Codex 运行目录；Linux／macOS 默认使用 `~/.codex/devwisp`。在网页中退出登录会撤销当前设备的授权。如果设备丢失，可停止服务、删除该目录中的授权文件，再启动服务，为所有设备重新配对。可通过 `DEVWISP_HOME` 或 `DEVWISP_AUTH_FILE` 覆盖存储位置。

## 工作目录与会话历史

新对话默认使用应用仓库的上一级目录作为工作目录。例如，应用位于 `/code/devwisp` 时，默认工作目录为 `/code`，这样新克隆的项目会与 `devwisp` 并列，而不会放入应用仓库内部。可通过环境变量或启动参数覆盖：

```bash
DEVWISP_WORKSPACE=/path/to/your/project pnpm --filter devwisp engine:dev
```

历史列表读取本机最近 100 条未归档的 Codex 会话，包括在其他工作目录中创建的会话。打开会话后，其工作目录会显示在标题下方。后端监听 Codex 会话文件，并通过 WebSocket 将更新推送到侧边栏，无需刷新页面。

本地 Codex App Server 默认直接使用用户级 `CODEX_HOME`，因此网页与桌面 Codex 读写相同的配置、模型和会话历史。与 Hapi 类似，在 Windows 上会优先使用 PATH 实际解析到的 Codex CLI，直接启动 app-server，通过仅监听 `127.0.0.1` 的随机端口及访问令牌连接，不再依赖需要额外权限的共享守护进程或控制套接字。通过代码安装的 Codex 会从 `.cmd` 启动脚本解析到同一安装目录中的 `codex.js`，并由 Node 启动。在网页中创建或恢复的对话，会由 Codex app-server 写入用户原有的历史记录。可显式设置 `DEVWISP_APP_SERVER_HOME`，固定使用独立的数据目录。

## 在网页与本地 Codex 之间交接会话

通过网页发送过消息的会话，会由网页专用 App Server 持有写入权限。要在本地 Codex 中继续该会话，请先等待网页回复结束，再点击聊天页面右上角的“交还本机”并确认。此操作仅关闭网页专用的 Codex 子进程，不会重启开发服务、SSH 会话或浏览器配对，网页也不会自动重新接管会话。

要再次通过网页继续，请先确保本地 Codex 已完成该会话的任务，再点击右上角的“接管”。如果会话仍由本机持有，网页会明确提示该会话正被另一个 Codex 实例使用。

## 构建

```bash
cd /code
pnpm --filter devwisp build
```

构建产物输出到 `devwisp/dist`。`pnpm start` 会自动构建，并通过 Vite preview 提供页面，同时由 `scripts/dev.mjs --production` 启动 Python 引擎；使用 systemd 时，由 `devwisp.service` 持续管理服务。

### 本地 DeepSeek Harness

完成[首次配置](#首次配置)中的服务端依赖安装后，在**设置 → DeepSeek API** 中添加服务商、模型和密钥。点击**保存并应用**，再新建 **DeepSeek Harness** 对话。支持官方及兼容的第三方 API，可配置多个服务商和模型。

安装、Agent、权限和常见问题请参阅 [DeepSeek 使用指南](guides/deepseek.zh-CN.md)。

### 聊天 Token 用量

网页输入框下方显示紧凑的**当前对话**、**今日**和**总用量**计数。**今日**覆盖所有对话和引擎，按当前设备时区中每轮开始的日期归类，并在本地午夜切换日期。对话计数跟随当前选中的会话；引擎一旦返回用量，三个计数就会通过已有的配对聊天连接更新。将鼠标悬停在计数上，或点击计数，可查看对应范围内的模型用量及统计覆盖情况。项目用量页面也会随用量事件刷新。首次加载、重新连接和返回页面时会恢复最新保存的计数；另有每 30 秒一次的兜底刷新，兼容旧连接。如果引擎只在请求完成时返回用量，计数会在完成时更新，不会根据生成文本估算消耗。

打开 **Token 用量 → 项目用量**，可查看通过 Dev Wisp 发起的聊天中，Codex、Claude Code 和 DeepSeek Harness 返回的用量，包括第三方 API 服务商。支持按日期、引擎或模型筛选，查看每日趋势，以及打开单轮调用。计数保存在本地共享状态旁的 `chat-usage.sqlite3` 中，服务重启后仍会保留；账本不保存提示词、回复或 API 密钥。

更新后的后端加载后才开始记录，不会导入历史 CLI 会话。未返回的计数显示为 **—**，部分缺失或完全缺失的用量会明确标注。缓存 Token 包含在输入中，推理 Token 包含在输出中，不会重复累加。原有的服务商用量面板仍保留在**平台用量**中，其账单总额与项目统计分开。
