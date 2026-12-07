import { useUiLanguage } from '../../lib/uiLanguage'

const english: Record<string, string> = {
  '网页预览': 'Web preview', '开发服务地址': 'Development server address', '打开预览': 'Open preview',
  '返回': 'Back', '前进': 'Forward', '刷新预览': 'Reload preview', '在新窗口中打开预览': 'Open preview in a new window', '关闭预览': 'Close preview',
  '预览尺寸': 'Preview size', '跟随面板': 'Fit panel', '手机': 'Phone', '平板': 'Tablet', '桌面': 'Desktop',
  '输入开发电脑上运行的网站地址。': 'Enter the address of a website running on the development computer.',
  '尚未打开站点': 'No site open', '正在连接服务…': 'Connecting to the service…', '正在载入页面…': 'Loading the page…',
  '页面已载入': 'Document loaded', '连接已断开，地址已保留': 'Disconnected; address preserved',
  '页面未确认载入。站点可能限制了嵌入或脚本，可刷新或在新窗口中打开。': 'Page load is unconfirmed. The site may restrict embedding or scripts; reload or open in a new window.',
  '未能确认创建结果；重试会复用同一个请求。': 'Creation is unconfirmed; retry reuses the same request.',
  '网络连接失败，请检查连接后重试。': 'Network connection failed. Check the connection and retry.',
  '预览服务尚未接入当前实例。': 'Preview is not yet connected to this instance.',
  '配对已失效，请重新连接。': 'Pairing expired. Reconnect to continue.',
  '目标已变化，请在当前连接重新打开。': 'The target changed. Open the preview on the current connection.',
  '预览已过期，请重新打开。': 'Preview expired. Open it again.',
  '请输入带端口的 HTTP 或 HTTPS 开发服务地址。': 'Enter an HTTP or HTTPS development server address including its port.',
  '该主机尚未获准用于预览。': 'This host is not allowed for preview.', '该端口不能用于预览。': 'This port is not allowed for preview.',
  '开发服务暂不可达，请确认它正在运行。': 'The development server is unavailable. Check that it is running.',
  '站点跳转到了另一个服务，请单独打开该地址。': 'The site redirected to another service. Open that address separately.',
  '预览会话已达上限，请关闭不用的预览后重试。': 'Preview session limit reached. Close unused previews and retry.',
  '无法打开预览，请重试。': 'Could not open the preview. Try again.',
  '网页反馈': 'Page feedback', '选元素': 'Select element', '框选区域': 'Select region', '取消选择': 'Cancel selection',
  '反馈意见': 'Feedback comment', '例如：这里加宽一些': 'For example: make this wider', '元素': 'Element', '区域': 'Region',
  '截图并追加草稿': 'Capture and append to draft', '重试追加原草稿': 'Retry append to original draft', '核对追加结果': 'Check append result',
  '正在处理…': 'Processing…', '已保存的页面截图': 'Saved page screenshot',
  '先选择元素或框选区域。': 'Select an element or region first.', '点击页面中的元素；按 Esc 取消。': 'Click an element; press Esc to cancel.',
  '在页面内拖动框选；按 Esc 取消。': 'Drag a region inside the page; press Esc to cancel.', '已选中。补充意见后确认截图。': 'Selected. Add a comment, then confirm capture.',
  '页面或视口已变化，请重新选择；意见已保留。': 'Page or viewport changed. Select again; your comment is preserved.',
  '已取消选择，意见已保留。': 'Selection cancelled; your comment is preserved.', '正在追加到原草稿…': 'Appending to the original draft…',
  '已追加到原草稿，尚未发送。': 'Added to the original draft; not sent.',
  '原目标草稿已不可用，截图和意见已保留。': 'The original draft is unavailable. Screenshot and comment are preserved.',
  '追加结果待确认；核对时复用原请求，截图和意见已保留。': 'Append result is unconfirmed. Checking reuses the original request; screenshot and comment are preserved.',
  '未能追加到原草稿，截图和意见已保留，可重试。': 'Could not append to the original draft. Screenshot and comment are preserved for retry.',
  '浏览器标签页截图需要 HTTPS；也可由宿主提供截图桥接。': 'Browser tab capture requires HTTPS; a host capture bridge can also be used.',
  '当前环境没有可用的截图桥接，选择与意见仍可保留。': 'No capture bridge is available. Selection and comment can still be kept.',
  '请共享当前标签页；其他标签页、窗口或屏幕不会用于反馈。': 'Share the current tab. Other tabs, windows or screens cannot be used for this feedback.',
  '截图权限未授予，选择和意见已保留。': 'Capture permission was not granted. Selection and comment are preserved.',
  '截图期间页面或视口已变化，请重新选择；意见已保留。': 'Page or viewport changed during capture. Select again; your comment is preserved.',
  '选区需完整显示在当前窗口内，请调整视口后重新选择。': 'The whole selection must be visible. Adjust the viewport and select again.',
  '页面桥接未响应，选择和意见已保留，请重新选择。': 'The page bridge did not respond. Selection and comment are preserved; select again.',
  '截图失败，选择和意见已保留，可重试。': 'Capture failed. Selection and comment are preserved for retry.',
  '截图需为 8 MB 以内的有效 PNG。': 'Capture must be a valid PNG up to 8 MB.', '选区过大，请缩小后重试。': 'Selection is too large. Select a smaller region.',
  '浏览器标签页截图暂不支持捏合缩放，请恢复比例或使用宿主桥接。': 'Browser tab capture does not support pinch zoom. Reset zoom or use a host bridge.',
  '已有标签页截图正在进行，请先完成或取消。': 'Another tab capture is in progress. Complete or cancel it first.',
}
export function usePreviewCopy() {
  const language = useUiLanguage()
  return (text: string) => language === 'en' ? english[text] ?? text : text
}
export function previewErrorText(code: string) {
  return ({
    'result-unconfirmed': '未能确认创建结果；重试会复用同一个请求。', 'network-failed': '网络连接失败，请检查连接后重试。',
    'not-mounted': '预览服务尚未接入当前实例。', unauthorized: '配对已失效，请重新连接。', 'target-changed': '目标已变化，请在当前连接重新打开。',
    'session-expired': '预览已过期，请重新打开。', 'session-not-found': '预览已过期，请重新打开。',
    'invalid-address': '请输入带端口的 HTTP 或 HTTPS 开发服务地址。', 'host-not-allowed': '该主机尚未获准用于预览。', 'port-not-allowed': '该端口不能用于预览。',
    'host-unavailable': '开发服务暂不可达，请确认它正在运行。', 'upstream-unavailable': '开发服务暂不可达，请确认它正在运行。',
    'redirect-outside-session': '站点跳转到了另一个服务，请单独打开该地址。', 'session-limit': '预览会话已达上限，请关闭不用的预览后重试。',
  } as Record<string, string>)[code] ?? '无法打开预览，请重试。'
}

export function feedbackErrorText(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  return ({
    'feedback-target-invalid': '原目标草稿已不可用，截图和意见已保留。',
    'append-unconfirmed': '追加结果待确认；核对时复用原请求，截图和意见已保留。',
    'append-rejected': '未能追加到原草稿，截图和意见已保留，可重试。',
    'capture-https-required': '浏览器标签页截图需要 HTTPS；也可由宿主提供截图桥接。',
    'capture-unavailable': '当前环境没有可用的截图桥接，选择与意见仍可保留。',
    'capture-wrong-tab': '请共享当前标签页；其他标签页、窗口或屏幕不会用于反馈。',
    'capture-denied': '截图权限未授予，选择和意见已保留。',
    'selection-changed': '截图期间页面或视口已变化，请重新选择；意见已保留。',
    'selection-not-visible': '选区需完整显示在当前窗口内，请调整视口后重新选择。',
    'bridge-unavailable': '页面桥接未响应，选择和意见已保留，请重新选择。',
    'capture-invalid': '截图需为 8 MB 以内的有效 PNG。', 'capture-too-large': '选区过大，请缩小后重试。',
    'capture-zoom-unsupported': '浏览器标签页截图暂不支持捏合缩放，请恢复比例或使用宿主桥接。',
    'capture-busy': '已有标签页截图正在进行，请先完成或取消。',
  } as Record<string, string>)[code] ?? '截图失败，选择和意见已保留，可重试。'
}
