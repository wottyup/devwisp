# 全局五条竖柱加载动画

分类：Fix / PATCH。统一现有加载反馈的外观，不新增业务能力。

- 公共组件 `src/components/common/LevelBars.tsx` 采用用户提供的 UI Moments 图形、1.4 秒节奏与五条错位延迟，改为可缩放 SVG，保持原有图标尺寸、颜色、无障碍属性和 ref 接口。
- 原 `LoaderCircle` 入口复用此组件，覆盖现有 31 个业务模块；公共图标入口对 `spin` / `ssh-mcp-spin` 忙碌状态也使用竖柱，空闲刷新按钮继续显示刷新图标。加载文字、停止按钮、进度条和业务状态保持原功能。
- 根元素阻止旧旋转样式，五条柱仅通过 CSS transform 起伏，不增加 JavaScript 计时器或动画渲染循环。减少动态效果时暂停并保留静态符号。
- MIT 原作者及完整许可保存在 `public/third-party/ui-moments-level-bars-LICENSE.txt`，随前端构建分发。

验证：`tests/browser/iconMotion.mjs` 通过，覆盖五条柱的实际运动、旧旋转抑制、运行/空闲刷新切换、真实回复状态组件、SVG ref/无障碍标签、7 种主题 × 2 种宽度、减少动态效果，以及原有鼠标/键盘/触摸图标反馈和禁用控件。使用完整 Chromium，未安装依赖。

Vite 生产构建通过，仅有既有 chunk 体积提示。应用 TypeScript 检查仍被未跟踪的 `src/components/ui/button.tsx:56` 中 React/csstype 双份依赖类型冲突阻塞；未修改该文件、用户已有改动或用断言掩盖错误，不标为全量类型检查通过。

复现：使用现有 Playwright 与完整 Chromium，按环境设置 `DEVWISP_PLAYWRIGHT_MODULE`、`DEVWISP_CHROMIUM_EXECUTABLE` 后执行 `node tests/browser/iconMotion.mjs`。浏览器检查使用独立构建和本地 fixture，不调用真实聊天或审批接口。

## 对话加载布局微调

空白对话加载块在消息区域水平、垂直居中，竖柱由 18px 放大至 48px，加载文字置于下方。独立样式只作用于空白加载状态，加载结束后恢复正常消息布局；其他入口的加载尺寸保持原样。

独立生产构建通过。以真实页面组件、模拟 API 延迟历史读取的方式，验证桌面双窗口与 390px 手机的 7 种主题，共 21 项中心/尺寸/无溢出检查通过，中心误差为 0px；释放历史响应后加载状态退出、消息显示正常。此项为小幅布局调整，不单独递增版本。
