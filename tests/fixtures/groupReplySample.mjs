export const screenshotReply = `I have all the material I need (r2 review doc, arm64 conversion doc, JNI binding doc, actual engine sources, voice pack layout, and the r3 APK metadata). Now I'll write the verification checklist.

The file is created. I spotted one typo in the failure-handbook table — fixing it now.

**任务 r4 已完成**：已产出实装自测清单 [on-device-verification-checklist.md](<wotty-Aivoice-chat/docs/on-device-verification-checklist.md>)（278 行，仅新增该文件，未改任何源码）。

### 变更内容

新增 docs/on-device-verification-checklist.md，结构与验收标准（§0 表 A–I）：

- **安装（§2）**：双通道——无线 ADB 与用户指定的更新检测链接分发；安装后校验 versionName=0.5.0-dev.2 / versionCode=52，并复查 APK 内两套 ABI 四库。
- **语音包导入（§4）**：推送【离线】字节跳动.zip → 设置页导入，期望导出 25 音色；run-as 校验落盘资源、统一字典和授权文件，核对资源目录是否完整。
- **引擎初始化与首句合成（§5）**：先验证有效功发声先例的 BV104/温柔淑女；成功标志为播放日志、工作线程、无异常。
- **番茄组 4 音色真实合成（§6，核心验收 E）**：逐个核对音色和新建主持，约定 WAV 产物格式与校验步骤，明确界面试听成功不能代替 wav 证据。
- **试听/语速/打断（§7–§8）**：0.5/1.0/2.0× 边界钳制与时长比例，打断后恢复与连续短句衔接。
- **米读组抽查（§9）**：记录授权基线，不要求本轮通过。

### 验证结果

文档链接检查通过；尚未在真机运行自测。

### 后续建议

请确认真机测试设备，再执行清单。`

export const detailText = Array.from({ length: 12 }, (_, index) => `- 文件 ${index + 1}：整理模块目录、参数和详细步骤，保留说明以便需要时查阅。`).join('\n')
export const englishReply = `Let me inspect all the files before making the final report.

## Result

Task r2 completed: added the verification checklist.

## Implementation details

${detailText}

- Blocker: physical-device verification is not complete.
- Please confirm which device to use.

## Tests

24 tests passed; the build passed.`
