import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-quote-'))
let origin = process.env.DEVWISP_BROWSER_BASE_URL
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='
const photo = { name: 'same.png', mediaType: 'image/png', data: png }
const members = [{ threadId:'leader', name:'负责人', engine:'codex', cwd:'/qa' }, { threadId:'worker', name:'成员', engine:'codex', cwd:'/qa' }]
const groups = ['a','b'].map(id => ({ id, name:`测试群${id.toUpperCase()}`, revision:1, leaderId:'leader', members }))
function round(id, text, attachments = [], groupId = 'a') { return { id, groupId, revision:1, mode:'chat', text, targetId:null,
  createdAt:'2026-01-01T00:00:00Z', members, leader:1, target:0, status:'complete', attachments,
  jobs:[{id:`job-${id}`,member:1,stage:'chat',status:'done',attempt:1,title:'',feedback:''}] } }
const rounds = { a:[round('text','群原文'), round('photo','',[{kind:'image',name:'same.png',mediaType:'image/png'}]),
  round('mixed','图文原文',[{kind:'image',name:'same.png',mediaType:'image/png'},{kind:'document',name:'说明.md'}]),
  round('long','长'.repeat(5001)),round('broken','坏图',[{kind:'image',name:'same.png',mediaType:'image/png'}]),
  round('slow','慢图',[{kind:'image',name:'same.png',mediaType:'image/png'}])], b:[round('btext','群B原文',[],'b')] }
rounds.a.push({ ...round('waiting','等待回复'), status:'active', jobs:[{id:'waiting-job',member:2,stage:'chat',status:'running',phase:'reasoning',startedAt:new Date(Date.now()-5000).toISOString(),attempt:1,title:'',feedback:''}] })
let server, browser
try {
  if (reportDir) await mkdir(reportDir, { recursive: true })
  if (!origin) {
    await cp(join(repo,'src'),join(qa,'src'),{recursive:true})
    await mkdir(join(qa,'node_modules'))
    for (const name of await readdir(join(repo,'node_modules'))) {
      if (name !== 'use-sync-external-store') await symlink(join(repo,'node_modules',name),join(qa,'node_modules',name),'dir')
    }
    const baseUi = createRequire(import.meta.resolve('@base-ui/react'))
    await symlink(dirname(baseUi.resolve('use-sync-external-store/package.json')),join(qa,'node_modules/use-sync-external-store'),'dir')
    await writeFile(join(qa,'package.json'),'{"type":"module"}')
    await writeFile(join(qa,'index.html'),'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
    server=await createServer({root:qa,configFile:false,cacheDir:join(qa,'.vite'),plugins:[react()],logLevel:'error',
      optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','qrcode','@base-ui/react','js-tiktoken/lite','js-tiktoken/ranks/o200k_base','use-sync-external-store/shim','use-sync-external-store/shim/with-selector']},
      server:{host:'127.0.0.1',port:0,fs:{allow:[qa,dirname(repo)]}}})
    await server.listen()
    origin = server.resolvedUrls.local[0]
  }
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? {executablePath:process.env.DEVWISP_CHROMIUM_EXECUTABLE}:{})})
  const results=[]
  for (const layout of ['single','phone','groups','mixed']) {
    const context=await browser.newContext({viewport:{width:layout==='phone'?390:1440,height:900}, ...(layout==='phone'?{isMobile:true,hasTouch:true}: {})})
    const page=await context.newPage(); page.setDefaultTimeout(15000)
    const errors=[]; page.on('pageerror',e=>errors.push(e.stack||e.message)); page.on('console',m=>{if(m.type()==='error')console.error('browser',m.text())})
    const posts=[]; let failure=false, slowCalls=0, releaseSlow, notifySlow
    const slowStarted=new Promise(resolve=>{notifySlow=resolve})
    const gate=new Promise(resolve=>{releaseSlow=resolve})
    await page.addInitScript(({layout})=>{
      localStorage.setItem('devwisp-token','qa');localStorage.setItem('devwisp.workspace-explorer-collapsed','true')
      sessionStorage.setItem('devwisp.active-workgroup','a')
      const panes=['single','phone'].includes(layout)?[{kind:'group',groupId:'a'}]:layout==='groups'?[{kind:'group',groupId:'a'},{kind:'group',groupId:'b'}]:[{kind:'group',groupId:'a'},{kind:'chat',index:0}]
      sessionStorage.setItem('devwisp.pane-layout',JSON.stringify({openPaneIndexes:[0],selectedPaneIndex:0,threadIdsByPane:{0:'single'},enginesByPane:{0:'codex'},panes,selectedWorkspacePane:'group:a',concurrentEnabled:!['single','phone'].includes(layout)}))
    },{layout})
    await page.routeWebSocket('**',socket=>socket.onMessage(raw=>{const m=JSON.parse(String(raw));if(m.type==='codex.client.hello')socket.send(JSON.stringify({type:'connection',available:true,connected:true,workspace:'/qa',threadSubscriptions:true}))}))
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=decodeURIComponent(new URL(req.url()).pathname)
      if(path.endsWith('/workbench/context'))return route.fulfill({status:404,json:{detail:'No workbench in fixture'}})
      if(path==='/api/v1/watchdog')return route.fulfill({json:{revision:0,settings:{instanceId:null,paused:true,until:null,timezone:'UTC',briefingTime:'08:00',targets:[]},events:[],before:null,lastCheckAt:null,nextCheckAt:null,lastSuccessAt:null,stale:true,attention:0,error:null,observations:[],briefings:[]}})
      if(path==='/api/v1/workgroups')return route.fulfill({json:groups})
      const group=groups.find(g=>path===`/api/v1/workgroups/${g.id}`||path.startsWith(`/api/v1/workgroups/${g.id}/`))
      if(group){
        const base=`/api/v1/workgroups/${group.id}`
        if(path===base && req.method()==='GET')return route.fulfill({json:{group,rounds:rounds[group.id],before:null}})
        if(path===`${base}/overview`)return route.fulfill({json:{group,requirements:[],teams:[],totalReview:{coordinator:'leader',status:'idle',pending:0,accepted:0},resources:{concurrency:2,running:0,memberCount:2}}})
        if(path===`${base}/messages` && req.method()==='POST') { posts.push({group:group.id,body:req.postDataJSON()}); if(failure)return route.fulfill({status:503,json:{detail:'模拟发送失败'}});return route.fulfill({json:{...round('sent',req.postDataJSON().text,[],group.id),status:'queued'}}) }
        const match=path.match(/\/rounds\/([^/]+)\/images\/(\d+)$/)
        if(match){if(match[1]==='broken')return route.fulfill({status:404,json:{detail:'图片不存在'}})
          if(match[1]==='slow' && ++slowCalls>1){notifySlow();await gate}
          return route.fulfill({json:photo}).catch(()=>{})}
      }
      if(path.endsWith('/threads'))return route.fulfill({json:[{id:'single',name:'测试单聊',engine:'codex',cwd:'/qa'}]})
      if(path.endsWith('/translated-inputs'))return route.fulfill({json:{messages:[]}})
      if(path.includes('/threads/single'))return route.fulfill({json:{id:'single',name:'测试单聊',engine:'codex',cwd:'/qa',turns:[],status:{type:'idle'}}})
      if(path.includes('/queue/'))return route.fulfill({json:{queue:[],thread_ids:[]}})
      if(path.endsWith('/models'))return route.fulfill({json:[]})
      if(path.endsWith('/status'))return route.fulfill({json:{available:true,connected:true,workspace:'/qa'}})
      if(path.endsWith('/questions')||path.endsWith('/permissions')||path.endsWith('/mcp/approvals'))return route.fulfill({json:{requests:[],approvals:[]}})
      if(path.endsWith('/pins'))return route.fulfill({json:{thread_ids:[]}})
      if(path.endsWith('/workspace/tree'))return route.fulfill({json:{cwd:'/qa',path:'',entries:[],total:0,hasMore:false}})
      if(path.endsWith('/usage/local'))return route.fulfill({json:{totals:{},turns:[],engines:[],models:[],daily:[],modelOptions:[]}})
      return route.fulfill({json:{}})
    })
    await page.goto(origin);const input=page.locator('.shared-workspace-composer__content textarea:visible').first();await input.waitFor().catch(async error => { console.error('fixture errors',errors,'body',await page.locator('body').innerText()); throw error })
    await page.locator('.wg-round[data-round-id="text"]').waitFor().catch(async error => { console.error('round errors',errors,'body',await page.locator('body').innerText()); throw error })
    const waiting=page.locator('.wg-round[data-round-id="waiting"] .wg-answer')
    assert.equal(await waiting.locator('p').count(),0,'formal App entry shows no duplicate waiting placeholder')
    assert.equal((await waiting.innerText()).split('正在思考').length-1,1,'formal App entry shows one status')
    await waiting.locator('.wg-job-elapsed').getByText(/^已用 /).waitFor()
    const visibleComposer=()=>page.locator('.shared-workspace-composer__content > div:not([hidden]):visible')
    const card=()=>visibleComposer().locator('.composer-quotes .message-quote-card:visible')
    const quote=id=>page.locator(`.wg-round[data-round-id="${id}"]`).getByRole('button',{name:'引用到输入框'})
    const remove=()=>visibleComposer().locator('.composer-quotes').getByRole('button',{name:/移除引用/}).first()
    const visibleTrigger = quote('text')
    await page.mouse.move(0, 0)
    await visibleTrigger.waitFor({ state: 'visible' })
    assert.equal((await visibleTrigger.innerText()).trim(), '引用', 'the quote action has a visible label without hover')
    assert.equal(await visibleTrigger.locator('svg').count(), 1, 'the quote icon is visible with the label')
    assert(await visibleTrigger.evaluate(node => {
      for (let element = node; element; element = element.parentElement) {
        const style = getComputedStyle(element)
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false
      }
      return true
    }), 'the action and its ancestors remain visible without hover')
    const target = await visibleTrigger.boundingBox()
    assert(target && target.width >= 44 && target.height >= 44, `quote hit area must be at least 44×44: ${JSON.stringify(target)}`)
    await visibleTrigger.focus()
    assert(await visibleTrigger.evaluate(node => node.matches(':focus-visible')), 'keyboard focus is visible')
    await input.fill('保留当前草稿')
    if (layout==='phone') await quote('text').tap()
    else { await quote('text').focus(); await quote('text').press('Enter') }
    await card().waitFor();assert.equal(await input.inputValue(),'保留当前草稿')
    assert((await card().innerText()).includes('你'));await card().locator('summary').click();assert.equal(await card().locator('textarea').inputValue(),'群原文')
    if (reportDir) await page.screenshot({ path: join(reportDir, `quote-${layout}.png`) })
    await remove().click()
    await quote('photo').click();await card().waitFor();await page.locator('.composer-image').waitFor();await card().locator('summary').click();assert((await card().locator('textarea').inputValue()).includes('[图片：same.png]'));await remove().click();await page.locator('.composer-image__remove').click()
    await quote('mixed').click();await card().waitFor();await card().locator('summary').click();const text=await card().locator('textarea').inputValue();assert(text.includes('图文原文')&&text.includes('[附件：说明.md]')&&text.includes('[图片：same.png]'));await remove().click();await page.locator('.composer-image__remove').click()
    await quote('long').click();const editor=page.getByRole('dialog',{name:'编辑引用内容'});await editor.waitFor();assert(await editor.getByRole('button',{name:'添加引用'}).isDisabled());await editor.locator('textarea').fill('缩短后的引用');await editor.getByRole('button',{name:'添加引用'}).click();await card().waitFor();await remove().click()
    await quote('broken').click();await page.getByText('原图无法读取，引用未添加。请重新附加图片后重试。').waitFor();assert.equal(await card().count(),0);assert.equal(await page.getByRole('dialog',{name:'编辑引用内容'}).count(),0);await page.keyboard.press('Escape')
    if(!['single','phone'].includes(layout)){
      await quote('slow').click();await slowStarted
      const other=layout==='groups'?'group:b':'chat:0';await page.locator(`.workspace-pane-tab[data-pane-key="${other}"]`).getByRole('tab').click();releaseSlow()
      await page.waitForTimeout(300);assert.equal(await card().count(),0,'async image cannot attach to another destination')
      if(layout==='groups') {
        await input.fill('群B草稿')
        await quote('btext').click();await card().waitFor();assert.equal(await input.inputValue(),'群B草稿')
      }
      await page.locator('.workspace-pane-tab[data-pane-key="group:a"]').getByRole('tab').click();assert.equal(await input.inputValue(),'保留当前草稿');assert.equal(await card().count(),0)
      if(layout==='groups') {
        const hiddenB = page.locator('.shared-workspace-composer__content > div[hidden] .composer-quotes .message-quote-card')
        assert.equal(await hiddenB.count(),1,'switching away preserves the hidden group quote')
        assert((await hiddenB.textContent()).includes('群B原文'),'hidden group keeps its own quote content')
        await page.locator('.workspace-pane-tab[data-pane-key="group:b"]').getByRole('tab').click();await card().waitFor();assert.equal(await input.inputValue(),'群B草稿');await remove().click()
        await page.locator('.workspace-pane-tab[data-pane-key="group:a"]').getByRole('tab').click()
        await quote('btext').click();await card().waitFor();assert.equal(await page.locator('.shared-workspace-composer').getAttribute('data-target-pane'),'group:b');assert.equal(await input.inputValue(),'群B草稿');await remove().click()
        await page.locator('.workspace-pane-tab[data-pane-key="group:a"]').getByRole('tab').click()
      }
    }
    await quote('mixed').click();await card().waitFor();failure=true;await input.press('Control+Enter');await visibleComposer().locator('.attachment-error:visible').waitFor();await card().waitFor();assert.equal(await card().count(),1);assert.equal(await input.inputValue(),'保留当前草稿');assert.equal(posts.at(-1).group,'a');assert(posts.at(-1).body.documents[0].content.includes('图文原文'));assert(posts.at(-1).body.documents[0].content.includes('测试群A'));assert.deepEqual(posts.at(-1).body.images,[photo]);failure=false
    await input.press('Control+Enter');await card().waitFor({state:'hidden'});assert.equal(posts.at(-1).group,'a');assert(posts.at(-1).body.documents[0].content.includes('[附件：说明.md]'));assert.deepEqual(posts.at(-1).body.images,[photo])
    if(layout==='phone') { await page.reload(); await page.locator('.wg-round[data-round-id="waiting"] .wg-job-elapsed').getByText(/^已用 /).waitFor(); assert.equal(await page.locator('.wg-round[data-round-id="waiting"] .wg-answer p').count(),0,'phone reload keeps a single waiting status') }
    assert.deepEqual(errors,[]);results.push(layout);await context.close()
  }
  console.log(JSON.stringify({passed:true,layouts:results}))
} finally { await browser?.close();await server?.close();await rm(qa,{recursive:true,force:true}) }
