import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Real production terminal and native pointer gestures; terminal APIs/WebSockets are mocked.
// DEVWISP_CHROMIUM can pin the browser used by CI/local verification.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
let assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `scroll-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: `/qa/work-${index}`, status: { type: index === 0 ? 'active' : 'idle' },
  turns: [{ id: `turn-${index}`, status: index === 0 ? 'inProgress' : 'completed',
    items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const errors = [], checks = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const open = async (slots, width = 1600, selectedPane = slots[0]) => {
    const theme = 'dark'
    const currentThreads = structuredClone(threads)
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => {
      if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text())
    })
    await page.addInitScript(({ slots, theme, selectedPane }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.workspace-explorer-presentation.v1', 'floating')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: selectedPane,
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${selectedPane}`,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `scroll-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])) }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
      localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify(Object.fromEntries(slots.map(index => [`scroll-thread-${index}`, { model: index === selectedPane ? 'source-model' : 'other-model', effort: 'high' }]))))
    }, { slots, theme, selectedPane })
    const sockets = [], terminalMessages = [], terminalTraffic = [], bindings = []
    await page.routeWebSocket('**', socket => {
      sockets.push(socket)
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'input' || message.type === 'resize') terminalTraffic.push(message)
        if (message.type === 'terminal.connect') { terminalMessages.push(message); socket.send(JSON.stringify({ type: 'ready', cwd: message.cwd, shell: 'bash', persistent: true })); socket.send(Buffer.from('retained-terminal-output\r\n')) }
        if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('http://workspace-scroll.test/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (path.startsWith('/api/')) {
        let json = {}
if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-scroll-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
        else if (path.endsWith('/workbench/target')) {
          const body = request.postDataJSON()
          json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
            targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
        }
        else if (path.endsWith('/threads')) json = currentThreads
        else if (/\/threads\/(scroll-thread-\d+|created-\d+)$/.test(path)) json = currentThreads.find(thread => path.endsWith('/' + thread.id))
        else if (path.includes('/terminal/handoff/')) json = { supported: true, enabled: false }
        else if (path.endsWith('/models')) json = ['source-model', 'other-model'].map(model => ({ model, displayName: model, isDefault: model === 'source-model', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }))
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: true }
        else if (path.endsWith('/deepseek/status')) json = { available: false }
        else if (path.endsWith('/antigravity/status')) json = { available: false, authenticated: false, models: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (/\/threads\/scroll-thread-\d+\/workspace$/.test(path)) {
          const threadId = path.split('/').at(-2), body = request.postDataJSON()
          bindings.push({ threadId, cwd: body.cwd }); json = { thread_id: threadId, cwd: body.cwd }
          currentThreads.find(thread => thread.id === threadId).cwd = body.cwd
        }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa/work-0', path: url.searchParams.get('path') || '', entries: [{ name: 'docs', path: 'docs', kind: 'directory' }, ...Array.from({ length: 20 }, (_, index) => ({ name: `workspace-file-${String(index).padStart(4, '0')}.ts`, path: `workspace-file-${String(index).padStart(4, '0')}.ts`, kind: 'file', size: 24 }))], nextOffset: null, truncated: false }
        else if (path.endsWith('/workspace/file')) json = { path: url.searchParams.get('path'), content: 'export const value = 1\n', size: 23, revision: 'qa-1' }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      if (body === null) return route.fulfill({ status: 404, body: 'Not found' })
      const extension = file.slice(file.lastIndexOf('.'))
      return route.fulfill({ body, contentType: mime[extension] || 'application/octet-stream' })
    })
    await page.goto('http://workspace-scroll.test/', { waitUntil: 'domcontentloaded' })
    try {
      for (const slot of width < 701 ? [selectedPane] : slots) await pane(page, slot).getByText(`History for window ${slot + 1}`, { exact: true }).waitFor()
    } catch (error) {
      console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 3000), layout: await layout(page) }))
      throw error
    }
    return { context, page, sockets, terminalMessages, terminalTraffic, bindings }
  }
  const pane = (page, slot) => page.locator(`.remote-pane-grid > [data-pane-index="${slot}"]`)
  const layout = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')))
  const near = (actual, expected, label) => assert(Math.abs(actual - expected) < 1.5, `${label}: ${actual} != ${expected}`)
  const { page, context, sockets, terminalMessages, terminalTraffic } = await open([0, 1])
  const opener = page.locator('[data-pane-index="0"] .terminal-open-button')
  await opener.click()
  const terminal = page.getByRole('dialog', { name: '本机终端', exact: true })
  await terminal.locator('.terminal-dialog__status').filter({ hasText: '已连接' }).waitFor()
  await page.waitForFunction(() => document.querySelector('.terminal-dialog[data-freeform]'))
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('retained-terminal-output'))
  assert.equal(terminalMessages.length, 1)
  const screen = await terminal.locator('.terminal-dialog__screen').elementHandle()
  // Trace real pointer movement while the xterm instance remains connected.
  const session = await context.newCDPSession(page)
  await page.evaluate(() => document.fonts.ready)
  await session.send('Emulation.setCPUThrottlingRate', {rate: 4})
  const dragReports = []
  for (const streaming of [false, true]) {
    const dragStart=await terminal.boundingBox()
    const handle = await terminal.getByRole('button', {name:'移动浮窗',exact:true}).boundingBox()
    const x=handle.x+handle.width/2, y=handle.y+handle.height/2
    await page.mouse.move(x,y);await page.mouse.down();await page.waitForTimeout(250)
    if(process.env.DEVWISP_TERMINAL_EXPECT_BASELINE!=='1'){
      const states=await page.locator('.app-level-bars__bar').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).animationPlayState))
      assert(states.length>0&&states.every(state=>state==='paused'),'background loading bars yield while dragging')
    }
    const events=[], collect=data=>events.push(...data.value)
    session.on('Tracing.dataCollected',collect)
    const categories='devtools.timeline,disabled-by-default-devtools.timeline.frame'+(process.env.DEVWISP_TERMINAL_TRACE_OUT?',disabled-by-default-devtools.timeline.stack,disabled-by-default-devtools.timeline.invalidationTracking':'')
    await session.send('Tracing.start',{categories,transferMode:'ReportEvents'})
    await page.evaluate(()=>{window.qaDragFrames=[];window.qaDragMeasuring=true;const tick=time=>{if(window.qaDragMeasuring){window.qaDragFrames.push(time);requestAnimationFrame(tick)}};requestAnimationFrame(tick)})
    await page.evaluate(()=>{
      const panel=document.querySelector('.terminal-dialog')
      const geometry=()=>['--freeform-x','--freeform-y','--freeform-width','--freeform-height'].map(key=>panel.style.getPropertyValue(key)).join('|')
      let previous=geometry()
      window.qaDragGeometryWrites=0
      window.qaDragObserver=new MutationObserver(()=>{const next=geometry();if(next!==previous){window.qaDragGeometryWrites++;previous=next}})
      window.qaDragObserver.observe(panel,{attributes:true,attributeFilter:['style']})
    })
    const resizeCount=terminalTraffic.filter(message=>message.type==='resize').length
    const timer=streaming?setInterval(()=>{for(const socket of sockets)if(!socket.url().includes('/terminal'))socket.send(JSON.stringify({type:'notification',method:'item/agentMessage/delta',params:{threadId:'scroll-thread-0',turnId:'turn-0',itemId:'reply-0',delta:' live-during-drag'}}))},100):null
    try {
      for(let index=1;index<=40;index++){
        const progress=index<=20?index/20:(40-index)/20
        await page.mouse.move(x+progress*140,y+progress*60)
        await new Promise(resolve=>setTimeout(resolve,16))
        if(index===20){
          const live=await terminal.boundingBox()
          near(live.x,dragStart.x+140,'live drag x');near(live.y,dragStart.y+60,'live drag y')
          near(live.width,dragStart.width,'live drag width');near(live.height,dragStart.height,'live drag height')
        }
      }
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }finally{if(timer)clearInterval(timer)}
    const {frames,geometryWrites}=await page.evaluate(()=>{window.qaDragMeasuring=false;window.qaDragObserver.disconnect();return {frames:window.qaDragFrames,geometryWrites:window.qaDragGeometryWrites}})
    const complete=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve))
    await session.send('Tracing.end');await complete;session.off('Tracing.dataCollected',collect)
    if(process.env.DEVWISP_TERMINAL_TRACE_OUT)await writeFile(`${process.env.DEVWISP_TERMINAL_TRACE_OUT}-${streaming}.json`,JSON.stringify({traceEvents:events}))
    const layouts=events.filter(event=>event.name==='Layout'&&event.ph==='X')
    const paints=events.filter(event=>event.name==='Paint'&&event.ph==='X')
    const gaps=frames.slice(1).map((time,index)=>time-frames[index]).sort((a,b)=>a-b)
    const report={streaming,frames:frames.length,frameP95:gaps[Math.floor(gaps.length*.95)],geometryWrites,layouts:layouts.length,layoutMs:layouts.reduce((sum,event)=>sum+(event.dur||0)/1000,0),paints:paints.length,paintMs:paints.reduce((sum,event)=>sum+(event.dur||0)/1000,0)}
    dragReports.push(report);console.log(JSON.stringify(report))
    assert.equal(terminalTraffic.filter(message=>message.type==='resize').length,resizeCount,'moving a terminal must not refit its rows/columns')
    await page.mouse.up()
    // Other background updates can still lay out the document. Check terminal
    // geometry separately so the regression targets the movement itself.
    if(process.env.DEVWISP_TERMINAL_EXPECT_BASELINE!=='1')assert.equal(report.geometryWrites,0,'moving must not rewrite terminal layout geometry per frame')
    if(process.env.DEVWISP_TERMINAL_EXPECT_BASELINE!=='1'){
      const states=await page.locator('.app-level-bars__bar').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).animationPlayState))
      assert(states.length>0&&states.every(state=>state==='running'),'background loading bars resume after dragging')
    }
  }
  if(process.env.DEVWISP_TERMINAL_PROFILE_OUT)await writeFile(process.env.DEVWISP_TERMINAL_PROFILE_OUT,JSON.stringify(dragReports,null,2))
  await session.send('Emulation.setCPUThrottlingRate',{rate:1})
  assert.equal(terminalMessages.length,1,'dragging while replies stream preserves the terminal connection')
  checks.push(process.env.DEVWISP_TERMINAL_EXPECT_BASELINE==='1'
    ? 'captured original drag geometry writes and rendering cost at 4x CPU slowdown'
    : 'native pointer drag avoids per-frame geometry writes at 4x CPU slowdown, including while replies stream')
  const start = await terminal.boundingBox()
  const move = async (handle, dx, dy) => {
    const box = await handle.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, {steps: 6})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const live=await terminal.boundingBox()
    await page.mouse.up()
    await page.waitForFunction(() => !document.querySelector('.terminal-dialog[data-moving], .terminal-dialog[data-resizing]'))
    const committed=await terminal.boundingBox()
    for(const key of ['x','y','width','height'])near(committed[key],live[key],`release must not jump: ${key}`)
    assert.equal(await terminal.evaluate(node=>node.style.transform),'','release clears transient movement')
  }
  // Both the title bar and the explicit keyboard-accessible grip move the window.
  await move(terminal.locator('.terminal-dialog__title strong'), 60, -30)
  let box = await terminal.boundingBox(); near(box.x, start.x + 60, 'title drag x'); near(box.y, start.y - 30, 'title drag y')
  await move(terminal.getByRole('button', {name:'移动浮窗', exact:true}), -20, 20)
  box = await terminal.boundingBox(); near(box.x, start.x + 40, 'grip drag x'); near(box.y, start.y - 10, 'grip drag y')
  for (const edge of ['top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left', 'top-left']) {
    const before = await terminal.boundingBox(), dx = edge.includes('right') || edge.includes('left') ? 12 : 0, dy = edge.includes('top') || edge.includes('bottom') ? 10 : 0
    await move(terminal.locator(`[data-edge="${edge}"]`), dx, dy)
    const after = await terminal.boundingBox()
    near(after.width, before.width + (edge.includes('left') ? -dx : dx), `${edge} width`)
    near(after.height, before.height + (edge.includes('top') ? -dy : dy), `${edge} height`)
    near(after.x, before.x + (edge.includes('left') ? dx : 0), `${edge} x`)
    near(after.y, before.y + (edge.includes('top') ? dy : 0), `${edge} y`)
  }
  assert.equal(await screen.evaluate(node => node === document.querySelector('.terminal-dialog__screen')), true)
  assert.equal(terminalMessages.length, 1, 'moving/resizing must not reconnect the terminal')
  assert(terminalTraffic.some(message=>message.type==='resize'), 'xterm sends its new column/row dimensions')
  await terminal.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('echo alive')
  assert(terminalTraffic.filter(message=>message.type==='input').map(message=>message.data).join('').includes('echo alive'))
  for (const socket of sockets) if(socket.url().includes('/terminal')) socket.send(Buffer.from('still-connected-after-resize\r\n'))
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('still-connected-after-resize'))
  checks.push('title/grip drag and all eight resize edges work; xterm DOM, connection, input and output survive')
  const restore = await terminal.boundingBox()
  await terminal.getByRole('button',{name:'铺满窗口',exact:true}).click()
  const full = await terminal.boundingBox(); near(full.x,8,'max x'); near(full.y,8,'max y'); near(full.width,1584,'max width'); near(full.height,934,'max height')
  await terminal.getByRole('button',{name:'还原浮窗',exact:true}).click()
  const restored = await terminal.boundingBox(); for(const key of ['x','y','width','height']) near(restored[key],restore[key],`restore ${key}`)
  await terminal.getByRole('button',{name:'移动浮窗',exact:true}).focus(); await page.keyboard.press('ArrowRight')
  near((await terminal.boundingBox()).x,restore.x+12,'keyboard move')
  await terminal.locator('[data-edge="bottom"]').focus(); await page.keyboard.press('ArrowDown')
  near((await terminal.boundingBox()).height,restore.height+12,'keyboard resize')
  const remembered = await terminal.boundingBox()
  await terminal.getByRole('button',{name:'关闭本机终端',exact:true}).click(); await terminal.waitFor({state:'hidden'})
  await opener.click(); await terminal.waitFor()
  const reopened=await terminal.boundingBox();for(const key of ['x','y','width','height'])near(reopened[key],remembered[key],`reopen ${key}`)
  assert.equal(terminalMessages.length,1)
  await page.reload({waitUntil:'domcontentloaded'}); await page.getByText('History for window 1',{exact:true}).waitFor()
  if (await opener.getAttribute('aria-expanded') !== 'true') await opener.click()
  await terminal.locator('.terminal-dialog__status').filter({hasText:'已连接'}).waitFor()
  const reloaded=await terminal.boundingBox();for(const key of ['x','y','width','height'])near(reloaded[key],remembered[key],`reload ${key}`)
  checks.push('maximize/restore, keyboard controls, close/reopen and reload preserve geometry')
  const beforeSwitch = terminalMessages.length
  await terminal.getByRole('button',{name:'关闭本机终端',exact:true}).click();await terminal.waitFor({state:'hidden'})
  await page.locator('[data-pane-index="1"] .terminal-open-button').click()
  await terminal.locator('.terminal-dialog__status').filter({hasText:'已连接'}).waitFor()
  assert.equal(terminalMessages.length,beforeSwitch+1)
  assert.equal(terminalMessages.at(-1).threadId,'scroll-thread-1')
  assert.equal(terminalMessages.at(-1).cwd,'/qa/work-1')
  await terminal.getByRole('button',{name:'关闭本机终端',exact:true}).click();await terminal.waitFor({state:'hidden'})
  await opener.click();await terminal.locator('.terminal-dialog__status').filter({hasText:'已连接'}).waitFor()
  assert.equal(terminalMessages.length,beforeSwitch+1,'switching back reuses the first pane terminal')
  assert.equal(await terminal.locator('.terminal-dialog__title code').innerText(),'/qa/work-0')
  checks.push('concurrent panes keep their own terminal connection and working directory')
  await move(terminal.getByRole('button',{name:'移动浮窗',exact:true}),-3000,-3000)
  box=await terminal.boundingBox();near(box.x,8,'left clamp');near(box.y,8,'top clamp')
  await move(terminal.locator('[data-edge="bottom-right"]'),3000,3000)
  box=await terminal.boundingBox();assert(box.x+box.width<=1600 && box.y+box.height<=950)
  await page.setViewportSize({width:900,height:650})
  await page.waitForFunction(()=>{const r=document.querySelector('.terminal-dialog').getBoundingClientRect();return r.right<=innerWidth&&r.bottom<=innerHeight})
  checks.push('window and resize gestures stay inside viewport, including after viewport shrink')
  await terminal.getByRole('button',{name:'关闭本机终端',exact:true}).click();await terminal.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'打开文件浮窗',exact:true}).click()
  const files=page.getByRole('dialog',{name:'文件浏览器',exact:true});await files.waitFor();assert.equal(await files.getAttribute('data-freeform'),null)
  assert.equal(await files.locator('.app-drawer__freeform-resize').count(),0)
  await context.close()
  const mobile=await open([0],390)
  await mobile.page.locator('.terminal-open-button:visible').click()
  const mobileTerminal=mobile.page.getByRole('dialog',{name:'本机终端',exact:true})
  await mobileTerminal.locator('.terminal-dialog__status').filter({hasText:'已连接'}).waitFor()
  assert.equal(await mobileTerminal.getAttribute('data-freeform'),null)
  assert.equal(await mobileTerminal.locator('.app-drawer__freeform-resize').count(),0)
  assert.equal(await mobileTerminal.getByRole('button',{name:'移动浮窗',exact:true}).count(),0)
  const mb=await mobileTerminal.boundingBox();assert(mb.x>=0&&mb.x+mb.width<=390)
  await mobile.page.keyboard.press('Escape');await mobileTerminal.waitFor({state:'hidden'})
  await mobile.context.close()
  assert.deepEqual(errors,[])
  checks.push('file drawer stays docked to its own layout; mobile terminal remains responsive without desktop handles')
  console.log(JSON.stringify({checks,pageErrors:errors},null,2))
}finally{await browser?.close()}
