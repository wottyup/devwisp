import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-sidebar-filters-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = []
const at = new Date().toISOString()
const members = { c: { engine: 'codex', name: 'Codex 1', threadId: 'member-codex' }, a: { engine: 'claude-code', name: 'Claude 1', threadId: 'member-claude' } }
const groups = [
 { id: 'mixed', kind: 'group', title: '远程协作群', goal: 'review', cwd: '/qa', status: 'idle', members, createdAt: at, updatedAt: at, events: [] },
 { id: 'deepseek', kind: 'group', title: 'DeepSeek 评审群', goal: 'review', cwd: '/qa', status: 'idle', members: { d: { engine: 'deepseek-harness', name: 'DeepSeek 1', threadId: 'member-deepseek' } }, createdAt: at, updatedAt: at, events: [] },
]
const threads = [
 { id: 'codex', engine: 'codex', name: 'Codex 单聊', updatedAt: at },
 { id: 'claude:one', engine: 'claude-code', name: 'Claude 单聊', updatedAt: at },
 { id: 'deepseek:one', engine: 'deepseek-harness', name: 'DeepSeek 单聊', updatedAt: at },
 { id: 'antigravity:one', engine: 'antigravity', name: 'Antigravity 单聊', updatedAt: at },
]
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(repo, 'public'), join(qa, 'public'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'app.tsx'), (await readFile(new URL('./groupParityApp.fixture.tsx', import.meta.url), 'utf8')).replace('const [group, setGroup]', 'window.qaSetTheme = (theme) => setTheme((current) => ({ ...current, theme })); window.qaSetLanguage = setUiLanguage; const [group, setGroup]'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 701, isMobile: width < 701 })
    const page = await context.newPage(); page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(tasks=>{window.qaTasks=tasks},groups)
    await page.routeWebSocket('**',()=>{})
    await page.route('**/api/**',async route=>{
      const path=decodeURIComponent(new URL(route.request().url()).pathname);let json={}
      if(path.endsWith('/threads'))json=threads
      else if(path.endsWith('/models'))json=[]
      else if(path.endsWith('/pins'))json={thread_ids:['codex','claude:one','collaboration:mixed']}
      else if(path.endsWith('/translated-inputs'))json={messages:[]}
      else if(path.includes('/queue/'))json={queue:[]}
      else if(path.endsWith('/codex/status'))json={workspace:'/qa',connected:true,ready:true,approvalPolicy:'on-request'}
      else if(path.endsWith('/workspace/tree'))json={cwd:'/qa',path:'',entries:[],total:0,hasMore:false}
      else if(path.endsWith('/usage/local'))json={totals:{totalTokens:0},turns:[],engines:[],models:[],daily:[],modelOptions:[]}
      else if(path.endsWith('/claude/status'))json={available:true}
      return route.fulfill({json})
    })
    const sidebar=page.locator('.remote-sidebar'),rows=sidebar.locator('.thread-row'),types=sidebar.getByRole('group',{name:'按对话类型筛选',exact:true}),engines=sidebar.getByRole('group',{name:'按引擎筛选',exact:true})
    const count=async n=>{await page.waitForFunction(expected=>document.querySelectorAll('.remote-sidebar .thread-row').length===expected,n);assert.equal(await rows.count(),n)}
    const open=async()=>{await count(6);if(width<701)await page.getByRole('button',{name:'打开对话列表',exact:true}).click()}
    await page.goto(server.resolvedUrls.local[0],{timeout:60000});await open()
    await types.getByRole('button',{name:'单聊',exact:true}).click();await count(4)
    await engines.getByRole('button',{name:'按引擎筛选：Codex',exact:true}).click();await count(1);assert.match(await rows.innerText(),/Codex 单聊/)
    await types.getByRole('button',{name:'群聊',exact:true}).click();await count(1);assert.match(await rows.innerText(),/远程协作群/)
    const pins=()=>sidebar.locator('.thread-list__section-toggle').filter({hasText:'置顶'})
    assert.equal(await pins().locator('small').innerText(),'1')
    await engines.getByRole('button',{name:'按引擎筛选：DeepSeek',exact:true}).click();await count(1);assert.match(await rows.innerText(),/DeepSeek 评审群/);assert.equal(await pins().count(),0)
    const search=sidebar.getByRole('textbox',{name:'搜索聊天记录',exact:true})
    await search.fill('远程');await count(0);await sidebar.getByText('没有找到匹配的对话',{exact:true}).waitFor()
    await engines.getByRole('button',{name:'显示全部引擎',exact:true}).click();await count(1)
    await search.fill('');await count(2)
    await types.getByRole('button',{name:'全部',exact:true}).click();await count(6)
    await pins().click();await count(3);assert.equal(await pins().getAttribute('aria-expanded'),'false')
    await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.remote-sidebar .thread-row').length===3)
    if(width<701)await page.getByRole('button',{name:'打开对话列表',exact:true}).click()
    assert.equal(await pins().getAttribute('aria-expanded'),'false')
    await search.fill('Codex 单聊');await count(1);assert.equal(await pins().getAttribute('aria-expanded'),'true');assert(await pins().isDisabled())
    await search.fill('');await count(3);assert.equal(await pins().getAttribute('aria-expanded'),'false')
    await sidebar.getByRole('button',{name:'选择',exact:true}).click();await sidebar.getByRole('button',{name:'全选',exact:true}).click()
    assert.match(await sidebar.locator('.sidebar-selection-bar__summary').innerText(),/已选 2 个聊天/)
    await sidebar.getByRole('button',{name:'取消',exact:true}).click()
    await pins().click();await count(6)
    for(const theme of ['dark','light','warm','retro','pixel','custom','chinese-retro']){
      await page.evaluate(value=>window.qaSetTheme(value),theme)
      assert(await types.isVisible());assert(await engines.isVisible())
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow')
      const clipped=await sidebar.evaluate(el=>el.scrollWidth>el.clientWidth+1);assert(!clipped,theme+' sidebar overflow')
      if(['dark','warm'].includes(theme))await page.screenshot({path:join(reportDir,width+'-'+theme+'.png')})
    }
    await page.evaluate(()=>window.qaSetLanguage('en'))
    await sidebar.getByRole('group',{name:'Filter by conversation type'}).getByRole('button',{name:'Groups',exact:true}).click();await count(2)
    await sidebar.getByRole('group',{name:'Filter by engine',exact:true}).getByRole('button',{name:'Filter by engine: Antigravity',exact:true}).click();await count(0)
    if(width===1280){
      await page.evaluate(()=>window.qaSetLanguage('zh-CN'))
      await engines.getByRole('button',{name:'显示全部引擎',exact:true}).click();await types.getByRole('button',{name:'全部',exact:true}).click()
      await sidebar.getByRole('button',{name:'收窄对话栏',exact:true}).click();await count(6)
      assert(!(await sidebar.evaluate(el=>el.scrollWidth>el.clientWidth+1)),'narrow sidebar overflow')
    }
    scenarios.push({width,typeEngineSearch:true,pinnedFiltered:true,pinnedPersistence:true,searchReveal:true,visibleBulkSelection:true,themes:7,english:true})
    await context.close()
  }
  assert.deepEqual(errors,[]);await writeFile(join(reportDir,'browser.json'),JSON.stringify(scenarios,null,2));console.log(JSON.stringify({passed:scenarios.length,reportDir}))
} finally {await browser?.close();await server?.close();await rm(qa,{recursive:true,force:true})}
