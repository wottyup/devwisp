import assert from 'node:assert/strict'

/** Real Uvicorn/Vite iframe, real pointer input and real browser screenshot bytes.
 * The host bridge here uses Playwright's browser capture; it is explicitly a QA
 * host adapter, not evidence that S0 has mounted a production/native bridge.
 */
export async function runFeedbackChecks({ open, checks }) {
  async function fixture(width = 1280, theme = 'dark', mode = 'bridge', options = {}) {
    const value = await open(theme, width, 'zh-CN', mode, options)
    await value.page.exposeBinding('s4CapturePixels', async (_, clip) => (await value.page.screenshot({ clip, scale: 'css' })).toString('base64'))
    await value.page.getByRole('button', { name: '打开预览', exact: true }).click()
    await value.page.frameLocator('iframe').getByRole('heading', { name: 'updated through HMR', exact: true }).waitFor()
    await value.page.getByRole('button', { name: '选元素', exact: true }).waitFor({ state: 'visible' })
    return { ...value, frame: value.page.frameLocator('iframe') }
  }
  async function dispose(value) {
    if (await value.page.locator('iframe').count()) {
      const revoked = value.page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().includes('/api/v1/preview/sessions/'))
      await value.page.getByRole('button', { name: '关闭预览', exact: true }).click()
      await revoked
    }
    await value.context.close()
  }
  async function select(value, id = 'feedback-target') {
    await value.page.getByRole('button', { name: '选元素', exact: true }).click()
    await value.frame.locator('#' + id).click()
    await value.page.locator('.preview-feedback__selection').filter({ hasText: '#' + id }).waitFor()
  }
  async function pixels(page) {
    return page.evaluate(async () => {
      const item = window.s4Feedback.attachments.at(-1), image = await createImageBitmap(item.image)
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
      const c = canvas.getContext('2d'); c.drawImage(image, 0, 0)
      const pixel = [...c.getImageData(4, 4, 1, 1).data]
      image.close()
      return { pixel, width: canvas.width, height: canvas.height, source: item.source, target: item.target, comment: item.comment, type: item.image.type }
    })
  }
  const first = await fixture()
  await select(first)
  assert.equal(await first.frame.locator('body').getAttribute('data-clicked'), null, 'selecting never activates the button')
  await first.page.getByRole('textbox', { name: '反馈意见' }).fill('这里加宽，保留原颜色')
  await first.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await first.page.getByRole('status').filter({ hasText: '已追加到原草稿，尚未发送。' }).waitFor()
  const actual = await pixels(first.page)
  assert.deepEqual(actual.pixel, [11, 122, 233, 255]); assert.equal(actual.width, 120); assert.equal(actual.height, 80)
  assert.equal(actual.source.selector, '#feedback-target'); assert.equal(actual.source.text, '真实选区'); assert.equal(actual.source.kind, 'element')
  assert.match(actual.source.url, /^http:\/\/localhost:\d+\//); assert.equal(actual.type, 'image/png'); assert.equal(actual.comment, '这里加宽，保留原颜色')
  assert.equal(actual.target.scope, 'fixture-draft-1'); assert.equal(actual.source.file, undefined)
  checks.push('E2: real element click interception, PNG dimensions/pixels, source context and original-draft append')

  await first.frame.locator('#feedback-target').click()
  assert.equal(await first.frame.locator('body').getAttribute('data-clicked'), '1', 'normal click restored after capture')
  await select(first)
  await first.page.getByRole('textbox', { name: '反馈意见' }).fill('取消也保留意见')
  await first.page.keyboard.press('Escape')
  await first.page.getByRole('status').filter({ hasText: '已取消选择' }).waitFor()
  assert.equal(await first.page.getByRole('textbox', { name: '反馈意见' }).inputValue(), '取消也保留意见')
  assert.equal(await first.page.getByRole('button', { name: '选元素', exact: true }).evaluate(el => el === document.activeElement), true)
  checks.push('E2: Escape cancels, keeps comment, restores focus and releases page click interception')

  await first.page.getByRole('button', { name: '框选区域', exact: true }).click()
  const box = await first.frame.locator('#feedback-target').boundingBox()
  await first.page.mouse.move(box.x + 4, box.y + 4); await first.page.mouse.down(); await first.page.mouse.move(box.x + 44, box.y + 34); await first.page.mouse.up()
  await first.page.locator('.preview-feedback__selection').filter({ hasText: '40 × 30' }).waitFor()
  await first.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await first.page.waitForFunction(() => window.s4Feedback.attachments.length === 2)
  const region = await pixels(first.page)
  assert.equal(region.width, 40); assert.equal(region.height, 30); assert.deepEqual(region.pixel, [11, 122, 233, 255]); assert.equal(region.source.kind, 'region')
  checks.push('E2: actual pointer drag creates region and real cropped screenshot')

  await first.frame.locator('body').evaluate(() => window.scrollTo(0, 800))
  await select(first, 'lower-target')
  await first.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await first.page.waitForFunction(() => window.s4Feedback.attachments.length === 3)
  const scrolled = await pixels(first.page)
  assert(scrolled.source.viewport.scrollY > 0); assert.deepEqual(scrolled.pixel, [210, 40, 60, 255]); assert.equal(scrolled.width, 100)
  checks.push('E2: scroll position is preserved and screenshot uses visible element coordinates')
  await dispose(first)

  const failure = await fixture()
  await select(failure)
  await failure.page.getByRole('textbox', { name: '反馈意见' }).fill('失败别丢')
  await failure.page.evaluate(() => { window.s4Feedback.capture = 'error' })
  await failure.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await failure.page.getByRole('alert').filter({ hasText: '截图失败' }).waitFor()
  assert.equal(await failure.page.getByRole('textbox', { name: '反馈意见' }).inputValue(), '失败别丢')
  assert.equal(await failure.page.evaluate(() => window.s4Feedback.attachments.length), 0)
  await failure.page.evaluate(() => { window.s4Feedback.capture = 'ok'; window.s4Feedback.receipt = 'unconfirmed' })
  await failure.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await failure.page.getByRole('button', { name: '核对追加结果', exact: true }).waitFor()
  const id = await failure.page.evaluate(() => window.s4Feedback.calls[0].requestId)
  await failure.page.getByRole('button', { name: '核对追加结果', exact: true }).click()
  await failure.page.getByRole('status').filter({ hasText: '已追加到原草稿，尚未发送。' }).waitFor()
  const receipt = await failure.page.evaluate(() => ({ requests: window.s4Feedback.calls.map(x => x.requestId), attachments: window.s4Feedback.attachments.length }))
  assert.deepEqual(receipt.requests, [id, id]); assert.equal(receipt.attachments, 1)
  checks.push('E2: screenshot failure preserves comment; unknown append receipt reuses immutable request and attaches once')
  await dispose(failure)

  const stale = await fixture()
  await select(stale)
  await stale.page.getByRole('textbox', { name: '反馈意见' }).fill('导航竞态保留')
  await stale.page.evaluate(() => { window.s4Feedback.capture = 'hold' })
  await stale.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await stale.page.waitForFunction(() => !!window.s4Feedback.release)
  await stale.frame.locator('body').evaluate(() => history.pushState({}, '', '?new-document=1'))
  await stale.page.evaluate(() => window.s4Feedback.release())
  await stale.page.getByRole('alert').filter({ hasText: '页面或视口已变化' }).waitFor()
  assert.equal(await stale.page.evaluate(() => window.s4Feedback.attachments.length), 0)
  assert.equal(await stale.page.getByRole('textbox', { name: '反馈意见' }).inputValue(), '导航竞态保留')
  checks.push('E2: SPA navigation rejects late screenshot and keeps comment')
  await dispose(stale)

  const original = await fixture()
  await select(original)
  await original.page.getByRole('textbox', { name: '反馈意见' }).fill('保留原目标')
  await original.page.evaluate(() => { window.s4Feedback.valid = false })
  await original.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await original.page.getByRole('alert').filter({ hasText: '原目标草稿已不可用' }).waitFor()
  assert.equal(await original.page.getByRole('img', { name: '已保存的页面截图' }).isVisible(), true)
  await original.page.getByRole('button', { name: 'Switch target', exact: true }).click()
  await original.page.evaluate(() => { window.s4Feedback.valid = true })
  await original.page.getByRole('button', { name: '重试追加原草稿', exact: true }).click()
  await original.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  assert.equal((await pixels(original.page)).target.scope, 'fixture-draft-1')
  assert.match(await original.page.locator('.preview-panel__target').innerText(), /target 2/)
  checks.push('E2: invalid original draft preserves actual image/comment; retry after switching still appends to original target')
  await dispose(original)

  const badImage = await fixture()
  await select(badImage)
  await badImage.page.evaluate(() => { window.s4Feedback.capture = 'invalid' })
  await badImage.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await badImage.page.getByRole('alert').filter({ hasText: '有效 PNG' }).waitFor()
  assert.equal(await badImage.page.evaluate(() => window.s4Feedback.calls.length), 0)
  checks.push('E2: invalid image bytes are rejected before draft handoff')
  await dispose(badImage)

  const scaled = await fixture()
  await scaled.frame.locator('#feedback-target').evaluate(el => { el.style.transform = 'scale(1.25)'; el.style.transformOrigin = 'top left' })
  await select(scaled)
  await scaled.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await scaled.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  const scaleImage = await pixels(scaled.page)
  assert.equal(scaleImage.width, 150); assert.equal(scaleImage.height, 100); assert.deepEqual(scaleImage.pixel, [11, 122, 233, 255])
  checks.push('E2: transformed element geometry produces correctly scaled real screenshot')
  await dispose(scaled)

  const touch = await fixture(390, 'warm', 'bridge', { hasTouch: true, deviceScaleFactor: 2 })
  await touch.page.getByRole('button', { name: '选元素', exact: true }).tap()
  await touch.frame.locator('#feedback-target').tap()
  await touch.page.locator('.preview-feedback__selection').filter({ hasText: '#feedback-target' }).waitFor()
  await touch.page.getByRole('button', { name: '截图并追加草稿', exact: true }).tap()
  await touch.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  assert.deepEqual((await pixels(touch.page)).pixel, [11, 122, 233, 255])
  assert.equal(await touch.frame.locator('body').getAttribute('data-clicked'), null)
  checks.push('E2: emulated mobile touch selection and actual screenshot at device scale 2')
  await touch.page.getByRole('button', { name: '框选区域', exact: true }).tap()
  const touchBox = await touch.frame.locator('#feedback-target').boundingBox()
  const cdp = await touch.context.newCDPSession(touch.page)
  const point = (x, y) => [{ x: touchBox.x + x, y: touchBox.y + y }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(4, 4) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(44, 34) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.page.locator('.preview-feedback__selection').filter({ hasText: '40 × 30' }).waitFor()
  await touch.page.getByRole('button', { name: '截图并追加草稿', exact: true }).tap()
  await touch.page.waitForFunction(() => window.s4Feedback.attachments.length === 2)
  assert.equal((await pixels(touch.page)).source.kind, 'region')
  checks.push('E2: actual emulated touch drag captures region without page activation')
  await cdp.detach()
  await dispose(touch)

  const held = await fixture()
  await select(held)
  await held.page.evaluate(() => { window.s4Feedback.receipt = 'hold' })
  await held.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await held.page.waitForFunction(() => !!window.s4Feedback.release)
  await held.page.getByRole('button', { name: 'Switch target', exact: true }).click()
  await held.page.evaluate(() => { window.s4Feedback.receipt = 'accepted'; window.s4Feedback.release() })
  await held.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  assert.equal((await pixels(held.page)).target.scope, 'fixture-draft-1')
  checks.push('E2: late append receipt remains on the captured original target after pane change')
  await dispose(held)

  const forged = await fixture()
  await forged.page.evaluate(() => {
    window.addEventListener('message', event => { if (event.data?.type === 'feedback-selection') window.s4Feedback.lastMessage = event.data })
  })
  await select(forged)
  await forged.page.evaluate(() => {
    const data = structuredClone(window.s4Feedback.lastMessage)
    data.selection.selector = '#forged'; data.selection.text = 'forged'
    window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: 'null' }))
  })
  await forged.page.getByRole('textbox', { name: '反馈意见' }).fill('校验来源')
  await forged.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
  await forged.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  assert.equal((await pixels(forged.page)).source.selector, '#feedback-target')
  await select(forged)
  await forged.frame.locator('#feedback-target').evaluate(el => { el.style.width = '160px' })
  await forged.page.getByRole('status').filter({ hasText: '页面或视口已变化' }).waitFor()
  assert.equal(await forged.page.getByRole('button', { name: '截图并追加草稿', exact: true }).isDisabled(), true)
  checks.push('E2: forged source-window message is ignored; changed element geometry invalidates selection')
  await dispose(forged)

  for (const [mode, message] of [['missing', '没有可用的截图桥接'], ['native', '截图需要 HTTPS']]) {
    const unavailable = await fixture(390, 'light', mode)
    await select(unavailable)
    assert.equal(await unavailable.page.getByRole('button', { name: '截图并追加草稿', exact: true }).isDisabled(), true)
    await unavailable.page.getByRole('status').filter({ hasText: message }).waitFor()
    assert.equal(await unavailable.page.locator('iframe').getAttribute('sandbox'), 'allow-scripts allow-forms')
    checks.push('E2: explicit unavailable capture state on HTTP / missing host bridge: ' + mode)
    await dispose(unavailable)
  }

  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    const narrow = await fixture(390, theme)
    await select(narrow)
    await narrow.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
    await narrow.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
    assert.equal(await narrow.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual((await pixels(narrow.page)).pixel, [11, 122, 233, 255])
    checks.push({ E2: true, theme, width: 390, actualScreenshot: true })
    await dispose(narrow)
  }
  const english = await open('light', 320, 'en', 'bridge')
  await english.page.exposeBinding('s4CapturePixels', async (_, clip) => (await english.page.screenshot({ clip, scale: 'css' })).toString('base64'))
  await english.page.getByRole('button', { name: 'Open preview', exact: true }).click()
  await english.page.getByRole('button', { name: 'Select element', exact: true }).click()
  await english.page.frameLocator('iframe').locator('#feedback-target').click()
  await english.page.getByRole('button', { name: 'Capture and append to draft', exact: true }).click()
  await english.page.waitForFunction(() => window.s4Feedback.attachments.length === 1)
  assert.equal(await english.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const revoked = english.page.waitForResponse(response => response.request().method() === 'DELETE')
  await english.page.getByRole('button', { name: 'Close preview', exact: true }).click(); await revoked
  await english.context.close()
  checks.push('E2: English feedback controls and actual capture fit the 320px viewport')
  if (process.env.DEVWISP_PREVIEW_NATIVE_CAPTURE === '1') {
    const native = await fixture(1280, 'dark', 'native-tab')
    await select(native)
    await native.page.getByRole('button', { name: '截图并追加草稿', exact: true }).click()
    await native.page.waitForFunction(() => window.s4Feedback.attachments.length === 1 || !!window.s4Feedback.captureError, null, { timeout: 15000 })
    assert.equal(await native.page.evaluate(() => window.s4Feedback.captureError), undefined)
    const captured = await pixels(native.page)
    assert.equal(captured.width, 120); assert.equal(captured.height, 80)
    // Display-capture video may pass through YUV/color-space conversion. The
    // exact RGB assertions above still apply to the lossless host screenshots.
    for (const [index, expected] of [11, 122, 233].entries()) assert(Math.abs(captured.pixel[index] - expected) <= 16, 'native captured color matches the real selected blue region')
    assert.equal(captured.pixel[3], 255)
    checks.push('E2: native current-tab capture gets actual pixels via real getDisplayMedia and verified capture handle')
    await dispose(native)
  }
}
