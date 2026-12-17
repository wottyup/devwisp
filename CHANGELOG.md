# Changelog

## Unreleased

- 项目说明中的演示链接改为打开在线播放页面，自动选择对应视频及语言，可直接播放、暂停和调整进度。
- 修复 GitHub 项目说明中演示区空白的问题，中英文均显示可点击的视频封面。
- 更新官网和项目介绍中的「引用旧计划」中英文演示，展示如何从输入框左侧的竖排菜单新建 Codex 对话。
- 更新中英文项目说明与群模式指南，同步共享输入框、并窗菜单、重命名、任务审核、外部 Agent 入口和构建发布说明。
- 项目介绍中的演示支持在 Gitea 文档内直接播放，并保留单独打开视频的入口。
- 中英文项目介绍加入六项功能的视频预览入口，可直接查看对应语言的演示。
- 宣传网站上线 d.wotty.org，支持通过 HTTPS 访问中英文演示、功能介绍和下载指南。
- 修复宣传页中英文手机演示的「搜索逻辑」聊天记录与电脑端不一致的问题，可看到原提问、Codex 的回复和验证结果，再接着发消息。
- 统一宣传页中英文手机演示与桌面「多模式集成」演示的会话名称、顺序和模式图标，手机端接着聊「搜索逻辑」。
- 修正宣传页中英文 Android 演示中「项目搜索」页的旧标志，统一使用 DevWisp 机器人图标。
- 宣传页 Android 演示恢复原有顶部导航和状态栏，更新手机键盘，让按键、中文选词与输入内容同步。
- 宣传页 Android 演示改为打开电脑原会话、追加需求和预览验收，并同步提供中英文画面。
- 改善宣传页首屏演示播放时的上下滑动响应，保持进度条与视频播放同步。
- 修复宣传页文件审核区域滚动到边缘时无法继续滑动页面的问题，并减少排队演示的渲染卡顿。
- 宣传页远程连接说明补充内网连接建议与 Kotier 虚拟组网项目链接。
- 简化宣传页语言菜单，仅显示简体中文和 English，首次访问按浏览器语言显示，手动选择后记住偏好。
- 更新宣传页中英文群模式演示，从群聊派发任务，点击对话中的进度卡直接进入工作流，查看并行开发、返工记录和验收结果。
- 修复群开发因未指定验收截图保存位置而停在等待授权的问题。
- 修复群开发重试时遗漏已完成的文件，以及任务等待文件时一直无法切换到新版服务的问题。
- 群开发由群负责人统一审核，打回时只通知需要返工的成员。修复群聊和单聊并窗时空队列占用输入区，以及使用截图快捷键时工作流浮窗意外关闭的问题。
- 群任务成员列表的状态文字以绿色显示通过和交付、橙色显示打回、红色显示阻塞，并适配浅色与深色主题。
- 修复工作流打回连线误染无关分支、未派发终审提前亮起的问题；标明独立审核对象，重新送审后显示当前审核状态。
- 左侧聊天记录将当前和历史群成员会话统一收纳到“群聊成员”，默认折叠，保留搜索、查看与多选管理。
- 群开发任务回执格式错误时，自动请原成员补交一次完整回执，保留已有文件成果和审核进度。
- 补齐群聊图片粘贴、等待交付和终审状态的英文提示。
- 群任务验收时，审核人误交执行回执会自动收到一次补交审核结论的请求。重试时同步更新团队状态，阻塞卡片显示实际原因。
- 修复 AI 值班浮窗与其他页面的操作不一致，以及后端未更新或值班服务未连接时显示“Not Found”、记录一直加载的问题；读取失败后可重新连接。
- 修复文件网格布局退化为单列的问题，恢复随文件栏宽度自动调整的多列排列。
- 单聊顶部调整为终端在左、文件夹在右，文件浮窗关闭按钮随文件夹入口对齐。
- 移除文件浏览器中重复的“固定到右侧栏”按钮，保留文件浏览与打开、关闭操作。
- 修复重复启动后端时 DeepSeek 等会话被误判为重启中断的问题，避免正常回复被打断。
- Android 与 PC 端可从侧栏新建按钮选择 Codex、Claude Code、DeepSeek Harness 或 Antigravity；输入框的新建入口保持现状。

## [0.209.5-dev.1]

- 新建对话菜单展开时保持输入框宽度和位置，浮窗与输入框等高，并跟随高度调整。

## [0.209.4-dev.1]

- 顶部并发对话栏采用悬浮圆角样式，改善标题、排队提示与关闭按钮的间距，并在切换时显示当前标签。
- 优化手机上的标签尺寸与横向浏览，保留拖动排序和各主题外观。

## [0.209.3-dev.1]

- 侧栏底部常用入口改为每行两个，减少占用高度，保留收窄后的图标导航。

## [0.209.2-dev.1]

- 输入框的新建对话菜单改为左侧可展开、收起的竖排模式图标，适配手机和窄窗口。

## [0.209.1-dev.1]

- 左侧对话栏采用与设置导航一致的悬浮圆角面板，统一搜索、选中项和底部入口的样式。
- 调整手机侧栏的边缘留白与安全区域，保留长列表滚动、缩窄和拖动调宽操作。

## [0.209.0-dev.1]

- 新增外部 Agent 单聊入口，可直接选择已连接的 Agent 发送消息并继续对话。
- 单聊保存独立历史与上下文，支持刷新恢复、查看执行记录、停止任务和下载交付文件。
- 保留原有单聊和群任务入口，支持在外部 Agent 对话与其他会话间切换。

## [0.208.0-dev.1]

- 支持连接兼容协议的外部 Agent，探测能力、设置授权范围，并添加为群执行成员。
- 外部任务支持持久记录、事件续读、断线恢复、停止、交互答复和交付文件下载；交付后由群负责人审核。
- 提供外部 Agent 接入文档、机器可读接口定义和可运行示例。

## [0.206.14-dev.1]

- 移除右上角退出并发按钮，使用各窗口的关闭按钮管理并窗。

## [0.206.13-dev.1]

- 精简群聊右键菜单，保留并发打开和群聊设置，补上直接重命名，移除重复的打开和关闭并发窗口入口。

## [0.206.9-dev.1]

- 全部任务的工作流改为从左到右连接。
- 群聊输入框的群聊、派任务、负责人分工和成员模型按钮跟随全局字体大小。
- 群聊标题保留文件夹入口，可打开、关闭及重新打开文件区；独立群聊和并窗均默认浏览当前群负责人的工作目录。

## [0.206.8-dev.1]

- 修复群消息因继承其他窗口的共享工具开关而无法发送的问题。

## [0.206.7-dev.1]

- 群聊可使用右侧文件区，默认跟随负责人工作目录，支持预览文件及将文件路径和内容加入群输入框。

## [0.206.6-dev.1]

- 修复单独打开群聊时右侧留下文件侧栏空位的问题，群聊区域随窗口铺满可用宽度。

## [0.206.5-dev.1]

- 修复任务进展中操作记录的高度上限，使工作流和记录随浮窗尺寸填满可用空间。

## [0.206.4-dev.1]

- 修复任务进展浮窗中工作流画布未充分占满可用高度的问题。

## [0.206.3-dev.1]

- 群聊的多个任务工作流合并到同一画布，可一起平移和缩放。

## [0.206.2-dev.1]

- 群聊用户消息的引用入口常驻显示，方便鼠标、键盘和触屏操作。

## [0.206.1-dev.1]

- 群聊排队消息可在共享输入框中编辑，切换窗口后保留编辑内容与原草稿。
- 群聊等待回复时合并状态与计时，已完成成员在轮次停止后保留完成状态。

## [0.206.0-dev.1]

- 群聊用户消息支持引用到输入框，保留原文、来源及图片和附件说明。

## [0.205.18-dev.1]

- 修复群聊排队消息字号偏大及编辑浮窗布局异常，支持查看图片附件并保留编辑草稿。

## [0.205.17-dev.1]

- 修复群聊负责人分工和成员模型菜单样式，并恢复成员处理过程的实时计时与结束用时。
- 精简成员模型与思考等级选择；任务面板持续显示全部任务、工作流和操作记录入口，多个任务分别展示工作流和记录。
- 修复群消息图片显示，操作记录随浮窗宽度调整，群聊与工作流之间可拖动分隔线调整比例。
- 修复网页启动时可能复用旧版本页面或旧构建产物的问题。

## [0.205.16-dev.1]

- 群消息显示图片缩略图并支持预览，任务操作记录随窗口宽度调整，聊天和任务面板可调整宽度比例。

## [0.205.15-dev.1]

- 精简群成员模型设置，选择模型后可接着设置思考等级。
- 任务面板始终显示全部任务、工作流和操作记录入口；多个进行中的任务分别显示工作流和操作记录。

## [0.205.14-dev.1]

- 修复群开发重试漏交文件、普通重试和补交回执误占返工次数，导致审核打回后任务提前阻塞的问题。
- 群聊排队消息在输入框内显示，修复并窗切换时输入区跳动和排队消息编辑草稿丢失的问题。
- 统一群聊输入区的成员选择与模型菜单样式，缩短分工按钮，使菜单右侧与输入框对齐，并修复按 Esc 误关外层面板的问题。
- 群消息以不同颜色显示验收通过、打回与阻塞状态，成员执行时显示已用时间，结束后保留本次用时。

## [0.205.13-dev.1]

- 优化宣传页演示视频的加载和播放流畅度，修复轻微滚动时视频反复暂停的问题。

## [0.205.12-dev.2]

- 修复其他并发会话影响群用量明细刷新，并明确显示当前群聊的统计范围。

## [0.205.12-dev.1]

- 改善工作流缩放后的文字清晰度，默认以原始大小显示。
- 工作流浮窗可拖动边框调整宽高，并记住上次尺寸。
- 恢复群输入框的 Token 用量、模型明细和实时速度，群用量按成员会话汇总。

## [0.205.11-dev.1]

- 统一群聊与单聊输入区的高度，修复拖动调整后切换并发窗口造成页面上下跳动的问题。

## [0.205.10-dev.1]

- 修复刷新多窗口页面时，群信息尚未加载导致底部输入框消失的问题。
- 群聊加载或重试期间保留草稿和图片，加载失败后可重新加载。

## [0.205.9-dev.1]

- 群输入框的模式、接收人、成员设置、附件和发送按钮保持同一行排列。
- 修复群聊与单聊并窗时选中边框未跟随群窗口切换的问题。

## [0.205.8-dev.1]

- 改善群画布拖动流畅度，修复画布范围不完整和调整窗口后视图跳回的问题。
- 输入框发送目标只显示一次，恢复单聊和群聊的本次编辑文件入口；回复完成后仍可查看本轮文件。

## [0.205.7-dev.1]

- 修复群聊与单聊混合并窗时无法关闭单聊窗口，以及刷新后窗口恢复错误的问题。
- 群聊和多单聊共用底部输入区，切换发送目标时保留各自草稿、附件及失败重试状态。
- 修复群聊图片粘贴与全体成员接收目标的问题。
- 群开发由独立成员审核交付，历史执行者自检与独立审核明确显示。

## [0.205.6-dev.1]

- 修复连接短暂中断后，已排队或送达的消息仍显示发送失败，以及手动重试产生重复排队的问题。

## [0.205.5-dev.5]

- 修复群任务审核人审核自己交付的问题，确保审核按负责人权限逐级进行，并区分历史自检和独立审核。

## [0.205.5-dev.4]

- 修复切换会话后群聊派任务模式、指定接收成员和失败重试身份未保留的问题。

## [0.205.5-dev.3]

- 修复群聊消息请求失败后切换会话再重试时请求标识变化导致重复入队的问题。

## [0.205.5-dev.2]

- 修复并窗目标切换时群聊附件草稿丢失，并确保群聊和单聊共用同一底部输入区。

## [0.205.5-dev.1]

- 修复群聊图片粘贴、排队消息编辑和队列位置，并可从侧栏菜单按需打开并发窗口。

## [0.205.4-dev.1]

- 修复退出并发模式后仍显示多个窗口的问题，并让群聊与单聊共用输入区，按当前选中的会话提交消息。

## [0.205.3-dev.1]

- 群开发中，文件冲突只让相关分支等待，其他成员可先开工。单分支任务默认由群负责人一次核验，减少重复审核和等待。
- 修复单聊与群聊同时打开多个窗口时，共用输入框过窄导致发送按钮被遮挡的问题。
- 修复多条群开发需求交叉占用文件时互相等待，以及成员兼任负责人时提前等待团队验收的问题。
- 修复共享目录中的文件变动被误归给群成员、阻塞原因被旧提示遮住，以及单个分支复核影响其他成员继续执行的问题。

## [0.205.2-dev.1]

- 补齐群开发浏览器验收所需工具，修复分栏工作流关闭按钮被遮挡及成员设置浮窗越界的问题。
- 修复群任务验收时构建与语言检查无法完成的问题。

## [0.205.1-dev.1]

- 修复群任务阻塞提示不明确、已分工任务误显示等待分工，以及失效审核结论仍显示通过的问题。

## [0.205.0-dev.1]

- 并发开发任务可在成员分别交付后进入审核，返工时其他任务继续运行；需求复审通过后进入总负责人终审，并在画布查看分层进度。
- 手机群聊将发送工具栏压缩到同一行，并把成员模型与思考等级并排显示；工作流画布改用简洁连线，同时保留任务进展与详情入口。

## [0.204.0-dev.1]

- 新增本机 AI 值班观察模式，支持关闭网页后持续检查指定群、单聊和程序，保留待处理记录、巡检日志和每日晨报，并可定位原任务或作业运行记录。
- 支持确认本机绑定、按对象设置巡检阈值、暂停和截止时间；本版暂不开放 AI 诊断和自动恢复。

## [0.203.0-dev.1]

- 群聊与单聊可同时打开并独立操作，并支持查看群任务总览和成员单聊详情。

## [0.202.3-dev.2]

- 群聊进度摘要准确显示待确认状态，区分普通重试和返工，并适配手机窄屏与并排工作流。

## [0.202.3-dev.1]

- 群聊消息持续显示任务阶段、当前执行成员、已交付数量和下一步，可直接打开详细任务进展；返工进度按最新分支统计。

## [0.202.2-dev.1]

- 修复群任务重试沿用旧阻塞结论的问题，要求成员重新核对当前文件，并在任务详情保留阻塞依据。

## [0.202.1-dev.1]

- 修复群聊输入区未显示成员模型、思考等级和附件入口的问题，补齐附件历史显示，并保留成员配置的保存反馈。

## [0.202.0-dev.1]

- 群聊输入区支持按成员切换模型和思考等级，并可发送图片及文档附件；附件可随任务分派、执行、验收和返工传递。
- 桌面群聊可在右侧并排查看任务状态和工作流。

## [0.201.0-dev.1]

- 群成员可独立选择推理等级，并从统一的下拉菜单切换模型、推理等级和消息接收人。

## [0.200.0-dev.1]

- 群聊派任务新增工作流画布，能查看各成员使用的模型、实时进度与负责人验收状态。光脉沿分支显示执行、汇总和返工方向，支持拖动、缩放及点击节点查看操作记录。

## [0.199.0-dev.1]

- 填写群名即可建群。进群后可拉入已有单聊或新建会话，再为成员选择模型，最后指定负责人。首次设置支持中途退出后继续。

## [0.198.0-dev.1]

- 新建或编辑协作群聊时，可为负责人和每位成员分别选择模型，支持同一引擎的多个会话使用不同模型，也可随时切回跟随会话。

## [0.197.2-dev.1]

- 修复刷新宣传页后演示进度条前进、画面却停在封面的问题。

## [0.197.1-dev.1]

- 修复手机刷新时演示区显示放大的默认播放图标、控制栏延后出现和高度跳动的问题，中英文封面随首屏显示。

## [0.197.0-dev.1]

- 宣传页新增协作群聊开发版演示，可查看负责人分工、验收和单项返工。排队示例支持逐行审核改动、预览文件和把路径插入消息。
- 桌面与 Android 演示的画面、封面和字幕随页面切换中英文，保留进度、倍速和播放状态。优化手机端演示导航和滚动播放。
- 常见问题补充快捷搜索、截图标注、文档附件、DeepSeek 团队协作和每轮 Token 用量。

## [0.196.0-dev.1]

- 新增协作群聊，可混合添加四种模式的多个会话，指定群负责人，并在讨论和派任务之间切换。
- 支持负责人分工、汇总验收和定向返工。群内显示进展与下一步，点开任务进展可查看各分支的实时状态、完整回复、操作记录和文件变更。

## [0.195.2-dev.1]

- 演示视频在每次刷新后各自动播放一次，切换片段会保留进度，并支持手动重播。安装区补充源码与依赖准备要求。

## [0.195.1-dev.1]

- 移除消息排队演示中自动出现又消失的附件图片，模型设置弹窗与工作台的主题、授权选项和控件保持一致。

## [0.195.0-dev.1]

- 宣传页的消息排队演示采用工作台输入框，可直接编辑排队消息、插队发送和选择定时发送的日期与时间。

## [0.194.2-dev.1]

- 宣传页的中英文标题、演示和常见问题统一使用「多种 AI 模式」的表述。

## [0.194.1-dev.1]

- 宣传页顶部的语言菜单适配浅色和深色主题，清晰标记当前选项，支持用方向键选择语言。

## [0.194.0-dev.1]

- 宣传页新增连续输入多条消息的排队演示，可在输入框中试写自己的消息，逐条排队、定时、调序或撤回。

## [0.193.0-dev.1]

- 宣传页移除跨设备会话接管示例。消息排队与定时发送改为聊天输入框演示，可调整消息顺序、查看定时时间，配色跟随页面主题。

## [0.192.0-dev.1]

- 宣传页新增跨设备会话接管、消息排队与定时发送的互动示例。
- 页面和演示字幕支持简体中文与英文，默认跟随浏览器语言，也可以在顶部手动切换。
- 导航栏固定在顶部，页面字号略微缩小，底部新增可切换 AI 模式、查看启动与配对步骤的机器人页脚。

## [0.191.12-dev.1]

- 改善宣传页上下滑动时的响应，滚动期间演示停在当前画面，停稳后自动续播可见的演示。
- 修复在手机上从演示进度条开始上下滑动时误跳播放位置的问题。

## [0.191.11-dev.1]

- 移除宣传页在手机上点按模块时出现的蓝色底色，当前演示用短下划线标记。
- 桌面和 Android 演示中的输入框统一显示「GPT 6.3 astra」。

## [0.191.10-dev.1]

- 修复宣传首页在深色主题下刷新时短暂闪白的问题。
- 首页第四段演示改为「终端交给 AI」，展示手动登录预览机、授权 AI 构建项目和收回终端控制权的过程。

## [0.191.9-dev.1]

- 改善宣传首页上下滑动时的流畅度。快速划过桌面和 Android 演示时，视频会在滚动停稳后再自动续播，避免两段演示同时播放或反复启停。

## [0.191.8-dev.1]

- 宣传首页顶部的介绍随演示标签切换，分别说明四模式集成、引用旧计划、聊天翻译和改动与测试。

## [0.191.7-dev.1]

- 改善宣传首页播放演示视频时上下滚动的流畅度。

## [0.191.6-dev.1]

- 加宽宣传首页的工作台演示区，统一各模块与顶部导航栏的左右边距。

## [0.191.5-dev.1]

- 移除宣传首页工作台演示下方的字幕和示例数据说明，收紧播放器底部间距。

## [0.191.4-dev.1]

- 修复宣传首页切换演示时封面回跳和黑屏闪烁的问题。连续切换时保留当前画面，等最后选中的视频就绪再播放。

## [0.191.3-dev.1]

- 宣传首页的蓝色曲线从首屏延伸到 Android 演示和快速开始区域，在常见问题区逐渐淡出。

## [0.191.2-dev.1]

- 宣传首页的 Android 演示更新了信号、Wi-Fi 和电量图标，时间与图标对齐前置摄像头，手势条更靠近屏幕底边。
- Android 演示、快速开始和常见问题共用同一页底色，减少分区色块和多余留白。

## [0.191.1-dev.1]

- 宣传首页的 Android 演示换用带居中前置摄像头和金属边框的手机外观，完整显示状态栏和底部手势条。

## [0.191.0-dev.1]

- 宣传首页新增 Android 客户端竖屏演示，可分段观看如何从对话打开网页预览、验证改动，以及切回聊天后恢复原来的浏览位置。

## [0.190.5-dev.1]

- 可一次将图片、文档和源码文件拖入聊天输入框。松开后文件出现在附件列表里，已输入的文字会保留。

## [0.190.4-dev.1]

- 宣传首页移除与视频重复的功能示例、操作说明和回放入口。「配置翻译」移至「聊天翻译」视频下方。
- 远程开发区展示手机扫码连接步骤和 Android 下载入口，快速开始与常见问题集中介绍首次启动、配对和连接。

## [0.190.3-dev.1]

- 宣传首页移除「同模式多开」独立演示，保留四段操作录屏。
- 「引用旧计划」演示改从输入框左下角展开扇形菜单，选择 Codex 新建对话。
- 「四模式集成」开场的四个图标现在同时缩进各自的对话标签。

## [0.190.2-dev.1]

- 修正「四模式集成」和「同模式多开」演示，还原工作台里的开发对话、排队状态、操作记录和文件审核卡片。
- 并发演示中，输入框右上角显示所选对话本轮改动的文件数和增删行数，点开可查看每个文件的明细。

## [0.190.1-dev.1]

- 去掉五段产品演示中鼠标在操作点之间的滑动轨迹，指针只在点击位置短暂出现。

## [0.190.0-dev.1]

- 宣传首页将跨模式并发并入四模式集成演示，新增「引用旧计划」，展示如何在新的 Codex 对话里接着执行 Claude Code 拟定的计划。
- 并发演示中，四种模式的图标从右侧滑入画面中央，再依次缩进对应的对话标签。单独加开 Codex 时，图标在中央停留一秒后缩进新标签。

## [0.189.0-dev.1]

- 共享网页工具新增 DeepSeek 搜索，配置一次即可在 Codex、Claude Code、DeepSeek Harness 和 Antigravity 中使用。
- 在输入框的模型菜单中可按对话开启共享搜索和网页读取，排队和续接保留原有选择，回复中的来源可随历史记录查看。

## [0.188.1-dev.1]

- 优化四模式集成、跨模式并发和同模式多开的演示。每个窗口都会持续展示开发进度，还能看到 AI 回复时如何追加需求、分别排队。

## [0.188.0-dev.1]

- 宣传首页新增四种 AI 模式同屏演示，展示如何分配任务、按需加开并发窗口，以及桌面端最多 10 个窗口的沉浸式开发体验。
- 调整所有演示中的鼠标移动轨迹，指针现在沿直线滑向目标，在起点和终点自然变速。

## [0.187.3-dev.1]

- 移除产品演示中跟随鼠标移动的发光尾迹，仅在点击位置短暂显示提示。

## [0.187.2-dev.1]

- 修复演示中鼠标进入输入框时看起来突然跳位的问题。指针现在沿可见轨迹滑到输入位置，点击停稳后画面再放大。

## [0.187.1-dev.1]

- 改善产品演示中的打字、回复和滚动效果，鼠标移动更连贯，带有短暂的轨迹提示，字幕与操作同步。

## [0.187.0-dev.1]

- 产品介绍页新增四段工作台操作视频，可分段观看跨模式并发、同模式多开、聊天翻译和改动测试，支持同步中文字幕、拖动进度、变速与全屏播放。

## [0.186.0-dev.1]

- 产品介绍页新增多窗口并发与聊天翻译演示，可切换同引擎和跨引擎组合，核对中英文消息，并从两个窗口分别查看代码改动和测试结果。

## [0.185.0-dev.1]

- 新增 DevWisp 产品介绍页，可在日夜像素场景中观看远程会话、文件改动与终端演示，查看首次配置和设备配对指南。

## [0.184.3-dev.1]

- 模型列表按版本从新到旧排列，同版本的系列保持固定顺序，选中或设置默认模型时位置不再跳动。

## Android [0.175.5-dev.5]

- 内置浏览器将「回聊天」和「隐藏工具栏」分开显示。点击聊天页的地球图标恢复网页，点击贴边的「工具栏」恢复底栏，关闭网页可在网页列表中操作。
- 选择「回车发送」后，点输入框里的「换行」即可另起一行。

## Android [0.175.5-dev.3]

- 修复内置浏览器顶部和底部的固定留白，让页面边缘背景延伸到系统栏，并随网页明暗调整系统图标；保留网页按钮、横屏和键盘的安全操作空间。

## Android [0.175.4]

- 修复大附件导致的卡顿和发送失败，改善中断下载的恢复与保存提示。
- 大照片添加时自动优化，显示处理进度并支持取消，切换聊天时保留对应草稿。
- 图片查看支持同组图片左右滑动、箭头切换和张数显示。
- 聊天网页链接可选择内置或系统浏览器，失败网页可重新连接，修复相册和文件多选后的网页上传。
- 设置可选择按钮发送或回车发送，可插队时显示长按提示，并避免中文选词和按键重复触发发送。

## Android [0.175.4-dev.9]

- 修复内置浏览器从相册或文件选择器选中文件后，网页没有反应的问题，支持按网页要求上传单个或多个文件。

## Android [0.175.4-dev.7]

- 手机设置可选择按钮发送或回车发送，默认保留回车换行，并记住选择。
- 可插队时在发送按钮下方显示「点按排队 · 长按插队」，首次可用时轻提示一次。
- 两种发送方式均保留长按插队，并避免中文选词、连续按住回车和附件处理中误发送。

## Android [0.175.4-dev.6]

- 点击聊天网页链接时可选择内置浏览器或系统浏览器打开。
- 修复再次打开失败网页时停留在旧错误页的问题，改善连接失败提示，并支持从失败页转到系统浏览器。

## Android [0.175.4-dev.5]

- 修复手机添加大 JPG/JPEG 照片耗时长或无法添加的问题，自动优化发送副本并保留手机原图。
- 附件添加显示处理进度并支持取消，减少聊天加载对添加速度的影响；多选失败和切换会话时保留对应草稿。

## Android [0.175.4-dev.4]

- 优化手机图片查看，同一条消息、当前草稿及排队消息中的多张图片可左右滑动或点按切换，并显示当前张数。

## Android [0.175.4-dev.2]

- 修复大附件发送失败时 App 卡死的问题，失败后保留附件草稿。
- 修复大文档排队摘要和预览卡顿，大文档可分页阅读。
- 改善聊天文件下载中断后的恢复，区分网络与保存失败，减少下载记录和文件清理时的卡顿。

## Android [0.175.3]

- Android releases now provide one standard APK, with release notes in English.
- Fix in-app updates for standard APK filenames while preserving saved downloads from older releases.

## Android [0.175.2]

- 发布 Android 正式版，支持从旧版和 Beta 覆盖升级，保留连接、主题与聊天设置。
- 正式版用户可通过“检查更新”获取此版本。

## Android [0.175.2-beta.1]

- 发布 Android 公开测试包，支持扫码、粘贴配对链接或从相册选择二维码连接电脑。
- 支持长按发送插队、从侧栏选择聊天引擎，以及查看和缩放 Mermaid 图表。
- 改善文字选中、Windows 终端接管状态同步和实时 Token 速度显示，保留旧版连接与设置。

## Android [0.175.2-dev.7]

- 修复手机端接收正文和公开思考内容时，实时速度始终显示不可用的问题。

## 0.184.2-dev.1

- 升级 Token 用量页的图标与布局，分组展示用量概览、趋势和明细，改善不同主题、字号及手机端的阅读体验。

## 0.184.1-dev.1

- 改善文件浮窗鼠标扫过目录时的高亮响应，减少空闲和回复生成时的卡顿，保留路径提示和滚动操作。

## 0.184.0-dev.1

- 粘贴表格支持显示横向和纵向合并单元格，编辑、草稿恢复及发送后保留合并布局。

## 0.183.2-dev.1

- 改善项目地址表格使用 Shift＋鼠标滚轮左右滚动时的跟手性，消除操作后的拖延。

## 0.183.1-dev.1

- 对话设置选定后自动进入下一项，跳过锁定或不可修改的分类，方便连续完成配置。
- 将输入框的模型、思考等级和其他配置合并为一个设置入口，支持分类悬停与手机点击选择；DeepSeek 团队协作在菜单内直接切换。

## 0.183.0-dev.1

- DeepSeek 对话新增智能体团队协作开关，支持通过共享任务板协调分工与进度，并记住各对话的选择。

## 0.182.13-dev.1

- 统一刷新时的加载提示，减少连接工作台与读取对话之间的画面闪现。

## 0.182.12-dev.1

- 恢复因历史文件被替换而脱节的对话记录，避免刷新时反复显示过期的回复状态。

## 0.182.11-dev.1

- 修复回复正常结束后排队消息未自动发送，以及刷新后已结束回复重新显示为进行中的问题。

## 0.182.10-dev.1

- 调整已编辑文件明细浮窗的位置，使其右边缘与输入框对齐。

## 0.182.9-dev.1

- 修复文件浮窗滚动时鼠标经过文件项的高亮延迟，改善列表和网格的跟手性。

## 0.182.8-dev.1

- 改善并发窗口刷新时的加载布局，让对话面板在加载期间保持完整高度。

## 0.182.7-dev.1

- 减少文件夹浮窗滚动时的重复重绘，改善鼠标滚轮的跟手性。

## 0.182.6-dev.1

- 改善终端浮窗拖动的跟手性，减少移动窗口时的卡顿与延迟。

## 0.182.5-dev.1

- 恢复桌面终端浮窗的自由拖动与宽高缩放，并记住窗口位置和大小。

## 0.182.4-dev.1

- 将 DeepSeek 本机会话交接入口收进对话菜单，不再显示在聊天正文顶部。

## 0.182.3-dev.1

- 改善右侧文件浏览器的滚动流畅度，减少聊天持续回复时的卡顿。

## 0.182.2-dev.1

- 修复并发模式中新建对话替换当前窗口的问题，改为新增并选中独立窗口，保留已有对话。

## 0.182.1-dev.1

- 调整聊天执行状态的位置，正在思考或执行的提示始终显示在操作记录下方。

## 0.182.0-dev.1

- 移除输入框的草稿暂存与草稿箱功能；普通消息和图片附件不再等待草稿连接确认。

## 0.181.1-dev.1

- 恢复单聊右上角的终端按钮，支持电脑和手机直接打开本机终端。

## 0.181.0-dev.1

- 移除独立的开发工具按钮、浮窗及快捷搜索入口，保留草稿暂存、文件、终端、消息搜索和图片标注功能。

## 0.180.9-dev.1

- 修复单聊消息区左右留白不一致的问题，让 AI 正文左侧和用户气泡右侧分别与输入框对齐。

## 0.180.8-dev.1

- 恢复单聊右上角的开发工具和文件入口，手机也可直接打开文件区。
- 手机扫码连接自动匹配当前访问地址，本机访问时优先选择局域网地址，无需先选择网络。

## 0.180.7-dev.1

- 统一全局按钮图标的默认线条明晰度，修复文件夹、工具栏和输入框等图标比开发工具图标偏暗的问题。

## 0.180.6-dev.1

- 修复暗色主题下文件变化等浮窗背景全透明、聊天文字透出的问题。

## 0.180.5-dev.1

- 手机扫码连接页分开展示本机局域网和组网地址，点击即可选择二维码使用的地址，并保留自定义内网穿透地址输入。

## 0.180.4-dev.1

- 恢复文件变化、定时发送等浮窗在按钮旁的位置，文件预览、终端、附件和开发工具恢复居中，快捷搜索恢复顶部居中。

## 0.180.3-dev.1

- 全局加载动画统一为五条竖柱起伏效果，适配各处尺寸和主题颜色，并支持减少动态效果。

## 0.180.2-dev.1

- 图片预览改为居中浮窗，保留四周留白、调宽、铺满与还原、切图和标注操作。

## 0.180.1-dev.1

- 修复图片预览被消息或输入框限制高度和裁切的问题，查看图片与铺满窗口使用页面可用空间，并保留主题与关闭后的焦点。

## 0.180.0-dev.1

- 网页设置新增手机扫码连接，可生成短时有效、仅能使用一次的二维码或配对链接；手机在浏览器确认后即可连接电脑，原配对码方式继续保留。

## 0.179.2-dev.1

- 取消工作区上传的单文件大小限制，支持上传超过 512 MB 的文件；上传失败时单独显示完整原因与文件名，并明确提示磁盘空间不足。

## 0.179.1-dev.1

- 改善文件夹上传选择，支持继续添加多个文件夹后统一上传，也可一次拖入多个文件夹，并可在上传前移除选错的项目。

## 0.179.0-dev.1

- 文件面板支持选择本机文件夹，并按原目录结构上传其中的文件；可从上传按钮或目标文件夹的右键菜单使用。

## 0.178.19-dev.1

- 图片预览与图片标注也统一使用公共抽屉，保留切换图片和标注保存，并支持宽度记忆与铺满窗口。

## 0.178.18-dev.1

- 修复连接短暂失败后发送按钮可能一直不可用的问题；增加自动恢复、超时提示和重试入口，并保留未发送的草稿。

## 0.178.17-dev.1

- 恢复并发对话窗口顶部的终端按钮，可直接打开对应对话的终端；修复终端抽屉可能一直显示正在启动的问题。

## 0.178.16-dev.1

- 修复刷新后多个窗口可能一直加载对话的问题；模型列表暂时为空或读取失败时自动重试，并显示失败原因。

## 0.178.15-dev.1

- 修复搜索索引后台更新拖慢聊天连接的问题，减少刷新页面时的连接超时，并避免重复更新已经过期的索引。

## 0.178.14-dev.1

- 功能浮窗统一为快速侧边抽屉，文件预览、终端、项目地址、开发工具、附件、草稿箱、搜索、文件改动明细和定时发送使用一致的开关与宽度调节。
- 保留图片预览、审批提问和确认对话框的专用交互。

## 0.178.13-dev.1

- 缩小新建对话扇形菜单的展开范围和图标，恢复 Antigravity 图标的原始渐变配色。

## 0.178.12-dev.1

- 修复连接恢复后仍残留超时提示的问题；引擎状态读取失败会自动重试，并区分连接失败与工具确实不可用。

## 0.178.11-dev.1

- 加快文件抽屉展开和收起的速度，减少等待感。

## 0.178.10-dev.1

- 输入框的新建对话入口支持扇形展开各模式图标，可直接选择模式创建对话，并保留原草稿。

## 0.178.9-dev.2

- 改善大量界面图标同时显示时的页面流畅度，并保留操作反馈动画。

## 0.178.9-dev.1

- 精简对话顶部，移除标题右侧的一排快捷图标。

## 0.178.8-dev.1

- 修复多窗口刷新后模型和思考等级可能一直无法加载的问题，连接或模型读取暂时失败后可自动恢复。

## 0.178.7-dev.1

- 统一网页操作图标并增加交互动画，支持减少动态效果。

## 0.178.6-dev.1

- 修复消息发出后，切换或刷新对话时已发送文字又回到输入框的问题；保留发送期间新写的草稿和失败后的恢复内容。

## 0.178.5-dev.1

- 文件抽屉的打开和关闭按钮保持相同位置，切换主题、调整窗口或抽屉宽度后仍可原位点击。

## 0.178.4-dev.1

- 文件抽屉支持拖动左边缘调整宽度并记住设置，可用键盘调节或双击恢复默认宽度。

## 0.178.3-dev.1

- 文件浏览器的桌面浮窗改为右侧滑入的圆角抽屉，支持滑动关闭，保留目录、搜索和文件编辑状态。

## 0.178.2-dev.1

- 普通单题选择点击选项后直接发送；其他答案、多题、多选和审核保留填写或确认步骤。

## 0.178.1-dev.1

- 修复纯文本发送后输入框长时间等待、后续消息无法及时发送的问题。
- 修复输入框准备期间首次回车无响应的问题；修改草稿或切换对话后取消原发送操作。

## 0.178.0-dev.1

- 移除开发小队的入口和相关功能。

## 0.177.9-dev.1

- 修复本机添加图片因等待会话校验而一直处理中、无法发送的问题；图片读取超时后可重试或移除。

## 0.177.8-dev.1

- 扩大开发工具入口的点击区域，支持会话加载期间直接打开窗口并查看状态。

## 0.177.7-dev.1

- 简化代码改动审阅：选择文件即可提出修改意见，保存后可直接添加到聊天；历史编号、来源信息和构建文件按需展开。

## 0.177.6-dev.1

- 修复粘贴图片时，对话区域可能因附件状态切换而反复跳动的问题。
- 统一开发工具各页签的同级文字和按钮字号，路径与状态保留辅助层级，并随字体设置同步调整。

## 0.177.5-dev.1

- 改善图片附件的处理速度，减少发送前的等待，并保留刷新恢复能力。
- 修复重命名暂存草稿时可能意外发送输入框内容的问题。

## 0.177.4-dev.1

- 改善图片粘贴时的响应速度，处理过程中及时显示缩略图。
- 统一开发工具的字体大小，并增强浮窗与背景的区分。

## 0.177.3-dev.1

- 增强开发小队浮窗的边框、投影和标题栏，让窗口在不同主题下更容易辨认。

## 0.177.2-dev.1

- 修复刷新 DeepSeek 对话时加载画面出现本机会话提示，并避免会话状态加载前显示错误的模式。

## 0.177.1-dev.1

- 修复开发小队窗口在部分情况下无法按 Esc 关闭的问题，并保留未提交的任务草稿。

## 0.177.0-dev.1

- 输入框支持逐个查看附件处理状态、重试失败项、调整顺序及预览原件；处理被打断后可继续恢复。

## 0.176.1-dev.1

- 改善并发聊天的内存占用，关闭窗口后及时释放历史和文件预览数据，减少多窗口使用时的卡顿及内存不足风险。

## 0.176.0-dev.2

- 对话支持显示行内和独立数学公式，独立公式可复制原文；金额与代码保持原样。

## 0.176.0-dev.1

- 对话支持直接查看 Mermaid 流程图、时序图等图表，也可切换查看或复制原始内容。

## 0.175.1-dev.1

- 修复任务回合尚未结束时提前显示“已停止”的问题，来源会话恢复前继续核对停止结果，并清除已失效的等待提示。
- 改善设置页面上下滚动的流畅度，尤其是带背景图片的自定义主题，保留即时预览和设置控件操作。
- 修复鼠标位于设置页面右侧留白时滚轮无响应的问题，内容两侧均可上下滚动。

## 0.175.0-dev.1

- 新增方案预览：可在对话中比较、放大 AI 提供的图片或静态页面，手机支持切换查看。
- 支持选择具体方案并补充意见，连同原始版本和预览追加到原会话草稿，发送后可回看独立的方案卡片。
- 保留本设备的选择与未发送意见，支持失败重试，修复追加图片后刷新草稿可能丢图的问题。

## 0.174.1-dev.1

- 修复开发小队停止后长期停留在“正在停止”的问题，待原生引擎确认结束后更新状态；无法确认的回合继续显示待确认。

## 0.174.0-dev.1

- 在正式对话中加入本设备多草稿箱及历史图片标注，保留正文、图片、文档和翻译设置，支持恢复后继续编辑。
- 新增开发工具入口，可运行项目快捷动作、查看日志、汇总代码批注，并预览网页、选取元素和追加真实截图反馈。
- 快捷搜索接入会话正文与工作区文件，支持项目范围筛选、跳转附近消息和定位文件行号。
- 桌面并发窗口顶部标签支持长按拖动调整顺序，并在刷新后保留排列。

## 0.173.0-dev.1

- 新增开发小队：从普通对话交付目标，由总负责人和群负责人自动拆分、派工、独立审查并安排返工，经过两级验收后完成。
- 支持保存团队模板、查看成员会话与候选验证记录、补充要求、暂停、恢复和停止任务；刷新或关闭网页后保留进度，来源对话显示关键阶段更新。
- 首批接入 Codex 与 Claude Code，使用明确提供的专用 Git 工作树串行编码，保留本地提交与验收证据。

## Android 0.175.0-dev.1

- 支持从相册选择二维码图片连接电脑。

## Android 0.175.1-dev.1

- 修复 Windows 终端无法交给 AI 操作的问题。

## Android 0.175.2-dev.1

- 让 App 同步显示 Windows 电脑终端的 AI 接管状态，并在打开 App 终端时保留该状态。

## Android 0.174.0-dev.2

- 长按插队未能立即发送时，消息会保留在队列中并明确提示。

## Android 0.174.0-dev.1

- 支持长按发送按钮立即发送消息，并在当前回复或队列存在时插队。

## Android 0.173.0-dev.1

- 支持扫描或粘贴 Web 端生成的配对链接连接电脑，并提示前往 Web 端设置页面的连接管理使用扫码连接。

## Android 0.173.1-dev.1

- 将扫码连接与手动输入地址和匹配码分开，扫码或粘贴链接后直接完成配对。

## Android 0.173.2-dev.1

- 手动配对页面可返回扫码或粘贴链接，支持切换连接方式。

## Android 0.173.3-dev.1

- 粘贴配对链接时可返回扫码和手动配对方式选择。

## Android 0.173.4-dev.1

- Android 加载动画统一使用与网页端相同的五条动态竖线样式。

## Android 0.172.0-dev.1

- 对话支持显示 Mermaid 图表，可缩放、拖动、查看和复制源码。

## Android 0.171.12-dev.2

- 修复部分设备上定时发送图标无法显示的问题。

## Android 0.171.12-dev.1

- 统一 App 常用操作图标，增加触摸反馈动画并跟随系统动画设置。

## Android 0.171.11-dev.1

- 更新检查改用 sevencn.com 项目版本接口，按返回版本提示升级，并在准备下载时显示进度提示，保留安装包校验和断点续传。

## Android 0.171.10-dev.1

- 点击聊天文件先选择打开或下载，支持预览的文本和图片可直接查看，安装包、压缩包等不支持预览的文件将打开按钮置灰。

## 0.172.6-dev.1

- 减少悬浮提示打扰：切换并发窗口和输入时不再反复弹出说明，精简输入框及模型选项的重复提示，图标按钮保留延迟显示的简短说明。
- 展开的左侧边栏不再弹出对话标题提示，收起后的图标保留完整名称提示。

## 0.172.5-dev.1

- 全局悬浮提示统一跟随主题，保留原有说明和快捷键，并支持键盘聚焦、禁用按钮及浮窗内的提示。

## 0.172.4-dev.1

- 文件浏览器顶部所有按钮改用即时悬浮提示，支持键盘聚焦并保留快捷键；工具栏换行后不再被路径栏遮挡。

## 0.172.3-dev.1

- 收起侧栏后，悬停或用键盘聚焦对话图标可查看完整对话名称及模型，长名称自动换行。

## 0.172.2-dev.1

- 修复引用带图片的消息时原图未随引用发送的问题，保留已有文字和图片草稿。

## 0.172.1-dev.1

- 消息引用改为可编辑的 Markdown 附件，每条最多 5,000 字符；发送后以独立引用卡片显示来源和原文。
- 引用入口始终显示，点击引号图标即可直接引用到输入框。
- 输入框中的粘贴表格默认收起，可按需展开查看或编辑，减少输入区域占用。

## 0.172.0-dev.1

- 用户消息与 AI 回复支持通过三点菜单引用到输入框，保留已有草稿并可继续编辑。

## 0.171.9-beta.2

- Android 改为直接从 GitHub 检查和下载更新，无需连接电脑；Beta 版本可检测后续 Beta 和正式版。
- 修复选择题带图片回答发送后重复显示，刷新页面才恢复的问题。
- 修复侧栏长标题导致聊天列表横向滚动的问题。

## 0.171.9-beta.1

- 发布 Android Beta 测试安装包，统一版本标识，支持覆盖升级并保留现有连接和设置。

## 0.171.9-dev.1

- 将桌面单窗口的对话内容收窄至与输入框相同的宽度，统一消息和文件更改卡片的布局。

## 0.171.8-dev.1

- 修复大型旧对话在传输中断后反复加载失败的问题，自动分段恢复完整历史并保留图片。

## 0.171.7-dev.1

- 微调桌面单窗口用户消息气泡的右侧留白，改善与回复正文的视觉平衡。

## 0.171.6-dev.1

- 移除 Claude 模式输入框中的共享搜索和网页读取开关，避免旧设置影响新消息。

## 0.171.5-dev.1

- 统一桌面单窗口用户消息与 AI 回复的左右留白，使对话边缘对齐。

## 0.171.4-dev.1

- 优化单窗口对话中的文件更改卡片宽度，使其与输入框对齐。

## 0.171.3-dev.1

- 修复 DeepSeek 图文消息发送时短暂出现重复文字气泡的问题。

## 0.171.2-dev.1

- 修复网络恢复后旧对话仍停留在加载失败状态的问题，重新读取对话并保留草稿。

## 0.171.1-dev.1

- 适度收窄桌面单窗口输入框，保持聊天正文宽度和居中布局。

## 0.171.0-dev.1

- 支持只读预览当前对话工作目录以外的文本和图片文件。

## 0.170.5-dev.1

- 优化对话输出时设置页和用量页面的滚动响应，返回对话时保留草稿和回复。

## 0.170.4-dev.1

- 优化检索来源列表的信息层次、滚动与关闭操作，适配桌面和手机，并沿用当前主题与字体设置。
- 优化对话持续输出时设置页的滚动流畅度。

## 0.170.3-dev.1

- 修复已取得的检索来源在后续更新或刷新后消失的问题，保持来源按对话和轮次独立显示。

## 0.170.2-dev.1

- 适度加宽桌面单窗口的聊天内容与输入框，保持居中；手机和多窗口布局保持原有宽度。

## 0.170.1-dev.1

- 移除 DeepSeek 输入框重复的共享搜索和网页读取入口，保留原生网页工具，普通发送不再受旧共享工具偏好影响。

## 0.170.0-dev.1

- 移除群聊入口和群协作功能，统一使用单聊及并发单聊窗口。
- 保留已有聊天记录，原群成员会话可作为普通单聊继续使用。
- 旧群窗口自动恢复到单聊，旧群排队消息停止发送。

## [0.169.2-dev.1] - Remove unavailable shared-search and webpage-reading controls from the Codex composer while preserving supported chats

## [0.169.1-dev.1] - Keep manager replies visible when a group is paused, separate source edits from build output in group file summaries, and simplify shared-web-tool hints

## [0.169.0-dev.1] - Add shared search and webpage reading for Claude Code, supported DeepSeek Harness presets and Antigravity 1.5.16, with provider settings, source previews and tool choices preserved for queued and scheduled messages

## [0.168.3-dev.1] - Show the current replying member names beside the group composer target, following handoffs and concurrent replies and clearing when work finishes

## [0.168.2-dev.1] - Show live Claude, DeepSeek and Antigravity operations in team progress instead of reporting no operations while members are working

## [0.168.1-dev.1] - Restore team communication when existing Codex chats join a group, preserve their history, and stop before sending when automatic tool reconnection fails instead of repeating manager reminders

## [0.168.0-dev.1] - Configure each team member's model, thinking level and permissions independently, retain explicit same-engine batch settings, and preserve member choices in temporary, scheduled and queued messages

## [0.167.8-dev.1] - Exclude empty model placeholders from Token usage breakdowns and filters while retaining measured usage, partial counts and unreported turns

## [0.167.7-dev.1] - Show the shared edited-file summary in group chats as soon as actual edits exist, with line totals, inline review, expandable files and insertion into the current group conversation

## [0.167.6-dev.1] - Improve desktop sidebar resizing responsiveness while preserving saved widths, keyboard controls and theme layouts

## [0.167.5-dev.1] - Restore added and deleted line counts in group results, show unavailable historical counts honestly, and open file contents and recorded diffs from both the group workspace and member workspaces

## [0.167.4-dev.1] - Restore the collapsed sidebar engine-status summary and expand all four connection details on demand

## [0.167.3-dev.1] - Resize desktop floating windows from all four corners while keeping the opposite corner fixed, preserving saved layouts and respecting screen boundaries

## [0.167.2-dev.1] - Focus group chats on the latest reply or verified manager result, keep conclusions and risks visible with the full process folded, and move member management and task status into group settings

## [0.167.1-dev.1] - Place project addresses beside sidebar usage and settings, and open the editable table in a resizable right-side floating window with remembered desktop layout

## [0.167.0-dev.1] - Add a shared project address book with editable cells and column names, dynamic rows and columns, clickable links, automatic saving and recovery of unsaved changes

## [0.166.7-dev.1] - Move each concurrent chat’s queued-message count into its top tab, including inactive individual and team chats, while keeping titles and status controls readable

## [0.166.6-dev.1] - Make custom-theme headers and file panels transparent, align edited-file details and shared overlays with module opacity, and remove extra glass layers across chats

## [0.166.5-dev.1] - Make custom-theme sidebar and settings page backgrounds fully transparent without blur while retaining control and interaction styling

## [0.166.4-dev.1] - Assign team development notes, review documents and acceptance reports to the manager, with member results shared through chat and necessary process documents kept in docs

## [0.166.3-dev.1] - Separate consecutive edited-file cards and activity records in team member history with consistent spacing across themes and screen sizes

## [0.166.2-dev.1] - Have team managers delegate development to other members and verify their results by default, while allowing direct implementation when explicitly addressed or alone in the group

## [0.166.1-dev.1] - Keep the shared input visible while team chats load or retry in concurrent windows, preserving drafts and preventing sends until the group is ready

## [0.166.0-dev.1] - Add a group task-status window with live member activity, dispatch counts and manager conclusions, retain task dependencies, and keep concurrent chats and message drafts usable

## [0.165.17-dev.1] - Keep group communication working across successive replies and member handoffs without reusing expired turn permissions

## [0.165.16-dev.1] - Keep single and team chat windows separated while concurrent conversations reload and their histories are loading

## [0.165.15-dev.1] - Synchronize unread reply-completion dots across the sidebar and concurrent window tabs, clear them when a conversation is viewed, and distinguish running replies from completed unread replies

## [0.165.14-dev.1] - Choose Codex, Claude Code, DeepSeek or Antigravity directly from the sidebar’s new-chat icon menu, with a shared group-chat entry and no need to switch the current mode first

## [0.165.13-dev.1] - Fix the web recovery loop when reopening more than five concurrent chat windows, preserving their conversations, drafts and selected window

## [0.165.12-dev.1] - Show each concurrent chat’s queued-message count beside its title, including inactive windows and team chats, and hide the count when its queue is empty

## [0.165.11-dev.1] - Restore the running-status text shimmer in dark and light web themes, matching the app’s neutral colors and respecting reduced-motion preferences

## [0.165.10-dev.1] - Make desktop file-browser dragging more responsive across themes and during streamed replies, retaining saved window geometry and restoring text updates after each gesture

## [0.165.9-dev.1] - Preserve Antigravity model and thinking selections across page refreshes, delayed catalog loading and temporarily unavailable model lists

## [0.165.8-dev.1] - Show Antigravity questions inside their source chat instead of the approvals dialog, retaining answer drafts across navigation and concurrent windows while keeping permission decisions separate

## [0.165.7-dev.1] - Keep Antigravity and shared streamed replies steady while text grows by following resized content before paint, preserving manual scrolling and Markdown formatting

## [0.165.6-dev.1] - Show only Token speed in the composer footer, using a dash when no rate is measurable and removing thinking, tool and sampling status labels

## [0.165.5-dev.1] - Preserve Antigravity's completed file-change cards after native edits, reconnects and incomplete workspace scans, with accurate final diffs and no duplicate file counts

## [0.165.4-dev.1] - Prefer natural paragraphs in ordinary Antigravity replies and reduce unnecessary headings, bullet lists and nested outlines

## [0.165.3-dev.1] - Guide Antigravity to explain results clearly and keep unnecessary filenames, selectors and code out of ordinary reply prose

## [0.165.2-dev.1] - Render Antigravity and all AI replies with shared headings, paragraph spacing and nested lists across live messages, history, translations and team chats

## [0.165.1-dev.1] - Allow existing Antigravity chats to create or join team chats from the sidebar without the obsolete preview restriction

## [0.165.0-dev.1] - Add Antigravity to team chats with new or existing members, native model and thinking choices, tool approvals, interactive questions, member handoffs and pause/continue

## [0.164.9-dev.1] - Stop repeated permission prompts for built-in group communication while preserving command, file and third-party tool approvals

## [0.164.8-dev.1] - Open changed files and diffs directly from group results, keep member questions and approvals visible, and distinguish active work, pending stops and unfinished outcomes clearly

## [0.164.7-dev.1] - Limit direct chat-file downloads to installers and archives, keeping source files and other ordinary references free of download controls

## [0.164.6-dev.1] - Separate shortcut-reference cards and group headings in settings with consistent spacing on desktop and mobile

## [0.164.5-dev.1] - Restore the input box’s top border in custom themes, including while focused or generating a reply

## Android [0.138.4-dev.1] - Use Enter to insert line breaks in chat drafts and send messages only through the composer send button

## Android [0.138.3-dev.1] - Restore full-width settings content and shared native rows so saved computer connections and their actions use the available card width

## Android [0.138.2-dev.1] - Keep settings sections collapsed by default and remember expanded or collapsed sections across App restarts and updates

## Android [0.138.1-dev.1] - Restore Antigravity’s shared edited-files summary with live updates, review and insert actions, accurate file totals and final reverted-change handling

## Android [0.138.0-dev.1] - Answer native Codex questions and MCP authorization forms in the App, keep requests in their source chats, and correct Claude connection status and Antigravity question branding

## Android [0.137.1-dev.1] - Transfer chat files through the App with visible progress and cancellation, preserve download history, and fail clearly when a connection stalls

## Android [0.137.0-dev.1] - Download files and packages directly from AI reply links and paths, and place user-message time, copy and resend together in one compact row

## [0.164.4-dev.1] - Download files directly from AI reply links and paths across chat modes, resolving each file in its source conversation and retaining retryable download errors

## [0.164.3-dev.1] - Remove the overlapping Chat/Teamwork sidebar row and keep one All/Individual/Groups selector for conversation browsing

## [0.164.2-dev.1] - Replace group mode with one message-driven session, normal native tools for every member, automatic handoffs and rework, a focused manager result and collapsible activity; retain original chats and permissions

## [0.164.1-dev.1] - Resume settled existing group rounds through member handoffs, preserve accepted work and route review-only write restrictions back to implementers without treating them as project blockers

## [0.164.0-dev.1] - Let group members exchange addressed messages and hand off work automatically, route manager feedback directly into rework, preserve unread messages and show completion only after an explicit current review

## [0.163.4-dev.1] - Continue authorized unfinished group work after corrective feedback, preserve deliberate stops across progress replies and hide empty resume records and duplicate status answers

## [0.163.3-dev.1] - Put manager-reviewed group results first, fold collaboration records, keep review blockers visible and refresh acceptance after new follow-up work

## [0.163.2-dev.1] - Group member execution records under one entry per member, organize historical sessions by round and load replies, operations and files only when expanded

## [0.163.1-dev.1] - Show each group pause reason once while preserving distinct error details, member replies and continuation controls

## [0.163.0-dev.1] - Separate individual and group chat browsing with combined type, engine and search filters, and remember the collapsible pinned section

## [0.162.2-dev.1] - Show sending dates for user and AI group messages, retain each AI reply’s elapsed time across refreshes, recover available native history timing and keep timestamps visible in all themes

## Android [0.136.8-dev.1] - Keep command approvals visible until the computer confirms them, allow retry after delivery failures, and prevent duplicate or unrelated requests from replacing each other

## Android [0.136.7-dev.1] - Hide unknown and synthetic placeholders from model usage details while preserving totals and explaining usage without a valid model name

## Android [0.136.6-dev.1] - Reduce excess height and vertical padding in the single-line editing-files summary above the composer

## Android [0.136.5-dev.1] - Restore the original Antigravity gradient icon in sidebar conversations, empty states and completion notices

## [0.162.0-dev.1] - Share pre-join text from existing conversations with fellow group members, preserve each original chat, backfill older groups and clearly mark excerpts or unavailable history

## Android [0.136.4-dev.1] - Show a solid square for the active reply action and align schedule, attachment and send controls with equal widths and spacing

## [0.161.0-dev.1] - Let group members discuss, edit the shared project and verify each other’s work in one continuous conversation, automatically continue approved tasks, preserve single-chat permissions and recover older work without repeated start prompts

## Android [0.136.3-dev.1] - Limit expanded queued messages to a two-message viewport with vertical scrolling so long queues leave room for chat

## Android [0.136.2-dev.1] - Separate Token usage model details with dividers and spacing, align metric labels and complete counts in two columns, and use consistent heading typography

## Android [0.136.1-dev.1] - Center the editing-files summary at the same narrowed width as its expanded floating details panel

## Android [0.136.0-dev.1] - Remove the separate Antigravity account settings, login terminal and quota controls from the App; chats use the connected computer’s existing service and account state

## Android [0.135.3-dev.1] - Reduce vertical padding and excess height below the single-line usage metrics so the composer sits closer to the bottom

## Android [0.135.2-dev.1] - Attach the editing-files summary above the input without covering chat activity, and show expanded file details in a separate centered panel about 20% narrower than the input

## Android [0.135.1-dev.1] - Display composer Token usage and live speed inline, and show complete Token counts in the composer and sidebar without K, M or B abbreviations

## Android [0.135.0-dev.1] - Show current-chat Token usage and live output speed below the composer, with today and all-time usage in the sidebar and tappable model details

## [0.160.2-dev.1] - Record native Antigravity prompt token usage in chat, daily and total statistics, including cache and thinking counts, without counting context occupancy or replayed history as consumption

## [0.160.1-dev.1] - Automatically return failed group acceptance to the responsible implementers, pass concrete findings to repairs, recheck affected dependents and repeat read-only acceptance within the existing retry limit

## Android [0.134.0-dev.2] - Answer and recover Antigravity interactive questions with the existing choice cards, preserve replies in chat history and show native thinking status

## Android [0.134.0-dev.1] - Add Antigravity mode with native chats, account models and reasoning choices, permission approvals, a reusable login terminal and account quota in settings

## [0.160.0-dev.1] - Share Antigravity thinking, plan and tool states, live file changes, engine-labeled approvals and interactive questions with the existing chat components; preserve answers as user messages and recover pending questions after reconnecting

## [0.159.1-dev.1] - Keep remembered group approvals silent by restoring the shared request dialog, while preserving manual handling for new requests and failed automatic decisions

## [0.159.0-dev.1] - View Antigravity account plan, remaining and used model-group quota, reset times and refresh status directly in settings

## [0.158.1-dev.1] - Keep authorized group tasks moving by reconciling completion status and automatically repairing a bounded integration failure while preserving original work and file scope

## [0.158.0-dev.1] - Add a responsive workspace file grid and a resizable desktop file-browser window with remembered position, size and layout, preserving file actions, search and editor drafts when docking

## [0.157.0-dev.1] - Bind an existing group chat to a directory from the file-tree menu, preserve its history and members, and use the new workspace in subsequent model turns

## [0.156.0-dev.1] - Add Antigravity as a fourth web chat mode with native sessions, streaming, account models, web approvals and an in-app login terminal

## [0.154.1-dev.1] - Recover group development when project-relative task paths omit a uniquely identifiable project prefix, and distinguish unstarted or unfinished development from acceptance and final summaries

## [0.154.0-dev.1] - Execute explicit group operations with one owner, preserve engine permissions, recover interrupted steps and track independent service restarts

## [0.152.14-dev.1] - Align group member activity, reply details and round status with the centered chat and composer column

## [0.152.13-dev.1] - Show today’s token usage across all chats below the composer, with local-midnight rollover and model details

## [0.152.12-dev.1] - Float composer file details over chats without shifting the page, with compact app-style file rows and direct previews in the correct workspace

## Android [0.133.5-dev.1] - Float active file changes above the composer without moving the chat viewport

## [0.152.11-dev.1] - Make expanded composer file details readable as rows with paths, aligned line counts and separately folded build outputs

## [0.152.10-dev.1] - Make composer file details expandable on desktop in both individual and group chats

## [0.152.9-dev.1] - Keep group composer file counts up to date during successful edits and identify pending line statistics until native diffs arrive

## [0.152.8-dev.1] - Show live group member operations, edited file counts and recent activity outside folded logs, with clear notices when operation updates pause

## [0.152.7-dev.1] - Recover group stop confirmation and resume after a member stops or a newer reply starts in the same conversation

## [0.152.6-dev.1] - Keep the shared composer height stable when switching between concurrent group and single chats with file changes

## [0.152.5-dev.1] - Restore model icons in group member tabs while preserving the compact layout on desktop and mobile

## [0.152.4-dev.1] - Ask for a group name before creating a team chat, with cancellation and retry support on desktop and mobile

## [0.152.3-dev.1] - Make terminal and file floating windows easier to distinguish with clearer title bars, borders, shadows and active-window emphasis in dark, light and warm themes

## [0.152.2-dev.1] - Advance chat settings automatically from model to reasoning to permissions after each selection, including DeepSeek Agent selection

## [0.152.1-dev.1] - Restore visible text selection and insertion cursors in the syntax-highlighted file editor across themes

## [0.152.0-dev.1] - Configure multiple models with display names and a default in each DeepSeek API profile, test them together, and switch models in normal and group chats

## [0.151.0-dev.1] - Remove web voice input and speech recognition settings, and restore this installation to HTTP access

## [0.150.4-dev.1] - Show speech recognition directly in the chat input while speaking, preserving draft edits and correcting text in place when recording ends

## [0.150.3-dev.1] - Identify model service region restrictions correctly and document per-service proxy setup to restore chat access

## [0.150.2-dev.1] - Restore web access after enabling local HTTPS, including startup readiness checks and authenticated API/WebSocket proxy connections

## [0.150.0-dev.1] - 服务端新增离线语音转写接口（P0）：Paraformer 中文识别 + CT-Transformer 自动标点，/api/v1/voice/transcribe，模型本地运行、断网可用；网页聊天输入框新增麦克风按钮（localhost 或 HTTPS 下可用）；服务端新增自签 HTTPS 模式（--tls / DEVWISP_TLS=1），局域网 IP 访问也可用麦克风

## [0.149.9-dev.1] - 待验证：修复群聊内容与输入框的居中对齐，并在顶部成员标签显示对应模型图标

## [0.149.8-dev.1] - Ctrl/Command-click sidebar chats to select multiple conversations, then use Delete or the bulk delete button to confirm deletion

## [0.149.7-dev.1] - End completed group work with a clear result, remove stale development and continuation choices, and distinguish finished discussions from unfinished tasks

## [0.149.6-dev.1] - Double-click supported scripts in the workspace file tree to run them in the terminal

## [0.149.5-dev.1] - Restore member thinking and action status, operation records, changed-file cards and live composer file summaries in group chats

## [0.149.4-dev.1] - Keep independent group assignments moving past blocked work, carry accepted artifacts into fresh recovery snapshots and report the actual remaining blockers

## [0.149.3-dev.1] - Measure streamed thinking as well as replies, distinguish hidden reasoning and tool stages, and keep live speed isolated across model segments and group members

## [0.149.2-dev.1] - Keep group development sessions under their group and fold old member histories without removing conversations or work

## [0.149.1-dev.1] - Keep composer speed tied to current streamed output across engines and group chats, recovering after pauses without waiting for final usage

## [0.149.0-dev.1] - Show live and final average output-token speed beside composer usage across engines and group conversations

## [0.148.1-dev.1] - Restore reliable group stopping, clear confirmed stopped replies and preserve unfinished work for safe continuation

## [0.148.0-dev.1] - Bring shared message actions, reply translation, answer choices, member file details, exports, quoting and pinning to group chats while preserving independent drafts and responsive history navigation

## [0.147.29-dev.1] - Distinguish finished group rounds from blocked work, show assignment progress and make continuation controls reflect the remaining work

## [0.147.28-dev.1] - Keep group reply results and important warnings visible while collapsing lengthy process notes and detailed reports

## [0.147.27-dev.1] - Restore Escape to pause replies in the active group while preserving drafts and prioritizing menus, dialogs and input composition

## [0.147.26-dev.1] - Keep mobile group chats scrollable during pauses, collapse long diagnostics and keep task recovery reachable above the composer

## [0.147.25-dev.1] - Resume group development after Android verification without treating local build caches as out-of-scope source changes

## [0.147.24-dev.1] - Recover group development after source changes, preserve finished member work and resume dependent tasks safely

## [0.147.23-dev.1] - Recover queued message saves after edit leases expire and restore normal input when releasing an edit fails

## [0.147.22-dev.1] - Keep group reply stopping in the composer and show Continue only after member replies have stopped

## [0.147.21-dev.1] - Restore group conversation Token totals and model details across member and development sessions

## [0.147.20-dev.1] - Keep queued message edits stable during refreshes and recover dismissible connection notices without losing drafts

## [0.147.19-dev.1] - Distinguish group conversations in the sidebar with a leading group icon

## [0.147.18-dev.1] - Keep group errors inside their conversation panes, restore sending from paused chats and prevent one stalled queue from blocking other conversations

## [0.147.17-dev.1] - Make group model settings directly accessible and keep reasoning levels compatible when switching models

## [0.147.16-dev.1] - Let group chats automatically move from discussion to a validated development plan without requiring an extra start click or internal marker

## [0.147.15-dev.1] - Align group chats with custom theme backgrounds and text colors across individual and concurrent views

## [0.147.14-dev.1] - Keep group and individual chat composer heights consistent when switching concurrent panes

## [0.147.13-dev.1] - Recover preserved group development work without reverting newer fixes and retain queued messages when immediate delivery fails

## [0.147.12-dev.1] - Restore the Continue button for interrupted conversations after restart or reload while preserving drafts and preventing duplicate continuation

## [0.147.11-dev.1] - Keep repeated group approval waits out of chat history while preserving current request status and real messages

## [0.147.9-dev.1] - Keep remembered automatic approvals out of dialogs while preserving manual handling when approval fails

## [0.147.8-dev.1] - Restore group development when discussion replies omit protocol markers and make starting development directly accessible

## [0.147.7-dev.1] - Let paused group discussions enter development using the latest confirmed assignments while preserving unfinished work

## [0.147.6-dev.1] - Allow stopped, cancelled and failed individual chats to join groups once their replies have ended

## [0.147.5-dev.1] - Restore all-member replies to ordinary messages in paused groups while preserving unfinished development tasks and directed recipients

## [0.147.4-dev.1] - Restore sending follow-up messages to paused group development workers and make backend updates activate promptly after chats finish

## [0.147.3-dev.1] - Compact group chat headers into two rows, keeping actions reachable and member lists horizontally scrollable on narrow screens

## [0.147.2-dev.1] - Restore group reply stopping, immediate queued input and paused-round sending while preserving messages and attachments

## [0.147.1-dev.1] - Unify approvals and questions in one global dialog across individual, group and concurrent chats, with source links and retained answers when deferred

## [0.147.0-dev.1] - Remember approval choices by operation type across all chats in the browser, with persistent preferences and revocation in settings

## [0.146.7-dev.1] - Show member approvals and questions in the correct group, retain simultaneous requests and keep unrelated individual chats free of group approval dialogs

## [0.146.6-dev.1] - Restore first replies from newly created group members and allow confirmed unsent attempts to resume while preserving existing work

## [0.146.5-dev.1] - Keep group development preparation within the planned projects, show preparation progress and allow oversized or paused preparations to stop safely

## [0.146.4-dev.1] - Restore the close button for concurrent individual chats on mobile so accidental extra windows can be closed

## [0.146.3-dev.1] - Restore paused group development around unrelated source links and let members leave paused or running rounds while preserving conversation history and unfinished work

## [0.146.2-dev.1] - Keep one shared input area below concurrent individual and team chats, preserving conversation drafts, attachments and queue edits when switching windows

## [0.146.1-dev.1] - Preserve AI question cards and answer drafts when switching concurrent conversation panes, with keyboard focus selecting the correct answer destination

## [0.146.0-dev.1] - Open individual and team chats together in concurrent windows with shared navigation and preserved drafts and attachments

## [0.145.0-dev.1] - Open team chats in concurrent windows from the sidebar, with independent composers, shared workspace tools and restored layouts

## [0.144.0-dev.1] - Merge upstream image answers, Windows terminal handoff and Harness management with parallel collaboration and queue stability fixes

## [0.143.0-dev.1] - Discuss in parallel in team chats, then assign isolated development tasks with dependency scheduling, checked integration and a shared summary

## [0.142.0-dev.1] - Add @member suggestions and directed replies inside team chats, preserving recipients through translation and queued delivery

## [0.141.0-dev.1] - Reuse the single-chat composer in team chats with attachments, translation, model settings and queued delivery; collapse injected collaboration context by default

## [0.140.0-dev.1] - Add team-chat dissolution from the sidebar menu, releasing members to individual chats while preserving their histories

## [0.139.3-dev.1] - Restore sidebar renaming for team chats and preserve custom group names across messages

## [0.139.2-dev.1] - Restore Codex chat and queued-message delivery after collaboration locking changes

## [0.139.1-dev.1] - Explain missing collaboration routes when the backend needs updating and improve sidebar retry usability

## [0.139.0-dev.1] - Add chat-style collaboration groups with empty creation, dynamic repeated-engine members, sidebar invitations and shared conversation rounds

## [0.138.4-dev.1] - Reduce file-tree scrolling paint costs with measured offscreen groups while preserving file navigation and scroll positions

## [0.138.3-dev.1] - Simplify team setup to two assistant selectors and one request, with automatic titles and optional settings folded away; 修正桌面模型发布配置层并支持登记交还会话到桌面工作区

## [0.138.2-dev.1] - Improve sidebar scrolling and pause reply animations outside the visible conversation list; 修复管理员控制器启动后多余引导窗口仍保留

## [0.138.1-dev.1] - Improve long conversation scrolling and highlight historical code only as it approaches the viewport; 修复 Windows 重启控制器无法执行 pnpm 以及退出未关窗

## [0.138.0-dev.1] - Let team tasks continue existing single chats with their native context and protect busy or queued conversations from conflicting handoffs; 支持发布当前模型到桌面 Harness 并提示原生会话落盘状态

## [0.137.5-dev.1] - Replace native usage filters with themed menus and keyboard selection

## [0.137.4-dev.1] - Unify chat and team conversation sidebars and workspace tools, with one title icon per participating model

## [0.137.3-dev.1] - Fix local terminal cold startup under uvloop and retain useful startup error diagnostics

## [0.137.2-dev.1] - 修复 Ctrl+C 中断启动脚本导致重启菜单不显示

## [0.137.1-dev.1] - Show live per-model token breakdowns on hover or tap beneath chat composers; 修复 Windows 停止服务后窗口关闭并支持同窗口重新启动

## [0.137.0-dev.1] - Add a web team workspace with independent cross-engine implementer/reviewer conversations, bounded handoffs and durable task recovery; 支持 Harness 原生会话发现与网页交还接管

## [0.136.4-dev.1] - Show token usage trends as responsive line charts with hover, touch and keyboard data labels

## Android [0.133.4-dev.1] - Download updates through the app's own network with resumable progress, retry and verified installation

## [0.136.3-dev.1] - Show live token totals across all conversations and engines beside current chat usage beneath the composer; 修复管理员启动后原 bat 窗口一直保留

## [0.136.2-dev.1] - Push committed token usage to chat footers and statistics in real time, preserving newer counts across delayed responses and reconnects; Windows 启动入口支持通过 UAC 使用管理员 PowerShell

## [0.136.1-dev.1] - Show current chat token usage beneath the web composer with automatic updates; 区分 Harness 本机运行与 API 错误并明确配置使用范围

## [0.136.0-dev.1] - Add persistent, channel-independent chat token statistics across all three engines alongside existing platform usage dashboards; 支持 Harness 自动管理安装、运行检查与外部程序配置

## Android [0.133.3-dev.1] - Align live reply timers with turn starts and server time across devices

## Android [0.133.2-dev.1] - Let the chat browser handle be dragged to either edge and remember its position

## Android [0.133.1-dev.1] - Unify compact browser edge handles without oversized shadows and localize the external-browser action

## Android [0.133.0-dev.1] - Add historical download deletion and movable browser controls, fix duplicate bookmarks and keep back gestures within page history

## Android [0.132.2-dev.1] - Refine browser address and navigation controls, themed bottom sheets and library/loading states

## Android [0.132.1-dev.1] - Move browser addresses above the bottom buttons and let both control rows collapse for more page space

## Android [0.132.0-dev.1] - Move the browser to a dedicated full-screen page while retaining minimized pages and browsing state

## Android [0.131.2-dev.1] - Make browser bookmarks directly accessible, edit addresses inline and simplify the minimized browser entry

## Android [0.131.1-dev.1] - Show update download progress in the app with cancel and minimize controls instead of system download notifications

## Android [0.131.0-dev.2] - Publish a discoverable LAN update for the DeepSeek run-details build

## Android [0.131.0-dev.1] - Add collapsible DeepSeek reply details with reported token usage, runtime status and request context

## Android [0.130.1-dev.1] - Improve terminal clipboard paste and localize terminal controls and the waiting state

## Android [0.130.0-dev.1] - Add retained browser pages, address search, bookmarks, history and page tools while keeping the native floating interface

## Android [0.129.5-dev.1] - Add terminal connection recovery and preserve cross-screen text selection with scrollback

## [0.135.15-dev.1] - Keep the chat viewport stable when expanding operation records and loading command output

## Android [0.129.4-dev.1] - Keep question answers between assistant segments and center question cards

## [0.135.14-dev.1] - Match edited-file cards, controls and review diffs to the warm theme

## Android [0.129.3-dev.1] - Balance DeepSeek icon sizing, add engine icons to assistant names and match DeepSeek user bubble colors to the web

## Android [0.129.2-dev.1] - Align DeepSeek Harness questions with Codex and retain submitted answers in conversation history

## Android [0.129.1-dev.3] - Correct DeepSeek icon proportions, restore direct switches to the other two modes and align the xhigh reasoning label

## Android [0.129.0-dev.2] - Add DeepSeek mode with conversation switching, Agent and permission preferences, queued messages, approvals and plan reviews

## [0.135.13-dev.1] - Restore edited-file summaries, line counts and review diffs for Claude and DeepSeek turns

## [0.135.12-dev.1] - Show submitted DeepSeek question answers as user messages and retain them in conversation history

## [0.135.11-dev.1] - Prevent backdrop blur from slowing desktop terminal and preview window dragging and resizing

## [0.135.10-dev.1] - 迁移冲突的对话切换快捷键为 Alt 加上下方向键

## [0.135.9-dev.1] - 统一 Codex 与 DeepSeek 选择题选项和回答界面

## [0.135.8-dev.1] - 修复首次启动失败后 DeepSeek 会话无法恢复

## [0.135.7-dev.1] - 修复 Windows 下 Harness 原生组件加载失败并保留聊天工作目录

## [0.135.6-dev.1] - 修复 Windows 下 DeepSeek 附件目录无效导致消息无法发送

## [0.135.5-dev.1] - 修复 DeepSeek 消息停留队列及插队发送返回 500

## [0.135.4-dev.1] - Prevent chat scroll jumps when expanding DeepSeek run details, reasoning and child-agent information

## [0.135.3-dev.1] - Keep file-tree action shortcuts consistent across files, folders and changing menu contents

## [0.135.2-dev.1] - Add an independent copy action below each assistant reply table, preserving rows and columns for pasting

## [0.135.1-dev.1] - Enforce DeepSeek plan approval before local mutations, command escalation, remote tools, delegation and general PTC execution; release workspace execution only after an approved review

## [0.135.0-dev.1] - Preserve DeepSeek native runtime state across turns and display execution status, provider reasoning, token/context usage and child-agent activity

## [0.134.9-dev.1] - Prevent vertical jumps when switching among Codex, Claude Code and DeepSeek API settings or loading their configurations

## [0.134.8-dev.1] - Arrange the mobile file tree header into separate title and action rows with comfortable touch targets

## [0.134.7-dev.1] - Keep mobile table scrolling from triggering the conversation sidebar, file tree or preview back gesture

## [0.134.6-dev.1] - Unify settings typography into consistent title, control and description sizes across modules, themes and text-size preferences

## [0.134.5-dev.1] - Synchronize chat, composer and changed-file summary font sizes across themes and global text-size settings

## [0.134.4-dev.1] - Show DeepSeek readiness alongside Codex and Claude Code in the sidebar with automatic status refresh

## [0.134.3-dev.1] - Show DeepSeek questions inside their own conversation with theme-aware colors instead of a blocking approval dialog

## [0.134.2-dev.1] - Compact DeepSeek question cards on mobile with pane-sized scrolling and always-visible decision buttons

## [0.134.1-dev.1] - Fix Mercury reasoning compatibility in DeepSeek mode and show actionable API failures without exposing provider diagnostics

## [0.134.0-dev.1] - Add native DeepSeek Agent selection with Standard, PTC, Minimal and Creator presets, persistent session bindings and compatibility for existing chats

## [0.133.1-dev.1] - Fix terminal cold-start failures by waiting for tmux session creation before attaching, while preserving reconnects

## [0.133.0-dev.1] - Add native DeepSeek questions and plan reviews, terminal handoff, configured SSH MCP with browser approvals, live follow-up messages and five permission modes

## [0.132.1-dev.1] - Show all three chat engine logos with direct switching and a highlighted current mode

## [0.132.0-dev.1] - Add named DeepSeek API profiles and connection diagnostics, align settings typography and restore the compact logo engine switch

## [0.131.0-dev.1] - Support third-party DeepSeek Harness APIs through OpenAI Responses, Anthropic Messages and OpenAI Chat Completions with native streaming and tools

## [0.130.2-dev.1] - Replace the temporary DeepSeek badge with its official blue whale icon throughout the interface

## [0.130.1-dev.1] - Fix unreadable chat mode dropdown options across themes and operating-system color preferences

## [0.130.0-dev.1] - Add the local DeepSeek Harness engine with streamed replies, tool activity, browser approvals, persistent sessions and private API settings

## [0.129.5-dev.1] - Complete directory search and replacement beyond former scan limits with live progress and support for large text files

## [0.129.4-dev.1] - Make desktop floating windows follow dragging smoothly while preserving saved positions and sizes

## [0.129.3-dev.1] - Remember separate desktop file-preview and terminal window positions and sizes with movable, resizable panels

## Android [0.128.0-dev.2] - Add a resizable terminal window with remembered height and keyboard-aware bounds

## [0.129.2-dev.1] - Persist SSH server removal immediately and keep deleted servers from reappearing after refresh

## [0.129.1-dev.1] - Let SSH server titles use editable names, including Chinese names, while preserving saved connections

## [0.129.0-dev.1] - Configure operation permissions and approval policies separately for each SSH MCP server

## [0.128.2-dev.1] - Keep AI terminal handoff through temporary status-query failures and verify the authorized terminal pane before each operation

## Android [0.127.4-dev.1] - Close the composer settings popup after completing preference selection

## Android [0.127.3-dev.1] - Advance through model, reasoning, and permission choices in sequence

## [0.128.1-dev.1] - Preserve local data and repair Claude workspace and permission-service failures after the DevWisp rename

## Android [0.127.2-dev.1] - Restore in-place upgrades and existing settings after renaming; use a white installer icon background

## [0.128.0-dev.1] - Let Replace All cover complete workspace scans beyond the result preview cap

## [0.127.0-dev.1] - Migrate remaining project identifiers, source paths, and Android identity to DevWisp

## [0.126.0-dev.1] - Rename the project and repository to DevWisp

## [0.125.0-dev.1] - Add directory-wide search and replace at the top of the workspace file tree

## [0.124.0-dev.1] - Add find and replace to the workspace file editor

## Android [0.119.0-dev.1] - Add Claude permission approvals and user-message resend; stabilize model/reasoning controls

## [0.123.0-dev.1] - Add a refresh button to resend user messages

## [0.122.0-dev.4] - Show assistant choices once and explain Claude's root-user restriction when bypass startup fails

## [0.122.0-dev.3] - Recover pending Claude approvals after missed events or reconnects and clear resolved requests

## [0.122.0-dev.2] - Route headless Claude Code permission prompts through web approvals

## [0.122.0-dev.1] - Route Claude Code's local permission requests to the page for approval

## [0.121.6-dev.1] - Translate the assistant's multiple-choice questions along with its reply

## [0.121.5-dev.1] - Tolerate prose, fenced blocks, and object-wrapped text in AI translation results and retry malformed ones

## [0.121.4-dev.1] - Auto-retry incomplete AI reply translations by splitting them into smaller batches

## [0.121.3-dev.1] - Fix page text flickering when expanding "View English original"

## [0.121.2-dev.1] - Show syntax highlighting when editing files

## [0.121.1-dev.1] - Text files opened from the file tree enter editable state by default

## [0.121.0-dev.1] - Support sending messages in Claude Code replies

## Android [0.118.11-dev.1] - Change desktop icon and splash screen background to white

## Android [0.118.10-dev.1] - Keep showing loading state while checking for updates

## Android [0.118.9-dev.1] - Support tapping the chat area to close the model popup

## Android [0.118.8-dev.1] - Fix add-connection dialog buttons not following language switch

## [0.120.0-dev.1] - Remove SSH MCP advanced settings and simplify the connection form

## [0.119.0-dev.1] - Simplify SSH MCP connection and support password login

## Android [0.118.7-dev.1] - Optimize compact sidebar layout and fix model popup close action

## Android [0.118.6-dev.1] - Optimize continuous selection and liquid-glass look of the unified settings popup

## Android [0.118.5-dev.1] - Slim down the sidebar new-chat entry and place it beside the search box

## Android [0.118.4-dev.1] - Merge model, thinking, and permission entries in the chat input box

## Android [0.118.3-dev.1] - Update robot icon and chat input box appearance

## [0.118.2-dev.1] - Clearly show enabled state of the SSH MCP config save button

## [0.118.1-dev.1] - Optimize liquid-glass appearance of the web chat input box

## [0.118.0-dev.1] - Settings page supports managing SSH MCP servers and command permissions

## [0.117.0-dev.1] - Remove Windows EXE client and multi-device web connection

## Desktop [0.115.1-dev.3] - Fix auto-returning to device after going back to device management page

## Desktop [0.115.1-dev.2] - Upgrade install no longer requires manually choosing to uninstall

## [0.116.0-dev.1] - Windows desktop supports checking, downloading, and installing updates from current device

## Desktop [0.115.0-dev.1] - Support verifying install packages and replacing old version via overwrite upgrade

## [0.115.2-dev.1] - Fix unpaired page unable to manage other devices

## Desktop [0.114.1-dev.3] - Restore pairing and device management entry for old-target web pages

## Desktop [0.114.1-dev.2] - Fix extra console window appearing at Windows startup

## [0.115.1-dev.1] - Fix old-version device web page causing auto-pairing to keep waiting

## Desktop [0.114.1-dev.1] - Fix desktop bridge permission for custom-port devices

## Desktop [0.114.0-dev.2] - Complete Tauri migration of Windows desktop client

## [0.115.0-dev.2] - Support Tauri desktop connection bridging and device management

## Desktop [0.114.0-dev.1] - Begin migrating Windows desktop client to Tauri

## [0.115.0-dev.1] - Add Tauri desktop device connection bridge

## Desktop [0.113.0-dev.4] - Keep desktop pairing interface compatible and improve device sidebar

## Desktop [0.113.0-dev.3] - Integrate device switch sidebar and fix first-connect entry into chat flow

## Desktop [0.113.0-dev.2] - Repackage Windows desktop client

## [0.114.4-dev.1] - Integrate desktop device management into the chat sidebar

## [0.114.3-dev.3] - Further narrow model and thinking-level menus

## [0.114.3-dev.2] - Optimize width of model and thinking-level dropdown menus

## [0.114.3-dev.1] - Fix reloading of already displayed AI reply text after switching conversations

## [0.114.2-dev.1] - Stay on settings page when adding a device and reflect real pairing result

## [0.114.1-dev.1] - Keep pairing state in sync between sidebar and settings page

## [0.114.0-dev.1] - Allow using match code to pair when adding a device

## [0.113.0-dev.1] - Web end supports multi-device config, switching, and independent windows

## [0.112.0-dev.1] - Add Windows desktop client supporting multi-device connection

## [0.111.3-dev.3] - Update web logo and unify thinking-level names

## [0.111.3-dev.2] - Fix display of bold and inline code markers in AI replies

## Android [0.108.14-dev.1] - Fix not returning to original chat after switching connection

## Android [0.108.13-dev.1] - Fix large blank gaps in real-time replies

## [0.111.2-dev.1] - Optimize language selector styling

## [0.111.1-dev.1] - Clean up focus outline of web controls

## [0.111.0-dev.1] - Web UI supports switching between Simplified Chinese and English

## [0.110.0-dev.1] - Support viewing cumulative usage of each Codex Proxy Client Key

## [0.109.2-dev.1] - Fix error reading command arguments at service startup

## [0.109.1-dev.6] - Fix connection of legacy New API usage statistics

## Android [0.108.12-dev.1] - Fix brief flash of previously edited file when new message starts

## Android [0.108.11-dev.2] - Improve real-time word-by-word display of AI replies

## [0.104.7-dev.1] - Fix no feedback when concurrently opening current conversation

## [0.104.6-dev.1] - Fix sidebar covering new window after concurrent open on mobile

## [0.109.1-dev.5] - Improve smoothness of segmented text display in AI replies

## [0.109.1-dev.4] - Support pressing Enter to send quickly selected alternate answers

## [0.109.1-dev.3] - Improve smoothness of streaming AI reply display

## [0.109.1-dev.2] - Fix selected-item color of custom theme dropdown

## [0.109.1-dev.1] - Fix interrupted Claude replies being mistaken for normal completion

## [0.109.0-dev.1] - Queue messages are enqueued first and translated in the background

## Android [0.108.0-dev.2] - Support drag-resizing chat input box height

## [0.108.0-dev.1] - Custom theme supports independently setting module color and transparency

## [0.107.2-dev.7] - Support quick queue-jump sending and improve draft recovery on send failure

## [0.107.2-dev.5] - Fix conversation unable to continue when Claude background task holds output

## [0.107.2-dev.4] - Clear system-visible codex name residue, unify to devwisp (keep engine/Android/storage compat identifiers)

## [0.107.2-dev.3] - Fix conversation permanently stuck after Claude reply: auto-wrap-up when process exits without closing stdout

## [0.107.2-dev.2] - Fix unexpected conversation disconnection: auto-rebuild on backend crash, relax frontend heartbeat timeout

## [0.107.1-dev.1] - Preserve original provider name when saving Codex API config so old conversations continue

## Android [0.106.1-dev.1] - Fix chat not returning to latest message bottom after switching computer connection

## Android [0.106.0-dev.1] - Show model and thinking level in replies; improve translation config, queue display, and install icon

## [0.107.0-dev.1] - Token usage query adds New API data source

## [0.106.0-dev.1] - Token usage query adds Codex Proxy data source

## [0.105.0-dev.1] - Android chat reuses desktop translation config, supports Chinese-English bidirectional dialog

## [0.104.6-dev.1] - Fix web chat translation settings out of sync across pages

## [0.104.5-dev.1] - Improve paragraph, list, and inline-code layout of Claude replies

## [0.104.4-dev.1] - Concurrent window border follows breathing rhythm of corresponding input box replies

## [0.104.3-dev.1] - Fix chat input box not auto-focusing after switching concurrent windows

## [0.104.2-dev.1] - Fix terminal takeover misjudging user input and blocking AI operation

## [0.104.1-dev.1] - Shorten queued-send wait for long conversations and collapse old messages by default

## [0.104.0-dev.2] - Android supports checking, downloading, and installing local updates from current computer

## [0.103.13-dev.7] - Save Android undelivered messages to retry after restart

## [0.103.13-dev.6] - Defer heavy message refresh while swiping chat on Android

## [0.103.13-dev.5] - Shorten first render time of long Android conversations

## [0.103.13-dev.4] - Fix connection resource usage when Android requests fail

## [0.103.13-dev.3] - Reuse Android network connections to improve chat refresh and send response

## [0.103.13-dev.2] - Reduce per-frame cost of Android input box glow animation

## [0.103.13-dev.1] - Fix Android send draft residue and ease long-chat refresh lag

## [0.103.12-dev.5] - Fix sidebar breathing sync of current topic and provide demo page

## [0.103.12-dev.4] - Left chat items follow breathing rhythm of input box replies

## [0.103.12-dev.3] - Sync breathing rhythm of chat items across multiple replies

## [0.103.12-dev.1] - Chat items in left replies show full-line breathing hint

## [0.103.11-dev.1] - Queued messages stay collapsed by default

## [0.103.10-dev.1] - Fix queued images reappearing in input box after switching chats

## [0.103.9-dev.1] - Left chat titles show breathing hint during replies

## [0.103.8-dev.1] - Fix input box outline height jumping between empty and queued concurrent windows

## [0.103.7-dev.1] - Unify default web Codex and Claude input box heights

## [0.103.6-dev.1] - Fix top whitespace of input box when concurrent window queue is empty

## [0.103.5-dev.1] - Optimize recovery speed of refreshing long conversations on web

## [0.103.4-dev.1] - Fix Android chat table horizontal swipe

## [0.103.3-dev.1] - Fix new chat not following selected Codex or Claude mode in left sidebar

## [0.103.2-dev.1] - Fix text model unable to continue due to history images, and clearly note images unsupported this round

## [0.103.1-dev.1] - Move exit entry to settings page; file-tree sidebar supports collapse and remembers state

## [0.103.0-dev.1] - Codex and Claude API config supports choosing three protocols with auto-conversion

## [0.102.1-dev.1] - Fix API config dropdown transparent background and missing theme styling

## [0.102.0-dev.1] - Codex and Claude API support multi-config switching, model mapping, and connectivity tests

## [0.101.0-dev.1] - Settings page supports configuring local Codex and Claude Code API

## [0.100.0-dev.4] - Settings page covers entire workspace

## [0.100.0-dev.3] - Settings entry supports link-style opening

## [0.100.0-dev.2] - Settings page route changed to direct path

## [0.100.0-dev.1] - Settings and Token usage pages support URL query routing

## [0.99.1-dev.1] - Fix missing model and thinking subtitle in history replies

## [0.99.0-dev.1] - Show this round's model and thinking level at bottom of AI replies

## [0.98.1-dev.1] - Fix pasted table editing showing as plain text

## [0.98.0-dev.1] - Pasted tables support swipeable preview in input area and messages

## [0.97.6-dev.1] - Support direct user input while AI takes over terminal

## [0.97.5-dev.3] - Optimize settings page width and theme background

## [0.97.5-dev.2] - Optimize settings page layout

## [0.97.5-dev.1] - Settings page changed to sidebar navigation with constrained-width content layout

## [0.97.4-dev.1] - Fix Android remote terminal operation log unable to scroll

## [0.97.3-dev.6] - Fix translation dropdown selected-item text color

## [0.97.3-dev.5] - Upgrade translation settings dropdown UI

## [0.97.3-dev.4] - Fix theme colors and option contrast of translation settings dropdown

## [0.97.3-dev.3] - Reclassify English expression into translation modes

## [0.97.3-dev.2] - Adjust grouping of engine and interface config in translation settings

## [0.97.3-dev.1] - Clearer option grouping and more spacing inside settings page

## [0.97.2-dev.1] - Fix Chat and Responses translation interface gateway connection failure

## [0.97.1-dev.1] - Keep saved parameters when translation config changes protocol

## [0.97.0-dev.1] - Chat translation supports OpenAI Responses API

## [0.96.0-dev.1] - Chat translation supports saving multiple configs and switching between them

## [0.95.0-dev.1] - Translation engine supports Anthropic Messages interface and connectivity check

## [0.94.1-dev.1] - Fix English reply appearing before translation

## [0.94.0-dev.1] - Chat translation supports toggling original and translated text

## [0.93.0-dev.1] - Web chat supports multi-engine translation, English send preview, and Chinese reply translation

## [0.92.0-dev.1] - Android terminal supports handing over to AI and viewing remote operation results

## [0.91.2-dev.1] - Fix AI operations not shown or executed in terminal history browsing mode

## [0.91.1-dev.1] - Fix terminal auto-appearing in new chat after switching chats

## [0.91.0-dev.1] - Logged-in SSH terminal supports handed over to AI with operation results viewable in chat

## [0.90.10-dev.1] - Fix message body becoming filename after pasting image messages

## [0.90.9-dev.2] - Auto-focus input box after switching chats via shortcut

## [0.90.9-dev.1] - Fix inability to switch chats via shortcut while input box focused

## [0.90.8-dev.1] - Fix AI internal subtasks mistakenly shown as separate chats

## [0.90.4-dev.4] - Web sidebar menu delete supports Del shortcut

## [0.90.4-dev.1] - Web sidebar context menu supports number shortcuts

## [0.90.3-dev.1] - Fix web settings collapse state not persisted

## [0.90.2-dev.1] - Web settings modules support collapse/expand

## [0.90.0-dev.1] - Web settings page adds About module

## [0.89.0-dev.1] - Android file tree supports uploading files and updates app identity

## [0.88.1-dev.1] - Fix body hidden when AI reply contains links

## [0.88.0-dev.3] - Fix web chat title letter-spacing not following settings

## [0.88.0-dev.2] - Fix coverage of web letter-spacing setting

## [0.88.0-dev.1] - Web display settings support custom letter-spacing

## [0.87.4-dev.1] - Fix duplicate display of multi-line user messages and duplicate submission of old drafts

## [0.87.3-dev.1] - Fix previous AI reply duplicated after selecting answer card

## [0.87.2-dev.1] - Fix web code block copy button invisible

## [0.87.1-dev.1] - Fix same conversation showing duplicate replies across multiple web pages

## [0.87.0-dev.1] - Web AI replies with links show only the URL

## [0.86.6-dev.1] - Fix web reply auto-follow stopping unexpectedly

## [0.86.5-dev.1] - Fix web streaming reply text jumping vertically

## [0.86.4-dev.1] - Fix web chat replies and operation logs misaligned

## [0.86.3-dev.1] - Fix new web replies lingering at old scroll position

## [0.86.2-dev.1] - Fix CPA Manager connection test and usage query timeouts

## [v0.86.3] - Add Windows startup and restart scripts

## [v0.86.2] - Fix web stop failing when Codex has no running tasks

## [v0.78.5] - Fix Windows web Claude Code stop reply getting stuck

## [0.86.1-dev.1] - Clean up SSH removal residue authorization and hide empty authorization cards

## [0.86.0-dev.1] - Remove built-in remote SSH feature, restore direct local operation by AI

## [0.85.0-dev.1] - Web file tree supports downloading original files

## [0.84.0-dev.1] - Web queued messages support adjusting send order

## [0.83.4-dev.1] - Fix web terminal content lost after closing overlay and reopening

## [0.83.3-dev.1] - Fix web quick-select answer not sent immediately

## [0.83.2-dev.1] - Fix web terminal closing and content loss after switching pages

## [0.83.1-dev.1] - Isolate AI process from saved SSH credentials

## [0.83.0-dev.1] - SSH settings support confirming and trusting server fingerprint on first connect

## [0.82.0-dev.1] - MCP tools support saving always-allow authorization per tool or server, revocable in settings

## [0.81.3-dev.1] - Fix web MCP tool authorization request not shown

## [0.81.0-dev.2] - Remote SSH supports entering password and importing private key

## [0.81.0-dev.1] - Add remote SSH server config and chat operation logs

## [0.80.0-dev.2] - File tree upload shows transfer progress

## [0.80.0-dev.1] - Web file tree supports uploading local files

## [0.79.1-dev.1] - Optimize input and scroll smoothness when multiple web windows reply simultaneously

## [0.79.0-dev.2] - Fix mobile SVG attachment sending

## [0.79.0-dev.1] - Support previewing images and SVG in file tree

## [0.78.4-dev.2] - Sync scheduled-session markers across web

## [0.78.4-dev.1] - Fix page white flash when toggling mobile sidebar

## [0.78.3-dev.1] - Mark conversations with scheduled sends in sidebar

## [0.78.2-dev.1] - Optimize mobile conversation settings and input box action buttons

## [0.78.1-dev.1] - Fix file tree content auto-wrapping when added to input box

## [0.78.0-dev.1] - Android supports scheduled message sending

## [0.77.1-dev.1] - Adjust scheduled-send panel size

## [0.77.0-dev.1] - Add scheduled sending and fix mobile input box menu display

## [0.76.17-dev.1] - Fix mobile conversation settings entry display and switch to three-column tiling

## [0.76.16-dev.1] - Mobile folds model, thinking, and permission menus into one entry

## [0.76.15-dev.1] - Fix web history choices showing only plain text

## [0.76.14-dev.1] - Fix web assistant questions not showing answerable quick-choice cards

## [0.76.13-dev.1] - Fix Markdown-wrapped URLs in AI replies not clickable

## [0.76.12-dev.1] - Fix Android built-in browser web input box unable to invoke input method

## [0.76.11-dev.1] - Fix Android image format misdetection causing chat images not to display

## [0.76.8-dev.1] - Fix concurrent windows, chats, and selection lost after web refresh

## [0.76.7-dev.1] - Fix Android async questions showing only plain text and answers not sendable in current reply

## [0.76.4-dev.1] - Fix web assistant choice misrecognition and inability to click while replying

## [0.76.2-dev.1] - Fix web Codex unable to send queue-jump message while running

## [0.76.1-dev.1] - Fix Android input box covered and end unviewable when editing long queued message

## [0.76.0-dev.2] - Android assistant choices support ready-made answers and custom replies to continue dialog

## [0.76.0-dev.1] - Android chat supports tapping options in assistant replies to fill input box

## [0.75.0-dev.2] - Android chat supports quoting and exporting

## [0.74.0-dev.1] - Single message supports up to 8 images

## [0.73.1-dev.1] - Fix Claude web reply delay and streaming body not showing timely after refresh

## [0.73.0-dev.1] - Remove cross-device group chat feature

## [0.72.1-dev.1] - Fix Q&A order reversed when binding chat syncs to group chat

## [0.72.0-dev.1] - Device group chat shows cross-device Codex running state, operation logs, and file changes

## [0.71.4-dev.1] - Fix bound normal chat later messages not syncing to device group

## [0.71.3-dev.1] - Device group chat messages and streaming replies sync instantly

## [0.71.2-dev.1] - Device group chat send target changed to tiled buttons below input box

## [0.71.1-dev.1] - Support tapping text options in assistant messages to fill in answer

## [0.71.0-dev.1] - Device group chat supports selecting model, thinking, and local authorization; restores local file tree and text attachments

## [0.70.4-dev.1] - Fix Esc pausing conversation while editing queued message

## [0.70.3-dev.1] - Slim device group chat prompt messages and collapse longer device replies

## [0.70.2-dev.1] - Fix web chat reply text wrapping abnormally

## [0.70.1-dev.1] - Fix group chat body stuck at first character and messages not syncing timely during tool execution

## [0.70.0-dev.1] - Support cross-device auto relay of Codex in group chat

## [0.69.11-dev.1] - Fix images not entering clipboard when copying messages on web

## [0.69.10-dev.1] - Fix web welcome title line-break jumping

## [0.69.9-dev.1] - Fix images omitted when copying chat messages

## [0.69.3-dev.1] - Fix join-room entry disappearing when group chat exists

## [0.69.2-dev.1] - Device group chat supports intranet-penetration address hint

## [0.69.1-dev.1] - Show LAN join info of device group chat

## [0.69.0-dev.1] - Device group chat can select existing local Codex chats

## [0.68.1-dev.3] - Change device group chat to sidebar mode

## [0.68.1-dev.2] - Device group chat reuses existing chat workspace

## [0.68.1-dev.1] - Integrate device group chat into main chat page

## [0.68.0-dev.1] - Add cross-device Codex group chat

## [0.67.0-dev.1] - Add Chinese retro theme

## [0.66.1-dev.6] - Sync Windows, Claude, and Codex stability fixes

## [0.66.1-dev.2] - Add script terminal run entry to Android file tree

## [0.66.1-dev.1] - Correct timing of Android chat running-state display

## [0.66.0-dev.1] - Support running scripts in terminal from file tree

## [0.65.1-dev.1] - Unify DevWisp product name

## [0.65.0-dev.1] - Show Codex and Claude Code status in web sidebar

## [0.64.0-dev.1] - Rename project directory and GitHub/Gitea repos to devwisp

## [0.62.0-dev.19] - Restore Android terminal screen content before closing

## [0.62.0-dev.15] - Show Android terminal input cursor

## [0.62.0-dev.14] - Optimize Android terminal input response and shortcut layout

## [0.63.1-dev.1] - Adjust amount column order of CPA per-model table

## [0.62.0-dev.11] - Slim idle prompt of Android terminal

## [0.63.0-dev.1] - Show per-model cost in CPA usage statistics

## [0.62.0-dev.10] - Fix Android terminal size sync and hide status row

## [0.62.0-dev.9] - Fix prompt disappearing when typing in Android terminal

## [0.62.0-dev.8] - Stabilize visible area while typing in Android terminal

## [0.62.0-dev.7] - Avoid input-method candidate overlay triggering terminal reflow

## [0.62.0-dev.6] - Fix Android terminal unable to invoke input method

## [0.62.0-dev.5] - Fix Android terminal input focus and keyboard redraw

## [0.62.0-dev.4] - Fix Android terminal keyboard layout, input focus, and screen redraw

## [0.62.0-dev.3] - Fix Android terminal jumping with keyboard and preserve manual scroll position

## [0.62.0-dev.2] - Support direct keyboard interaction with Android terminal

## [0.62.0-dev.1] - Remove AI group chat feature

## [0.61.0-dev.1] - Add CPA Token usage yesterday filter

## [0.60.0-dev.3] - Adjust mobile chat history loading state display

## [0.60.0-dev.2] - Add terminal operations to Android file tree and show input box icons per mode

## [0.60.0-dev.1] - Support adding folders to terminal on mobile

## [0.59.4-dev.1] - Lock outer page scroll on mobile web

## [0.59.3-dev.1] - Shorten sidebar Claude conversation open wait

## [0.59.2-dev.1] - Fix AI group chat Claude queued reply not syncing to display

## [0.59.1-dev.1] - Fix sidebar not updating timely after new chat from input box

## [0.59.0-dev.1] - Restore CPA browser direct-connect config

## [0.58.1-dev.1] - Distinguish authentication vs remote-access errors of CPA management interface

## [0.58.0-dev.1] - Add independent CPA config saving and connectivity test

## [0.57.0-dev.1] - Add sidebar AI group chat context management menu

## [0.56.4-dev.9] - Move mobile new-chat entry to input box

## [0.56.4-dev.8] - Adjust desktop web new-chat entry

## [0.56.4-dev.7] - Fix CPA query config showing empty after refresh

## [0.56.4-dev.6] - Fix Android real-time timer still showing cumulative minutes after one hour

## [0.56.4-dev.5] - Fix Android chat image preview blur

## [0.56.4-dev.4] - Fix Android large code file preview lag

## [0.56.4-dev.3] - Fix new-file diff preview and line count

## [0.56.4-dev.2] - Fix file preview and terminal overlay not responding to Escape first

## [0.56.4-dev.1] - Fix timer continuing after Codex old-session pause fails

## [0.56.3-dev.2] - Complete English translation of Android operation-log pagination hints

## [0.56.3-dev.1] - Fix Android long-session operation log expand and timer lag

## [0.56.2-dev.1] - Show reply time next to completed AI replies on Android

## [0.56.1-dev.1] - Fix input box covered by keyboard when editing queued message

## [0.56.0-dev.1] - Share CPA Manager usage statistics connection config

## [0.55.1-dev.5] - Support filtering Codex and Claude chats in Android sidebar

## [0.55.1-dev.4] - Fix reply sync race of AI group chat queued messages

## [0.55.1-dev.3] - Fix member-mention routing after AI group chat rename and show queue state

## [0.55.1-dev.2] - Fix silent failure of AI group chat members and clarify member identity titles

## [0.55.1-dev.1] - Fix text contrast in AI group chat member settings panel

## [0.55.0-dev.2] - Remove Android offline voice input

## [0.55.0-dev.1] - Support mentioning members in AI group chat and directly setting model and thinking level

## [0.54.0-dev.1] - Support adjusting Codex and Claude settings separately in AI group chat

## [0.53.3-dev.1] - Fix AI group chat Claude refusal caused by reasoning-strength parameter

## [0.53.2-dev.1] - Adjust group chat input area height and status hints

## [0.53.1-dev.1] - Group chat UI consistent with normal chat

## [0.53.0-dev.1] - Group chat integrated into main chat area with sidebar switching

## [0.52.1-dev.2] - Fix web-Android chat sync lag and old reply state regression

## [0.52.0-dev.1] - Expand AI group chat and link existing chats

## [0.51.0-dev.1] - Add Codex and Claude Code AI group chat

## [0.50.1-dev.1] - Fix occasional delayed display of Android cross-device user messages

## [0.50.0-dev.1] - Add document preview in Android chat and tighten input box bottom spacing

## [0.49.1-dev.8] - Fix Android chat Markdown attachment expanding to full text

## [0.49.1-dev.7] - Fix App Server disconnection caused by large Codex conversations

## [0.49.1-dev.6] - Fix assistant name in Claude conversation references

## [0.49.1-dev.5] - Improve noise recognition accuracy of Android offline voice input

## [0.49.1-dev.3] - Reduce Android offline voice input start and stop latency

## [0.49.0-dev.1] - Add Android offline voice input

## [0.48.1-dev.4] - Increase auxiliary text size on old web theme statistics page

## [0.48.1-dev.3] - Fix insufficient text contrast on old web theme statistics page

## [0.48.1-dev.2] - Fix jumping to settings page after refreshing statistics page

## [0.48.1-dev.1] - Optimize statistics card font size and responsive layout

## [0.48.0-dev.1] - Add sidebar Codex/Claude chat filter

## [0.47.1-dev.1] - Statistics page content fills available width

## [0.47.0-dev.1] - Add caller key filter and amount statistics

## [0.46.0-dev.3] - Fix cached Token statistics display

## [0.46.0-dev.2] - Clarify CPA Manager Server connection setup and admin key purpose

## [0.46.0-dev.1] - Add CPA-Manager-Plus Token usage statistics

## [0.45.6-dev.5] - Fix Chinese text after user message links also having underline

## [0.45.6-dev.4] - Lower pixel theme input box bottom border

## [0.45.6-dev.3] - Fine-tune pixel theme input box bottom position

## [0.45.6-dev.2] - Keep pixel theme input box button hover border

## [0.45.6-dev.1] - Fix pixel theme input box button border flashing on hover

## [0.45.5-dev.1] - Fix pixel theme user message border and operation log divider

## [0.45.4-dev.1] - Wire normally renderable web pixel font into pixel theme

## [0.45.3-dev.1] - Restore pixel theme text display

## [0.45.2-dev.1] - Fix pixel theme text display

## [0.45.1-dev.1] - Optimize pixel theme message border and font

## [0.45.0-dev.1] - Add web pixel-style theme

## [0.44.1-dev.1] - Fix web unable to preview workspace-external images viewed by Codex

## [0.44.0-dev.19] - Fix new chat reading empty history too early

## [0.44.0-dev.18] - Fix new chat not directly showing welcome page

## [0.44.0-dev.17] - Unify chat nav bar and sidebar title font size

## [0.44.0-dev.16] - Support chat nav bar title showing up to two lines

## [0.44.0-dev.15] - Improve long-title display of chat nav bar

## [0.44.0-dev.14] - Remove clipped item-path subtitle in chat nav bar

## [0.44.0-dev.13] - Fix pixel theme sidebar and queued message readability

## [0.44.0-dev.12] - Fix pixel theme sidebar bottom button text invisible

## [0.44.0-dev.11] - Enlarge pixel theme sidebar bottom button area

## [0.44.0-dev.10] - Fix pixel theme chat icon boundaries and enlarge top icon

## [0.44.0-dev.9] - Add pixelated display for pixel theme Chinese and UI text

## [0.44.0-dev.7] - Restore pixel theme text display

## [0.44.0-dev.6] - Improve pixel theme font rendering compatibility

## [0.44.0-dev.6] - Fix pixel theme text not displaying

## [0.44.0-dev.5] - Optimize pixel theme font fallback and border state rendering

## [0.44.0-dev.4] - Refine pixel theme sidebar visual restoration

## [0.44.0-dev.3] - Add Simplified Chinese and Latin pixel fonts to pixel theme

## [0.44.0-dev.2] - Add stretchable border assets to pixel theme

## [0.44.0-dev.1] - Add Android pixel-style theme and matching pixel icons

## [0.43.0-dev.5] - Adjust old theme file tree context menu style

## [0.43.0-dev.4] - Fix old theme file tree context menu vertical squeeze

## [0.43.0-dev.3] - Fix old theme file tree context menu layout

## [0.43.0-dev.2] - Fix web brand and logo static resource loading

## [0.43.0-dev.1] - Remove web Bailian voice input

## [0.42.3-dev.2] - Show task-completion brand color by chat mode

## [0.42.3-dev.1] - Fix web voice recording script unable to load

## [0.42.2-dev.1] - Adjust pairing-code error lock to three attempts

## [0.42.1-dev.1] - Fix Bailian voice connection test falsely reporting failure

## [0.42.0-dev.1] - Support clicking links in web chat messages

## [0.41.0-dev.1] - Add 90-day auto-cleanup of chat images

## [0.40.4-dev.1] - Fix chat images unviewable after service restart

## [0.40.3-dev.1] - Fix Bailian speech-recognition model integration

## [0.40.1-dev.1] - Fix web terminal selection and open issues

## [0.40.0-dev.1] - Add Bailian voice connection test

## [0.39.1-dev.2] - Fix mobile web terminal long-press selection highlight disappearing on release

## [0.39.1-dev.1] - Fix web terminal long-press selection disappearing after release

## [0.39.0-dev.1] - Add APP chat message and code block copy

## [0.38.2-dev.1] - Show content and queue state immediately after sending on web

## [0.38.1-dev.1] - Fix user message bubble width anomaly

## [0.38.0-dev.1] - Support mixed concurrent chat with Codex and Claude Code

## [0.37.0-dev.5] - Adjust Claude input box default height and Codex icon color

## [0.37.0-dev.4] - Adjust web refresh entry and old classic file menu layout

## [0.37.0-dev.3] - Support configuring Alibaba Cloud Bailian voice in project settings

## [0.37.0-dev.2] - Support custom sidebar chat-switch shortcut

## [0.37.0-dev.1] - Add Alibaba Cloud Bailian voice input

## [0.36.0-dev.1] - Add sidebar chat shortcut switching

## [0.35.0-dev.1] - Sync APP real reply activity state

## [0.34.0-dev.1] - Support adding folders to terminal from file tree

## [0.33.0-dev.1] - Support adjusting framing area of custom background image

## [0.32.0-dev.2] - Add web download progress and speed viewing

## [0.32.0-dev.1] - Add Android web address input and download

## [0.31.0-dev.4] - Fix Android floating web window position reset

## [0.31.0-dev.3] - Add Android floating web window top height adjustment

## [0.31.0-dev.2] - Optimize Android floating web window resizing

## [0.31.0-dev.1] - Add Android chat web floating preview

## [0.30.1-dev.29] - Fix Android chat link navigation

## [0.30.1-dev.28] - Adjust old web theme mobile top and welcome text

## [0.30.1-dev.27] - Center old web theme new-chat welcome text

## [0.30.1-dev.26] - Unify old web theme file preview font and text color

## [0.30.1-dev.25] - Darken old web theme file preview text color

## [0.30.1-dev.24] - Unify old web theme file preview font and strengthen add/remove markers

## [0.30.1-dev.23] - Strengthen old web theme user message border visibility

## [0.30.1-dev.22] - Adjust old web theme user message border

## [0.30.1-dev.21] - Highlight old web theme user messages with sidebar contrast color

## [0.30.1-dev.20] - Adjust old web theme completion notice position and border

## [0.30.1-dev.19] - Heighten old web theme left sidebar title box

## [0.30.1-dev.18] - Adjust old web theme chat and file pane styles

## [0.30.1-dev.17] - Strengthen early personal-homepage style of old web theme

## [0.30.1-dev.16] - Restore dimensional icons and buttons of Android 1.0 theme

## [0.30.1-dev.15] - Correct yellowish palette of Android 1.0 theme

## [0.30.1-dev.14] - Fix gap whitespace on right side of Android landscape

## [0.30.1-dev.13] - Adjust Android 1.0 theme icons and remove fluorescent green

## [0.30.1-dev.12] - Unify Chinese, English, and number fonts in Android 1.0 theme

## [0.30.1-dev.11] - Adjust metal buttons and colored icons per Android 1.0 reference

## [0.30.1-dev.10] - Adjust metal controls, fonts, and palette per Android 1.0 reference

## [0.30.1-dev.7] - Unify action-entry icons in Android 5 theme

## [0.30.1-dev.6] - Complete chat, file, and running-state icons in Android 5 theme

## [0.30.1-dev.5] - Fully apply Android 5 Material controls and module icons

## [0.30.1-dev.4] - Restore old web theme dual-sidebar layout

## [0.30.1-dev.3] - Reshape old web theme as early WWW plain document style

## [0.30.1-dev.2] - Correct Android 5 theme status bar and nav bar palette

## [0.30.1-dev.1] - Adjust system theme per Android 5 Lollipop style

## [0.30.0-dev.3] - Change old web theme to early personal-homepage layout

## [0.30.0-dev.2] - Adjust old web theme retro layout

## [0.30.0-dev.1] - Add Android 8 style theme

## [0.29.0-dev.3] - Strengthen retro visual style of old web theme

## [0.29.0-dev.2] - Adjust Android input box action layout, English thinking levels, and running-state display

## [0.29.0-dev.1] - Add old web theme

## [0.28.4-dev.3] - Codex replies support continuing without messages; improve pause queue control

## [0.28.4-dev.2] - Fix reply pause resume and queued message send order

## [0.28.4-dev.1] - Optimize continue-after-interrupt operation on web

## [0.28.2-dev.2] - Unify Android sidebar and settings text palette; optimize expanded edited-file card scrolling

## [0.28.2-dev.1] - Optimize scrolling of expanded web file-change cards

## [0.28.1-dev.11] - Adjust Android input box theme outline and running breathing glow

## [0.28.1-dev.10] - Move Android file-change activity into operation logs

## [0.28.1-dev.8] - Optimize Android file-change card layout and action entries

## [0.28.1-dev.6] - Fix Android input box breathing glow shape

## [0.28.1-dev.5] - Fix Android file summary duplicate expansion and light input box border

## [0.28.1-dev.4] - Optimize Android reply activity, file summary, and queued message layout

## [0.28.1-dev.1] - Fix Android chat area layout and original chat restore after mode switch

## [0.24.0-dev.1] - Web chat, drafts, and queued messages support viewing images

## [0.23.0-dev.1] - Web sidebar adds chat grouping and batch management; improve mobile sidebar open experience

## [0.28.0-dev.3] - Improve Android reply file changes, run logs, and edited cards; simplify web queued edit operations

## [0.27.1-dev.1] - Optimize Android chat letter spacing and input box glass animation

## [0.27.0-dev.3] - Improve Android message layout and icon layout

## [0.26.5-dev.1] - Fix Android queued message sending and edit recovery

## [0.26.4-dev.1] - Optimize Android chat menu, settings page, and sidebar bottom buttons

## [0.26.3-dev.1] - Fix Android left chat long-press menu disappearing on release

## [0.26.2-dev.1] - Fix Android left chat long-press action menu unable to open

## [0.26.1-dev.1] - Fix Android queued send-immediately icon and improve sidebar batch action state isolation

## [0.26.0-dev.1] - Add Android chat time grouping and batch operations; optimize message display and queue icons

## [0.25.3-dev.1] - Merge Android input box send and pause buttons and update action icons

## [0.25.2-dev.1] - Fix Android image attachments leaking across chats; simplify sidebar and back actions

## [0.25.1-dev.1] - Adjust Android sidebar action icons and improve settings page About info

## [0.25.0-dev.1] - Add Android input box image preview; improve attachment send, settings collapse, page back, and sidebar actions

## [0.24.0-dev.1] - Add Android Chinese/English UI and update check; improve queue ops, sidebar, and reply control

## [0.23.0-dev.6] - Improve Android terminal buttons, sidebar gestures, and background incremental refresh

## [0.23.0-dev.5] - Optimize Android queued message edit, image preview, and keyboard animation

## [0.23.0-dev.4] - Fix draft residue after Android image+text send and settings page position jump

## [0.23.0-dev.3] - Fix Android new connection failing with only LAN IP

## [0.23.0-dev.2] - Improve Android background keep-alive and completion notifications

## [0.23.0-dev.1] - Support Android multi-computer connection switching and improve background notifications

## [0.22.0-dev.11] - Fix Android system notification switch state

## [0.22.0-dev.10] - Compact Android queued message card height

## [0.22.0-dev.9] - Compact Android queued message card height

## [0.22.0-dev.8] - Fix Android queued message edit and attachment saving

## [0.22.0-dev.7] - Fix app icon display in Android system notifications

## [0.22.0-dev.6] - Fix Android image preview and input method auto-popping on return to app

## [0.22.0-dev.5] - Improve Android file tree parent-directory navigation

## [0.22.0-dev.4] - Support browsing parent directories in Android file tree

## [0.22.0-dev.3] - Sent tables display as bordered grid

## [0.22.0-dev.2] - Fix content recognition when pasting tables

## [0.22.0-dev.1] - Support pasting table content

## [0.21.7-dev.22] - Fix Android file tree back operation

## [0.21.7-dev.21] - Fix page jumping during Android keyboard animation

## [0.21.7-dev.20] - Fix Android keyboard lag and input de-focus from streaming replies

## [0.21.7-dev.19] - Fix chat content not following scroll when Android keyboard appears

## [0.21.7-dev.18] - Unify global display of custom background image

## [0.21.7-dev.17] - Extend custom background image to entire APP

## [0.21.7-dev.16] - Isolate chat background and overlays in custom theme

## [0.21.7-dev.15] - Fix custom theme sidebar showing chat content through

## [0.21.7-dev.14] - Fix chat theme palette and custom theme experience

## [0.21.7-dev.13] - Balance Codex and Claude user message fill colors

## [0.21.7-dev.12] - Codex user messages use sidebar brand color

## [0.21.7-dev.11] - Unify engine name on new-chat page

## [0.21.7-dev.10] - Unify Claude mode sidebar and thinking state colors

## [0.21.7-dev.9] - Optimize new-chat title and Claude message palette

## [0.21.7-dev.6] - Fix assistant name display in Claude mode

## [0.21.7-dev.5] - Improve web terminal paste experience and font consistency

## [0.21.7-dev.4] - Keep terminal selection for right-click insertion into input box

## [0.21.7-dev.3] - Restore Android sidebar project logo

## [0.21.7-dev.2] - Fix Android sidebar top brand icon

## [0.21.7-dev.1] - Fix mobile web terminal selection disappearing after long-press release

## [0.21.6-dev.5] - Fix Android top bar mode icon palette

## [0.21.6-dev.4] - Fix Android top bar mode-switch icon direction

## [0.21.6-dev.3] - Fix Android sidebar swipe hit rate and theme transparency preview lag

## [0.21.6-dev.2] - Bolden Android sidebar icons and label file tree path button

## [0.21.6-dev.1] - Restore Android chat area sidebar swipe

## [0.21.5-dev.1] - Fix Android sidebar mode accent color and switch hint

## [0.21.4-dev.1] - Fix Android user message width and image attachment layout

## [0.21.3-dev.1] - Reduce mobile web input area lag during streaming updates

## [0.21.2-dev.1] - Fix Android settings slider and input gestures

## [0.21.1-dev.1] - Fix Android user message bubble vertical stack on narrow screens

## [0.21.0-dev.1] - Complete Android native settings and chat workspace features

## [0.20.0-dev.1] - Improve Android native workspace and conversation info display

## [0.19.0-dev.21] - Speed up ultra-long chat first screen and incremental sync

## [0.19.0-dev.20] - Speed up Android chat first screen; unify file browsing and modification preview

## [0.19.0-dev.19] - Reduce memory fluctuation when refreshing long Android replies

## [0.19.0-dev.18] - Improve Android long-conversation stability and message-area interaction

## [0.19.0-dev.17] - Improve Android long-conversation and sidebar interaction smoothness

## [0.19.0-dev.13] - Unify Android native UI and fix file tree and terminal display

## [0.19.0-dev.9] - Improve native settings and system notification control

## [0.19.0-dev.8] - Avoid refreshing chat and file lists during sidebar gestures

## [0.19.0-dev.7] - Reuse Android sidebar cache and fix settings back

## [0.19.0-dev.6] - Fix Android settings page option layout

## [0.19.0-dev.5] - Fix Android input menu default items and popup layout

## [0.19.0-dev.4] - Improve Android input area menu, sidebar drag, and settings page

## [0.19.0-dev.3] - Fix Android file tree filename and path entry layout

## [0.19.0-dev.2] - Display Android operation logs in message order

## [0.19.0-dev.1] - Improve Android chat layout, sidebar interaction, and file tree operations

## [0.18.1-dev.14] - Make Android terminal back key collapse keyboard first

## [0.18.1-dev.13] - Fix popup height not restored after collapsing Android terminal keyboard

## [0.18.1-dev.12] - Stabilize popup height while Android terminal keyboard is shown

## [0.18.1-dev.11] - Fix input area still covered when Android terminal keyboard appears

## [0.18.1-dev.10] - Fix input and send controls covered after Android terminal keyboard appears

## [0.18.1-dev.9] - Add Android terminal connection-state feedback

## [0.18.1-dev.8] - Fix side panels not triggering on swipe while scrolling Android chat list

## [0.18.1-dev.7] - Adjust Android dual-drawer gesture thresholds and file tree display width

## [0.18.1-dev.6] - Fix Android chat layout, swipe-back, terminal input, and disconnect pairing state

## [0.18.1-dev.5] - Improve Android native sidebar drag, chat history recovery, and nav icons

## [0.18.1-dev.4] - Fix Android native chat page system-bar layout and control touch issues

## [0.18.1-dev.3] - Fix Android client pairing request address

## [0.18.1-dev.2] - Optimize Android native client sync and disconnect recovery

## [0.18.1-dev.1] - Rebuild Android mobile end with Kotlin native UI

## [0.18.0-dev.2] - Fix Android APP input method pushing chat page segment by segment

## [0.18.0-dev.1] - Support searching chat history in sidebar and compress mobile top space

## [0.17.0-dev.2] - Fix full-page flicker when opening chat input box in Android APP

## [0.17.0-dev.1] - Complete web terminal common operations and disconnect-reconnect capability

## [0.16.0-dev.13] - Fix desktop terminal copy-paste shortcuts and context menu

## [0.16.0-dev.12] - Support long-press continuous backspace in mobile terminal

## [0.16.0-dev.11] - Fix mobile terminal arrow keys typing normal letters

## [0.16.0-dev.10] - Improve mobile terminal touch scroll and directional input

## [0.16.0-dev.9] - Mark cross-mode completion notice source and fix reply loading after click

## [0.16.0-dev.8] - Fix mobile input method first-frame jump when opening

## [0.16.0-dev.7] - Support manually prioritizing sending any queued message

## [0.16.0-dev.6] - Sync multi-device approval state and mark source conversation

## [0.16.0-dev.5] - Fix user message missing during cross-device sync

## [0.16.0-dev.4] - Fix full-page white-screen flash when opening mobile input box

## [0.16.0-dev.3] - Improve mobile sidebar swipe smoothness and preserve file tree browse position

## [0.16.0-dev.1] - Support selecting message model and per-session settings during replies; improve page flicker on phone keyboard popup

## [0.15.0-dev.9] - Fix accidentally switching back to Codex mode after deleting Claude Code chat

## [0.15.0-dev.8] - Improve desktop sidebar current-conversation icon selection hint

## [0.15.0-dev.7] - Fix mobile duplicate sync and background download consuming too much traffic

## [0.15.0-dev.6] - Fix custom theme file code still showing monochrome

## [0.15.0-dev.5] - Fix missing syntax colors for various code and config files

## [0.15.0-dev.4] - Fix file type icons in workspace file tree

## [0.15.0-dev.2] - Fix DevWisp backend startup failure

## [0.15.0-dev.1] - Support create, rename, delete, copy, cut, and paste in workspace file tree; support Windows background resident and login autostart

## [0.14.1-dev.3] - Complete file preview syntax coloring and type icons

## [0.14.1-dev.2] - Fix mobile chat code block horizontal overflow

## [0.14.1-dev.1] - Fix Claude Code message request failing immediately

## [0.14.0-dev.1] - Support viewing and continuing local Claude Code history conversations

## [0.13.1-dev.2] - Simplify new-chat in current mode and update brand icon

## [0.13.1-dev.1] - Fix first message unable to send in new Codex conversation

## [0.13.0-dev.3] - Fix mobile file tree bounce flash, desktop code block overflow, and Windows reply send bypassing queue

## [0.13.0-dev.2] - Support finger-dragging mobile right file tree

## [0.13.0-dev.1] - Support dragging mobile sidebar and configuring Claude Code model, thinking level, and permissions

## [0.12.0-dev.4] - Shrink mobile top bar, increase side-swipe sensitivity, and restore mode-matching chats

## [0.12.0-dev.3] - Add Codex and Claude Code switch entry and fix phone code block over-wide

## [0.12.0-dev.2] - Fix mobile input method flicker and speed up web attachment picker

## [0.12.0-dev.1] - Support Codex and Claude Code modes and restore Windows Codex history sharing

## [0.11.1-dev.15] - Fix input box option settings spacing and positioning

## [0.11.1-dev.13] - Fix option menu positioning anomaly when input method opens

## [0.11.1-dev.10] - Fix Android APP keeping old web resources for long time

## [0.11.0-dev.1] - Support opening linked files and images from operation logs

## [0.10.0-dev.2] - Display Codex operation steps in message order

## [0.10.0-dev.1] - Support real-time viewing of Codex operation steps

## [0.9.3-dev.5] - Fix being blocked by active writer when selecting permission mode

## [0.9.3-dev.4] - Fix session-not-found prompt when adjusting permissions on history chat

## [0.9.3-dev.3] - Fix idle chat misjudged as replying and undeletable

## [0.9.3-dev.2] - Fix Codex image messages displaying as text on web

## [0.9.3-dev.1] - Fix chat in reply unable to delete

## [0.9.2-dev.1] - Fix messages wrongly entering pending-verification queue

## [0.9.1-dev.1] - Fix approval-capability compatibility for new chats

## [0.9.0-dev.2] - Fix input box file-change statistics color

## [0.9.0-dev.1] - Windows web sessions share history with local Codex; support reply and approval notifications

## [0.8.0-dev.10] - Fix mobile terminal close button position

## [0.8.0-dev.9] - Fix whitespace above input box on mobile browser keyboard

## [0.8.0-dev.8] - Fix mobile terminal duplicate close button

## [0.8.0-dev.7] - Fix approval capability mismatch returning web messages to queue

## [0.8.0-dev.6] - Improve mobile remote connection recovery and weak-network loading

## [0.8.0-dev.5] - Fix excessive remote sync traffic and mobile input menu blocking

## [0.8.0-dev.4] - Reduce duplicate history downloads during chat sync

## [0.8.0-dev.1] - Support mobile terminal long-press copy

## [0.7.0-dev.1] - Keep a tmux terminal session per chat

## [0.6.0-dev.1] - Support adding long terminal selection as document attachment to message

## [0.5.0-dev.1] - Add adjustable-height chat overlay

## [0.4.0-dev.1] - Add local terminal interactive with chat input box

## [0.3.0-dev.2] - Support fully sending long document content

## [0.3.0-dev.1] - Allow pasting longer content

## [0.2.0-dev.6] - Fix mobile sidebar mask and sticky title stacking

## [0.2.0-dev.5] - Fix occasional duplicate display of sent messages

## [0.2.0-dev.4] - Fix history file-change cards piling up

## [0.2.0-dev.3] - Add global font-size adjustment and optimize settings interaction

## [0.2.0-dev.1] - Support deleting chats

## [0.1.0-dev.6] - Support binding existing chat to file tree directory

## [0.1.0-dev.5] - Fix mobile sidebar and sticky content overlap

## [0.1.0-dev.4] - Fix entering directory from file tree not applying path

## [0.1.0-dev.3] - Fix mobile edited-file module scroll sticky

## [0.1.0-dev.2] - Fix file-change statistics color

## [0.1.0-dev.1] - Support starting chat from file tree directory

## [0.0.221] - Fix file diff text color and adjust operation log font size

## [0.0.220] - Make file preview overlay avoid file tree and input box

## [0.0.219] - Optimize desktop file preview and chat page layout

## [0.0.218] - Align user message right edge

## [0.0.217] - Align operation logs with local edit cards

## [0.0.216] - Adjust operation log and copy button order

## [0.0.215] - Extend Android page background to status bar

## [0.0.214] - Fix Android gesture nav background and keyboard input area whitespace

## [0.0.213] - Merge mobile image and file attachment entries

## [0.0.212] - Support mobile global page side-swipe back without exiting browse page

## [0.0.211] - Sync Windows Codex runtime with local history

## [v0.0.202] - Limit pre-send workspace snapshot time to reduce message submit wait

## [v0.0.201] - Fix chat refresh stall after reconnect and periodically verify reply state

## [v0.0.200] - Fix web content and thinking state not refreshing after local chat update

## [0.0.210] - Fix cross-device reply showing before user message

## [0.0.209] - Extend custom theme to operation logs, approvals, and file preview modules

## [0.0.208] - Complete light/dark theme control surface and text contrast

## [0.0.207] - Fix uncolored text theme contrast in file diff preview

## [0.0.206] - Unify light/dark theme normal UI text to pure black and white

## [0.0.205] - Shorten message send prep time and restore immediate message display

## [0.0.204] - Fix idle messages wrongly showing queued and reduce session-start wait

## [0.0.203] - Optimize shared queued message immediate delete and idle send

## [0.0.202] - Fix input area height jump when switching concurrent windows

## [0.0.201] - Share queued messages and session pinning across devices; desktop takes over interrupted sending

## [0.0.200] - Fix queued message duplicate send and concurrent window queue sync

## [0.0.199] - Sidebar conversations support pinning, exporting, and quoting

## [0.0.198] - Preserve Codex backend and active replies on Vite restart

## [0.0.197] - Fix Android build causing web dev service to repeatedly restart

## [0.0.196] - Fix Android web load stuck and update app icon

## [0.0.195] - Optimize long-session message rendering and streaming reply performance

## [0.0.194] - Support narrowing left conversation bar to keep record titles

## [0.0.193] - Fix page hot update failing due to non-component exports

## [0.0.192] - Prevent queued messages sending before unfinished replies after page restore

## [0.0.191] - Cache recent session history and fix sidebar overlay covering

## [0.0.190] - Fix long text attachment expanding in chat history

## [0.0.189] - Adjust mobile selection note box position to avoid selected code

## [0.0.188] - Support adding edit notes to code selections in file preview

## [0.0.187] - Number multiple code selections and switch to horizontal-scroll attachment bar

## [0.0.186] - Add selected code from file preview as document attachment to outgoing message

## [0.0.185] - Support right-click referencing selected code and line numbers from file preview

## [0.0.184] - Support editing and saving local workspace files in right file preview

## [0.0.183] - Independently swipe open conversation bar and file tree per screen half

## [0.0.182] - Fix duplicate user message display and prompt updating renamed backend

## [0.0.181] - Fix occasional duplicate display of user messages

## [0.0.180] - Support renaming conversations across devices in chat history

## [0.0.179] - Support letting Codex read raw PDF attachments

## [0.0.178] - Fix PDF parser and worker version mismatch

## [0.0.177] - Stabilize reply timer and preserve pending-send image drafts

## [0.0.176] - Support attaching common documents, tables, text, and source files

## [0.0.175] - Fix delayed display of cross-device user messages

## [0.0.174] - Show message send time and Codex reply duration

## [0.0.173] - Compress custom background image for reliable local save and display

## [0.0.182] - Raise desktop concurrent conversation window cap to five

## [0.0.181] - Let remote sessions share main Codex data and open Windows same-level workspace

## [0.0.180] - Restore Windows one-click launcher and Codex CLI auto-discovery

## [0.0.179] - Unify Windows one-click launcher port to 4173

## [0.0.178] - Merge Codex App Server with local history sessions

## [0.0.177] - Restore imported local Codex history sessions

## [0.0.176] - Ignore Vite file watching of DevWisp run directory

## [0.0.175] - Isolate DevWisp engine running state

## [0.0.174] - Restore local Codex model config reading

## [0.0.173] - Restore Windows launcher encoding and pnpm path compatibility

## [0.0.172] - Fix Windows pairing confirmation spinning forever

## [0.0.171] - Let custom background cover all in-app pages

## [0.0.170] - Let custom background show through entire workspace

## [0.0.169] - Fix new message briefly disappearing on immediate send and merge old replies

## [0.0.168] - Support expanding mobile file-change details and unify top actions

## [0.0.167] - Fix message state when continuing to send after interrupt

## [0.0.166] - Mobile shows only file-change summary

## [0.0.165] - Merge mobile send and stop buttons

## [0.0.164] - Fix old-session reply interruption and message false-recall

## [0.0.163] - Add mobile message dedup retry and disconnect recovery

## [0.0.162] - Improve mobile message send-state recovery after network interruption

## [0.0.161] - Support mobile side-swipe to open and close conversation sidebar

## [0.0.160] - Support browsing any backend directory and binding file-area root directory

## [0.0.159] - Fix mobile queued message recovery send and immediate send

## [0.0.158] - Add mobile file read-only preview and diff annotation

## [0.0.157] - Show per-file add/delete counts and annotate diffs in preview

## [0.0.156] - Show file-change statistics above input box during replies

## [0.0.155] - Show file review cards only after Codex completes full round of answers

## [0.0.154] - Collapse running operation logs to one line and add sweep-light animation

## [0.0.153] - Let divider between file tree and preview adjust both side widths

## [0.0.152] - Relax adjustable widths of file tree and preview area

## [0.0.151] - Keep file tree adjustable and let preview yield as needed

## [0.0.150] - Separate width adjustments of file tree and file preview

## [0.0.149] - Show operation logs during Codex replies

## [0.0.148] - Keep file preview bar scaling proportionally with window width

## [0.0.147] - Add automatic syntax detection for unknown extensions

## [0.0.146] - Add code syntax coloring to workspace file preview

## [0.0.145] - Fix web Codex missing proxy environment at systemd startup

## [0.0.144] - Desktop file preview in separate column with resizable width

## [0.0.143] - Add desktop workspace file preview and right panel width adjustment

## [0.0.142] - Fix custom theme background transparency and approval interface layout

## [0.0.141] - Add line numbers, conversation insertion, and refresh focus restore to file review

## [0.0.140] - Fix file review card sticky and status bar spacing

## [0.0.139] - Add deleted lines to review diff annotation and enable sticky title

## [0.0.138] - Restore queued send after editing and shrink confirm button

## [0.0.137] - Support editing queued messages in input box

## [0.0.136] - Prevent duplicate workspace path addition and fix mobile file overlay flash-through

## [0.0.135] - Restore system menu for chat text selection

## [0.0.134] - Fix Android installed version copying message content

## [0.0.133] - Fix single-bright-segment marquee period

## [0.0.132] - Force keeping only one sidebar marquee

## [0.0.131] - Remove second border layer of sidebar marquee

## [0.0.130] - Remove static border and fix marquee rounded corners

## [0.0.129] - Switch to single continuous-path marquee

## [0.0.128] - Fix sidebar marquee rounded-corner clipping

## [0.0.127] - Fix dark custom theme active border color

## [0.0.126] - Change multi-window marquee to breathing border

## [0.0.125] - Release Android build with forced web resource refresh

## [0.0.124] - Prevent Android WebView reusing old web resources

## [0.0.123] - Write marquee theme color to active element

## [0.0.122] - Force black theme to use white marquee

## [0.0.121] - Fix marquee corner disconnect

## [0.0.120] - Increase marquee brightness and travel length

## [0.0.119] - Fix marquee moving clockwise along rectangular border

## [0.0.118] - Fix theme marquee compatibility and black theme color

## [0.0.117] - Redo sidebar marquee border and fix black theme color

## [0.0.116] - Fix sidebar marquee layer and keep multi-window theme color

## [0.0.115] - Fix conversation border clipping and unify multi-window monochrome marquee

## [0.0.114] - Add monochrome marquee border to sidebar current conversation

## [0.0.113] - Add local data-disk migration support

## [0.0.112] - Remove PC file resource-tree drag-and-drop; keep right-click add to input box

## [0.0.111] - Fix Android WebView black screen after detecting connection and add load-failure hint

## [0.0.110] - Adjust sidebar bottom buttons and file tree plus-button style

## [0.0.109] - Fix phone landscape sidebar scroll and file tree button layout

## [0.0.108] - Support landscape input box growing by row and hide chat nav

## [0.0.107] - Compress phone landscape input box height

## [0.0.106] - Adjust phone landscape three-column ratio to 1:2:1

## [0.0.105] - Fix phone landscape chat area right content clipping

## [0.0.104] - Fix touch-device landscape layout condition

## [0.0.103] - Optimize phone landscape three-column panel ratio

## [0.0.102] - Adjust mobile file overlay height ratio

## [0.0.101] - Shorten mobile file overlay height

## [0.0.100] - Fix mobile file overlay top gap

## [0.0.99] - Support mobile folder quick path insertion

## [0.0.98] - Add mobile file overlay and path quick insertion

## [0.0.97] - Support Ctrl/⌘ multi-select paths in resource tree

## [0.0.96] - Simplify file context menu wording

## [0.0.95] - Files and folders uniformly send path only

## [0.0.94] - File drag-and-drop and click insert path

## [0.0.93] - Support adding multiple file attachments to one message

## [0.0.92] - Fix resource tree context menu not showing

## [0.0.91] - Support folder right-click adding absolute path to input box

## [0.0.90] - Add file right-click add to current conversation and block native web context menu

## [0.0.89] - Fix workspace file drag-and-drop browser compatibility

## [0.0.88] - Add per-conversation working-directory switch right file explorer

## [0.0.87] - Strengthen global domain default isolation and avoid unmatched requests crossing sites

## [0.0.86] - Fix unmatching main domain wrongly falling to note project

## [0.0.85] - Fix mobile user message bubble fixed width

## [0.0.84] - Fix background service missing Codex credentials causing no reply

## [0.0.83] - Add DevWisp systemd background resident running

## [0.0.82] - Let Android back gesture close by UI layer

## [0.0.81] - Support Android web chat image selection

## [0.0.80] - Fix Android input box covered under shrunk viewport keyboard

## [0.0.79] - Fix whitespace below input box when Android keyboard shown

## [0.0.78] - Restore system input method after restarting WebView input connection

## [0.0.77] - Support repeated tap to restore Android chat input method

## [0.0.76] - Force invoking Android web chat input method

## [0.0.75] - Fix Android WebView unable to show input method in edge-to-edge window

## [0.0.74] - Fix Android chat input box unable to invoke system input method

## [0.0.73] - Fix Android WebView input method unable to invoke

## [0.0.72] - Move Android address entry into web sidebar

## [0.0.71] - Fix mobile pairing-code input compatibility and refresh WebView resources

## [0.0.70] - Fix APK status bar safe-area layout

## [0.0.69] - Fix APK web area width zero

## [0.0.68] - Complete Android address-connection APK

## [0.0.67] - Add Android address-connection APK

## [0.0.66] - Change in-reply input box marquee to soft white glow

## [0.0.65] - Fix mobile single-window chat area hidden

## [0.0.64] - Hide concurrent-selection marquee in single window

## [0.0.63] - Reduce duplicate loading of concurrent conversation windows and fix event streaming

## [0.0.62] - Support up to three concurrent Codex conversation windows on PC

## [0.0.61] - Fix custom theme input hint text color

## [0.0.60] - Fix custom theme font color not covering input controls

## [0.0.59] - Preserve queued messages after background restore

## [0.0.58] - Merge duplicate messages in streaming replies and recovery history

## [0.0.57] - Add mobile black-screen self-recovery protection

## [0.0.56] - Stabilize mobile background restore connection

## [0.0.55] - Support queued sending and immediate interjection during replies

## [0.0.54] - Keep input box editable and sendable during refresh

## [0.0.53] - Stabilize per-round save and display of file-change summaries

## [0.0.52] - Clean leftover message flow dividers and converge layout layers

## [0.0.51] - Optimize input response performance during streaming replies

## [0.0.50] - Support handing web session back to local Codex

## [0.0.49] - Isolate session drafts and eliminate second refresh of cached chats

## [0.0.48] - Fix input interruption during input method and streaming replies

## [0.0.47] - Cache and prewarm recent session history to speed switching

## [0.0.46] - Add background session-completion hints and sidebar status dots

## [0.0.45] - Fix new messages after pause being overwritten by old-history refresh

## [0.0.44] - Optimize post-refresh chat recovery speed and add history cache

## [0.0.43] - Support custom theme uploading local background image

## [0.0.42] - Save model, thinking strength, and authorization mode per chat

## [0.0.41] - Support editing drafts during replies and strengthen stop task

## [0.0.40] - Merge streaming replies and remove reply dividers

## [0.0.39] - Support Windows and Linux dual-platform startup

## [0.0.38] - Optimize mobile background restore and draft preservation

## [0.0.37] - Add host systemd resident deployment support

## [0.0.36] - Compatible with new Codex sandbox policy format

## [0.0.35] - Restore last opened remote conversation

## [0.0.34] - Fix input area menu and action button colors under theme

## [0.0.33] - Add sidebar theme settings and custom color transparency

## [0.0.32] - Strengthen DSH-style welcome page, status bar, and mobile input area

## [0.0.31] - Refactor chat workspace visual layer per DSH style

## [0.0.30] - Fix mobile user message vertical stacking character by character

## [0.0.29] - Speed up mobile image picker invocation

## [0.0.28] - Show Codex current round duration

## [0.0.27] - Add Codex-style file-change summary card

## [0.0.26] - Merge same-round Codex replies in recovered history

## [0.0.25] - Compatible with local authorization policy enum

## [0.0.24] - Remember authorization mode selection

## [0.0.23] - Remember model and thinking-strength selection

## [0.0.22] - Fix active task interruption and Esc stop operation

## [0.0.21] - Fix mobile message layout and add code copy button

## [0.0.20] - Add authorization mode selection and fix authorization card alignment

## [0.0.19] - Enhance input box, message copy, long-text attachments, and file-change display

## [0.0.18] - Fix image history display and optimize model menu and reply-state animation

## [0.0.17] - Support thinking strength and adjust Codex-style input bar

## [0.0.16] - Fix image message request validation

## [0.0.15] - Support pasting images from clipboard

## [0.0.14] - Support image input and dynamic model selection

## [0.0.13] - Provide remote conversation entry for occupied sessions

## [0.0.12] - Single command starts local remote service

## [0.0.11] - Open LAN page entry by default

## [0.0.10] - Create web remote conversation by default

## [0.0.9] - Optimize viewing and hints for occupied conversations

## [0.0.8] - Support LAN trusted-device pairing

## [0.0.7] - Fix sidebar showing same conversation twice

## [0.0.6] - Handle duplicate send when active task exists

## [0.0.5] - Fix send failure during session recovery

## [0.0.4] - Add dynamic activity state during Codex replies

## [0.0.3] - Auto-sync local Codex session records

## [0.0.2] - Fix connection loop from large history session reads

## [0.0.1] - Add local Codex real-time remote chat web application

## Merged upstream branch history (2026-11-20)

### Upstream [0.138.0-dev.1] - 支持在选择题的其他回答中粘贴图片、预览删除并随答案提交

### Upstream [0.137.0-dev.1] - 支持 Windows 网页终端 AI 接管本机 PowerShell 与已登录的 SSH 会话

### Upstream [0.136.0-dev.1] - 支持 Harness 自动管理安装、运行检查与外部程序配置

### Upstream [0.135.13-dev.1] - 对齐 DeepSeek 选择题的其他答案展开与提交交互

### Upstream [0.135.12-dev.1] - 改善 DeepSeek 任务持续执行指令并准确显示非正常结束原因

### Upstream [0.135.11-dev.1] - 修复 DeepSeek 选择题对齐并保存已提交回答到聊天记录
