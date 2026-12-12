# Android 原生公共组件

这里是四种聊天模式共同使用的 Kotlin / Android View 组件。网页的
`src/components/` 用作职责划分参考；Android 保留原生界面、系统输入法和
原有主题，不加载 React 聊天页面。目录继续使用 `com.sevencnup.devwisp`
包名，与现有内部数据类型和资源一起编译。

## 组件清单

| 入口 | 职责 |
| --- | --- |
| `NativeChatUi` | 连接现有主题、字号、翻译、图标及基础控件工厂；不提供网络和会话控制接口 |
| `AnimateUiIconDrawable` | 常用操作图标的原生触摸反馈，使用 Animate UI 图形，遵循系统动画设置 |
| `MessageBubble` | 消息容器、助手名称、时间/耗时、原文切换及用户消息操作条 |
| `MessageContent`、`MessageMarkdown` | 消息与翻译共用的 Markdown、表格、代码和原有围栏解析 |
| `MermaidDiagram` | 聊天中 Mermaid 图表、源码切换、复制和触摸缩放，使用随 App 提供的本地图表引擎 |
| `AssistantTranslation` | 译文、原文展开、等待与失败重试的展示 |
| `QuestionControls` | 普通快速选择、Codex 原生问题及 Harness 问题共用的卡片/选项/提交控件 |
| `RequestCard` | 原生命令和文件权限申请的公共外壳 |
| `ActivityTimelineContent` | 操作记录、分页、终端输出和操作内文件变更；详情按展开状态及页码构建 |
| `HarnessTurnDetails` | 原有 Harness 运行详情与用量折叠面板 |
| `FileChangesCard` | 四种模式共用的文件变更汇总、审核、差异、插入对话和展开/收起 |
| `ComposerFileList` | 输入框上方紧凑文件提示及独立展开面板的内容 |
| `ComposerActions` | 定时、附件、发送/停止按钮的共同布局 |
| `ComposerInputView` | 原生多行草稿编辑、回车/按钮发送模式、中文选词及按键取消保护；实际发送由控制层处理 |
| `ComposerSendSettings` | 发送方式的选择与说明；偏好保存和输入法更新由控制层处理 |
| `ComposerPreferences` | 模型/思考选项入口及标签；实际目录与协议由控制层提供 |
| `ComposerQueue` | 排队消息标题、预览、元数据及操作按钮 |
| `ComposerAttachments` | 图片预览、文档标签与移除按钮 |
| `ImageGalleryView` | 图片查看、滑动和箭头切换、张数、加载与重试；图片来源及异步请求由控制层绑定 |
| `ConversationSidebar` | 会话行的品牌、选择状态和定时消息标记 |
| `WorkspaceExplorer` | 文件树行、目录展开状态、文件图标和大小 |
| `ThemeSettingsPanel` | 设置折叠分组、操作行和颜色行 |
| `ChatFileActions` | 聊天文件打开/下载浮窗与不可预览状态 |

`TokenUsagePanel`、`TerminalOutputView` 等既有独立原生组件继续复用。
`MainActivity` 负责屏幕编排、输入法/手势、滚动恢复、配对和连接、网络、
草稿、发送/队列、文件下载以及各引擎的问题/权限协议。不是把所有 Activity
代码都迁到这个目录。

## 调用边界

- 组件接收显示数据、原有主题工厂、必要的 UI 状态和明确回调，不引用
  `MainActivity`，不调用 `RemoteApi`、WebSocket 或持久化接口。
- 对话 ID、连接代数、请求 ID、草稿和回传状态留在控制层。控制层在回调中
  校验归属，再调用发送、重发、审批、文件预览等操作。
- 引擎特有数据先在控制层适配，公共视图接收格式化时间、模型标签或
  `ActivityTimelineContent.Entry` 等展示参数。品牌图标允许按引擎变化，
  不因组件共用而混用授权协议。
- 沿用现有主题与字体工厂；不用复制新的颜色、字号或图标规则。视图不放进
  全局静态缓存。屏幕重建时继续由原有生命周期代码移除监听、关闭网络与窗口。
- 文件变更数据继续由 `ThreadFileChanges` 负责去重、历史对账和对话隔离，
  文件卡片只负责展示及用户操作。

例如，控制层创建文件卡片后仍负责给它设置消息轮次标记并挂到正确容器：

```kotlin
fileChangesCard.create(turnId, entries)?.let { card ->
    card.tag = "$TAG_MESSAGE_TURN_PREFIX$turnId"
    messageList.addView(card, params)
}
```

## 验证

在仓库根目录运行：

```sh
./android/gradlew -p android :app:testDebugUnitTest --offline --no-daemon \
  -Pkotlin.compiler.execution.strategy=in-process
```

该命令编译原生组件并运行 JVM 回归，不生成安装包。实际触摸、系统输入法和
主题外观仍需安装后进行设备验证。

Mermaid 渲染器的浏览器回归使用本地资源，可通过 `DEVWISP_PLAYWRIGHT_MODULE`
指定现有 Playwright，运行 `node android/tests/mermaid-renderer.browser.mjs`。
