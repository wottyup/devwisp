# 本机 AI 值班：持续观察

本次交付对应 `docs/AI_WATCHDOG_FEATURE_PLAN.md` 的第一阶段。独立进程在关闭网页后继续巡检，默认未绑定、未启用，新增群、会话和作业不会自动加入。

支持 Linux 本机容器。观察模式不调用模型，不重发业务消息，不批准请求，不停止任务，不重启服务。按需 AI 诊断、会话接班、预算、定向恢复、动作回执、Webhook 与系统通知投递属于后续阶段，本版能力声明均关闭，设置也拒绝这些等级。

## 部署

仓库内提供 `deploy/devwisp-watchdog.service` 模板。根据实际目录修改 `WorkingDirectory`、`PYTHONPATH` 和 `ExecStart`，使用项目已有 Python 虚拟环境；无需新增 Python 或 Node 依赖。

后端与值班进程必须使用相同 Linux 用户和相同状态目录配置。两者通过权限为 `0600` 的 Unix 套接字通信，目录为 `0700`，双向核对 OS 提供的 UID。绑定到后端独立持久化的实例标识，不读取配对码，不访问业务数据库。

| 环境变量 | 用途 |
| --- | --- |
| `DEVWISP_WATCHDOG_DIR` | 两个进程共用的私有通信目录；建议显式设定绝对路径 |
| `DEVWISP_WATCHDOG_BACKEND_URL` | 默认 `http://127.0.0.1:18766/health` |
| `DEVWISP_WATCHDOG_FRONTEND_URL` | 默认 `http://127.0.0.1:26546/` |

健康检查只接受本机 HTTP(S) 地址，不跟随重定向，不使用环境代理。HTTPS 使用系统信任链；自签部署需要先正确安装本机 CA。端口、协议和网页地址须与实际运行实例一致。

未设置通信目录时，优先使用 `DEVWISP_STATE_FILE`（兼容 `CODE_REMOTE_STATE_FILE`）所在目录下的 `watchdog`；否则使用 `DEVWISP_AUTH_FILE` 所在目录，最后使用 `${CODEX_HOME:-~/.codex}/devwisp/watchdog`。不要在两个进程中使用不同的环境文件。

配置服务的示例命令（部署人员执行）：

```sh
cp deploy/devwisp-watchdog.service /etc/systemd/system/devwisp-watchdog.service
systemctl daemon-reload
systemctl enable --now devwisp-watchdog.service
systemctl status devwisp-watchdog.service
```

该服务没有对主服务的 `Requires` 或 `PartOf` 依赖，主服务退出不会停止值班进程。后端恢复共享队列、群会话和工作台后才开放快照套接字。退出后由 systemd 拉起；同一目录通过文件锁限制为一个值班实例。

开发时可在项目根目录运行，结束后按 Ctrl-C：

```sh
PYTHONPATH=server .venv/bin/python -m devwisp.features.watchdog.daemon
```

## 使用

1. 配对 PC 网页，打开侧栏底部「AI 值班」，进入设置。
2. 确认实例，选择监控对象，勾选持续观察，保存。程序可选择前后端与已登记作业；本版没有任意自定义 URL 或 systemd 服务登记界面。
3. 可配置截止时间、晨报时区与时间，以及各任务的进展和等待阈值。长构建可提高阈值。暂停单项或全部、撤销绑定均不影响业务任务。
4. 返回后查看待处理、已结束、已验收、晨报和巡检日志。群异常打开确切轮次和分支，包括不在最近历史页的轮次。单聊打开原会话；作业打开原运行回执与按页读取的输出。

值班页复用公共 `Drawer` 浮窗，桌面支持移动、缩放和最大化，并保留窗口位置；窄屏沿用公共抽屉布局。

### 连接异常

- **当前后端尚不支持 AI 值班**：运行中的后端没有值班接口（HTTP 404），常见于只更新了网页或源码，旧后端进程仍未重启。更新到包含值班功能的同一版本，在合适的维护时段重启 DevWisp 主服务后，点击「重新连接」。仅启动值班进程无法补上旧后端缺少的接口。
- **值班进程未连接**：后端已提供接口，但独立值班进程或私有套接字未连接（HTTP 503）。检查 `devwisp-watchdog.service` 及两个进程的用户、通信目录配置，再重新连接。

接口失败时记录、日志和设置会停止显示加载状态，保留明确原因与重新连接入口。已保存的记录不会因连接失败被当作空列表。

每 30 秒补查一次；生命周期、审批和群变更事件可提前唤醒。程序健康失败必须至少经过三个相隔 30 秒的探测才报告。事件合并并保留原编号；只有成功观测当前目标后才撤销提醒。失联不会清除已有事件。

单聊进展仅保存工具与回合的指纹，群任务保存分支编号、实际工作区及进展时间，不保存消息正文、命令输出或模型密钥。正常轮询和相同工具事件不重置有效进展计时。成员交付不等于验收；仅原群工作流 `complete` 的开发需求计入新增验收量。

同一日期的晨报只生成一次；保留最近 30 天巡检日志、晨报和已结束事件，未结事件不按时间删除。状态修改使用版本号，迟到的快照遇到暂停、撤销或配置变化会丢弃。实例不匹配时拒绝配置和快照，不自动换绑。

## 验证与限制

```sh
PYTHONPATH=server .venv/bin/python -m unittest discover -s server/devwisp/features/watchdog/tests -v
pnpm exec tsc -p tsconfig.app.json
DEVWISP_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node src/features/watchdog/browser.test.mjs
```

自动化验证覆盖：两次独立异常、真实独立进程退出与重启、原事件编号接续、40 分钟长任务模拟、审批即时提醒、重复事件、状态未知、后端失联期间独立探测、暂停和截止时间、撤销绑定、并发保存、迟到快照、晨报去重、事件分页、已交付与已验收的区别、配对鉴权、私有 IPC，以及桌面和窄屏的设置、任务定位与运行记录操作。

这些是模拟故障和短时进程测试，不能替代真实 24 小时运行、systemd/容器整机重启演练，也没有产生第二、三阶段要求的 AI 回合编号和恢复动作回执。部署后应从「巡检日志」收集真实 24 小时记录，分别演练主服务、值班服务与容器重启，再进行阶段放行。本次开发没有安装或重启用户的运行服务。

第一阶段的提醒是持久记录和侧栏待处理计数。未配置外部渠道时关页后仅记录。引擎没有进展信号时显示进度未知，单凭耗时只提醒核对。
