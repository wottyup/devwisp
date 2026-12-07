import { getUiLanguage, uiMessage } from '../../../lib/uiLanguage'

/** Feature-local copy; S0 can merge these entries into the shared catalog. */
export const annotationEnglish: Record<string, string> = {
  '标注': 'Annotate', '图片标注': 'Annotate image', '取消标注': 'Cancel annotation',
  '矩形': 'Rectangle', '箭头': 'Arrow', '画笔': 'Brush', '文字': 'Text', '移动图片': 'Pan',
  '标注工具': 'Annotation tools', '标注颜色': 'Annotation color', '红色': 'Red', '橙色': 'Orange',
  '绿色': 'Green', '蓝色': 'Blue', '白色': 'White', '黑色': 'Black', '粗细': 'Width',
  '标注粗细': 'Stroke width', '细': 'Thin', '中': 'Medium', '粗': 'Thick',
  '标注历史': 'Annotation history', '撤销': 'Undo', '重做': 'Redo', '清除标注': 'Clear annotations',
  '标注文字': 'Annotation text', '输入标注文字': 'Enter annotation text', '添加文字': 'Add text', '取消文字': 'Cancel text',
  '图片标注画布': 'Image annotation canvas', '图片缩放': 'Image zoom', '缩小': 'Zoom out', '放大': 'Zoom in',
  '适应窗口': 'Fit to window', '正在读取图片…': 'Reading image…', '重新读取图片': 'Reload image',
  'GIF 将保存为静态 PNG。': 'GIF will be saved as a still PNG.', '原图 {0} × {1}': 'Original {0} × {1}',
  '保存到原草稿，原图保持不变。': 'Saves to the original draft. The source image stays unchanged.',
  '取消': 'Cancel', '保存标注': 'Save annotation', '正在保存…': 'Saving…',
  '图片尺寸无效，无法标注。': 'The image has invalid dimensions and cannot be annotated.',
  '无法读取图片。远程图片可能已失效，或未允许跨域读取。': 'Cannot read this image. The remote image may have expired or may not allow cross-origin access.',
  '图片读取失败。': 'Failed to read the image.', '当前设备无法创建图片画布。': 'This device could not create an image canvas.',
  '图片像素过多，当前设备无法安全导出。请使用较小图片。': 'This image is too large to export safely on this device. Use a smaller image.',
  '图片编码失败，标注仍保留，可重试。': 'Image encoding failed. Your annotations are kept; you can retry.',
  '标注后的图片超过 8 MB。请减少图片尺寸后重试。': 'The annotated image exceeds 8 MB. Reduce the image size and try again.',
  '图片未允许跨域导出。请下载原图后重新添加。': 'This image does not allow cross-origin export. Download and attach the original image first.',
  '保存标注失败，编辑内容仍保留。': 'Could not save the annotation. Your edits are kept.',
  '排队编辑目标已变更，原消息未修改。请重新打开对应图片。': 'The queue edit target changed. The original message is unchanged. Open the image again.',
  '原图片尚未保存或草稿已变更，请取消后重新选择图片。': 'The original image is not saved yet, or the draft has changed. Cancel and select the image again.',
  '标注图片无效，原附件未修改。': 'Invalid annotated image. The original attachment is unchanged.',
  '原草稿的图片已变更或移除。标注仍保留，请取消后重新选择图片。': 'The original draft image was changed or removed. Your annotations are kept. Cancel and select the image again.',
  '标注图片或目标草稿无效，原草稿未修改。': 'Invalid annotation image or destination draft. The original draft is unchanged.',
  '标注图片必须是 8 MB 以内的 PNG，原草稿未修改。': 'Annotations must be PNG images up to 8 MB. The original draft is unchanged.',
  '读取标注结果失败，编辑内容仍保留。': 'Could not read the annotated image. Your edits are kept.',
  '原目标草稿已不可用，标注仍保留。请恢复目标后重试。': 'The original destination draft is unavailable. Your annotations are kept. Restore the destination and retry.',
  '原草稿的图片数量已达上限，请先移除部分图片再保存标注。': 'The destination draft has reached its image limit. Remove some images before saving the annotation.',
  '原草稿的图片总大小将超过 24 MB，请先移除部分图片再保存标注。': 'The destination draft would exceed 24 MB of images. Remove some images before saving the annotation.',
}
export function annotationUi(text: string) {
  return getUiLanguage() === 'en' ? annotationEnglish[text] ?? uiMessage(text) : text
}
export function annotationUiFormat(template: string, ...values: unknown[]) {
  return annotationUi(template).replace(/\{(\d+)\}/g, (placeholder, index: string) => values[Number(index)] === undefined ? placeholder : String(values[Number(index)]))
}
