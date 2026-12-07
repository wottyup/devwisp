import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { startAnnotationApiMock } from '../composer/annotationApiMock.mjs'
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root=resolve(import.meta.dirname,'../../..')
const temp=await mkdtemp(join(tmpdir(),'devwisp-s0-app-'))
let api, service, vite, browser, output='', activePage
const results=[], errors=[], requests=[]
async function until(fn,label){ const end=Date.now()+20000;while(Date.now()<end){const value=await fn();if(value)return value;await delay(30)}throw new Error('Timed out: '+label+'\n'+output) }
const input=page=>page.locator('.message-composer textarea:visible')
try {
  const project=join(temp,'project');await mkdir(project)
  api=await startAnnotationApiMock({translation:true})
  for(const thread of api.state.threads)thread.cwd=project
  api.state.threads[0].turns[0].items.push({id:'diff-item',type:'fileChange',status:'completed',changes:{'feature.ts':{kind:{type:'update'},diff:'@@ -1 +1 @@\n-before\n+after\n',additions:1,deletions:1}}})
  // More than the mounted message window; search must not request its full history.
  api.state.threads.push({id:'native-long',name:'Long searchable history',cwd:project,status:{type:'idle'},engine:'codex',turns:Array.from({length:160},(_,i)=>({id:'turn-'+i,status:'completed',items:[{id:'long-user-'+i,type:'userMessage',content:[{type:'text',text:'question '+i}]},{id:'long-answer-'+i,type:'agentMessage',text:i===50?'unique S0 needle':'answer '+i}]}))})
  await writeFile(join(temp,'threads.json'),JSON.stringify(api.state.threads))
  await writeFile(join(project,'feature.ts'),'after\n')
  service=spawn(process.env.DEVWISP_PYTHON||'python3',[join(root,'tests/features/workbench/server_fixture.py'),temp],{env:{...process.env,PYTHONPATH:join(root,'server'),PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe']})
  service.stdout.on('data',chunk=>output+=chunk);service.stderr.on('data',chunk=>output+=chunk)
  const endpoints=await until(()=>{try{return JSON.parse(output.split('\n').find(line=>line.startsWith('{"api"')))}catch{return false}},'API startup')
  await until(async()=>{try{return (await fetch(endpoints.api+'/api/v1/workbench/context',{headers:{Authorization:'Bearer s0-test'}})).ok}catch{return false}},'API ready')
  const productionRoot=process.env.DEVWISP_WORKBENCH_BUILD_DIR
  vite=await createServer({root:productionRoot||root,configFile:false,cacheDir:join(temp,'vite'),plugins:productionRoot?[]:[react()],server:{host:'127.0.0.1',port:0,allowedHosts:['workbench-qa.test'],fs:{allow:[root,...(productionRoot?[productionRoot]:[]),'/mnt/data/code/node_modules']},proxy:{'/api/v1/codex/workspace':endpoints.api,'/api/v1/workbench':endpoints.api,'/api/v1/execution':endpoints.api,'/api/v1/preview':endpoints.api,'/api/v1/navigation':endpoints.api,'/qa':endpoints.api,'/api':api.origin}},optimizeDeps:{noDiscovery:Boolean(productionRoot),include:productionRoot?[]:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','js-tiktoken/lite','js-tiktoken/ranks/o200k_base']}})
  await vite.listen()
  browser=await chromium.launch({headless:true,executablePath:process.env.DEVWISP_CHROMIUM_EXECUTABLE,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP workbench-qa.test 127.0.0.1','--auto-select-tab-capture-source-by-title=DevWisp S0 QA','--enable-usermedia-screen-capturing','--allow-http-screen-capture']})
  const base=vite.resolvedUrls.local[0], url=base+(productionRoot?'':'tests/features/workbench/app.html')
  async function pageFor(width=1440,lan=false,{holdTarget=false,multiPane=false}={}){
    const context=await browser.newContext({viewport:{width,height:1000},hasTouch:width<600})
    let releaseTarget=()=>{}
    if(holdTarget){
      const gate=new Promise(resolve=>{releaseTarget=resolve})
      await context.route('**/api/v1/workbench/target',async route=>{await gate;await route.continue()})
    }
    await context.addInitScript(({multiPane})=>{
      if (window.top !== window) return
      localStorage.setItem('devwisp-token','s0-test');localStorage.setItem('devwisp.workspace-explorer-collapsed','true');localStorage.setItem('devwisp.theme-preferences',JSON.stringify({theme:'light'}))
      if(!sessionStorage.getItem('s0-seeded')){sessionStorage.setItem('s0-seeded','1');sessionStorage.setItem('devwisp.pane-layout',JSON.stringify({openPaneIndexes:multiPane?[0,1]:[0],selectedPaneIndex:0,threadIdsByPane:{0:'annotation-alpha',...(multiPane?{1:'annotation-beta'}:{})},enginesByPane:{0:'codex',1:'codex'},panes:multiPane?[{kind:'chat',index:0},{kind:'chat',index:1}]:[{kind:'chat',index:0}],selectedWorkspacePane:'chat:0'}))}
    },{multiPane})
    await context.routeWebSocket('**/api/v1/codex/ws*',socket=>socket.onMessage(raw=>{if(JSON.parse(String(raw)).type==='codex.client.hello')socket.send(JSON.stringify({type:'connection',available:true,connected:true,workspace:project,threadSubscriptions:true}))}))
    const page=await context.newPage();activePage=page;page.setDefaultTimeout(15000)
    page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>requests.push({url:request.url(),method:request.method()}))
    await page.goto(lan?url.replace('127.0.0.1','workbench-qa.test'):url)
    await page.evaluate(()=>{document.title='DevWisp S0 QA'})
    await input(page).waitFor()
    if(!holdTarget)await page.getByRole('button',{name:'暂存',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'开发工具',exact:true}).count(),0)
    assert.equal(await page.locator('#workbench-tools-dialog').count(),0)
    return {page,context,releaseTarget}
  }
  async function checkTerminal(page){
    const trigger=page.locator('.remote-chat__header').getByRole('button',{name:'打开本机终端',exact:true})
    assert.equal(await trigger.count(),1)
    await trigger.click()
    const terminal=page.getByRole('dialog',{name:'本机终端',exact:true})
    await terminal.waitFor()
    assert.equal(await page.locator('.terminal-open-button').getAttribute('aria-expanded'),'true')
    await terminal.getByRole('button',{name:'关闭本机终端',exact:true}).click()
    await terminal.waitFor({state:'hidden'})
    await trigger.waitFor()
  }
  {
    const {page,context}=await pageFor()
    results.push('Standalone tools button and dialog are removed')
    await checkTerminal(page)
    results.push('Single chat: terminal header button opens and closes its dialog')
    await input(page).fill('Existing source draft')
    await page.getByRole('button',{name:'暂存',exact:true}).click()
    await page.getByRole('status').filter({hasText:'暂存成功'}).waitFor();assert.equal(await input(page).inputValue(),'')
    const stashed=await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('devwisp-saved-drafts',1)
      request.onerror=()=>reject(request.error)
      request.onsuccess=()=>{const db=request.result;const read=db.transaction('items').objectStore('items').getAll();read.onsuccess=()=>{resolve(read.result);db.close()};read.onerror=()=>{reject(read.error);db.close()}}
    }))
    assert(stashed.some(item=>item.payload.text==='Existing source draft'))
    await input(page).fill('Working draft after stash')
    await page.reload();await input(page).waitFor();await until(async()=>await input(page).inputValue()==='Working draft after stash','durable working draft')
    results.push('Real production provider: stash persists in IndexedDB; working draft survives reload')
    const indexResponse=await page.request.post(endpoints.api+'/api/v1/workbench/index',{headers:{Authorization:'Bearer s0-test'},data:{}})
    assert.equal(indexResponse.status(),200)
    await until(async()=>{const response=await page.request.get(endpoints.api+'/api/v1/workbench/index',{headers:{Authorization:'Bearer s0-test'}});return (await response.json()).state==='complete'},'fixture search index ready')
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox',{name:'搜索对话、消息、文件或操作',exact:true}).fill('开发工具')
    await page.getByText('没有找到匹配项',{exact:true}).waitFor()
    assert.equal(await page.getByRole('option').filter({hasText:'Development tools'}).count(),0)
    await page.getByRole('combobox',{name:'搜索对话、消息、文件或操作',exact:true}).fill('after')
    await page.getByRole('option').filter({hasText:'feature.ts'}).first().click()
    await page.locator('.workspace-file-preview__line.workbench-file-hit[data-file-line="1"]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.workspace-file-preview__line.workbench-file-hit').waitFor({state:'detached'})
    results.push('Real workspace search with content revision → exact preview line')
    const readsBefore=requests.filter(request=>request.method==='GET'&&/\/threads\/native-long(?:\?|$)/.test(request.url)).length
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox',{name:'搜索对话、消息、文件或操作',exact:true}).fill('unique S0 needle')
    await page.getByRole('option').filter({hasText:'unique S0 needle'}).click()
    await page.locator('article[data-message-id="long-answer-50"].workbench-message-hit').waitFor()
    await page.getByRole('status').filter({hasText:'正在查看搜索附近'}).waitFor()
    assert.equal(await page.locator('article[data-message-id]').count()<=41,true)
    assert.equal(requests.filter(request=>request.method==='GET'&&/\/threads\/native-long(?:\?|$)/.test(request.url)).length,readsBefore)
    results.push('Authoritative text index → bounded source window → virtualized DOM reveal, no full-history GET')
    await context.close()
  }
  {
    const {page,context}=await pageFor()
    await input(page).fill('Original annotation draft')
    await page.locator('article[data-message-id="alpha-original"] .image-preview-button').click()
    await page.getByRole('button',{name:'标注',exact:true}).click()
    const surface=await page.locator('.image-annotation__surface').boundingBox()
    await page.mouse.move(surface.x+surface.width*.15,surface.y+surface.height*.15);await page.mouse.down();await page.mouse.move(surface.x+surface.width*.5,surface.y+surface.height*.5,{steps:4});await page.mouse.up()
    await page.evaluate(()=>{
      const original=HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob=function(callback,...args){original.call(this,blob=>{window.s0Release=()=>callback(blob)},...args)}
    })
    await page.getByRole('button',{name:'保存标注',exact:true}).click()
    await page.waitForFunction(()=>window.s0Release)
    // Native notification/API navigation while real export bytes are still pending.
    await page.evaluate(()=>window.DevWispOpenThread('annotation-beta'))
    await until(async()=> (await page.locator('.remote-pane-slot').innerText()).includes('beta source'),'source switched')
    await page.evaluate(()=>window.s0Release())
    await page.locator('.image-annotation').waitFor({state:'detached'})
    assert.equal(await page.locator('.composer-images img').count(),0)
    await input(page).fill('Other target retained')
    await page.evaluate(()=>window.DevWispOpenThread('annotation-alpha'))
    await page.locator('.composer-images img').waitFor()
    assert.equal(await input(page).inputValue(),'Original annotation draft')
    await page.evaluate(()=>window.DevWispOpenThread('annotation-beta'))
    await until(async()=>await input(page).inputValue()==='Other target retained','other source draft restored')
    results.push('Late real annotation export writes to its inactive original draft, preserving the other target')
    await page.reload();await input(page).waitFor()
    await until(async()=>await input(page).inputValue()==='Other target retained','inactive append survives reload')
    const other=await context.newPage()
    other.on('pageerror',error=>errors.push(error.message))
    await other.goto(url);await input(other).waitFor()
    await other.getByRole('button',{name:'暂存',exact:true}).waitFor()
    await input(other).fill('Second independent tab')
    await input(page).fill('First independent tab')
    await other.reload();await input(other).waitFor();await until(async()=>await input(other).inputValue()==='Second independent tab','second independent persisted')
    await page.reload();await input(page).waitFor();await until(async()=>await input(page).inputValue()==='First independent tab','first independent persisted')
    results.push('Two actual App tabs retain separate complete working drafts through interleaved refresh')
    await context.close()
  }
  {
    const {page,context}=await pageFor(390,true)
    assert.equal(await page.evaluate(()=>isSecureContext),false)
    await checkTerminal(page)
    results.push('390px single chat: terminal header button opens and closes its dialog')
    await input(page).fill('LAN draft stays')
    await page.locator('article[data-message-id="alpha-original"] .image-preview-button').click()
    await page.getByRole('button',{name:'标注',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'开发工具',exact:true}).count(),0)
    results.push('390px HTTP: image preview and annotation entry remain available without tools')
    await context.close()
  }
  {
    const {page,context}=await pageFor(1440,false,{multiPane:true})
    assert.equal(await page.locator('.workbench-tools-trigger').count(),0)
    await page.getByRole('button',{name:'展开文件树侧栏',exact:true}).waitFor()
    await page.getByRole('button',{name:'打开本机终端',exact:true}).first().click()
    await page.getByRole('dialog',{name:/终端/}).waitFor()
    results.push('Concurrent: tools entry removed, file and terminal entries retained')
    await context.close()
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:results,pageErrors:errors},null,2))
} catch(error){
  if(activePage&&!activePage.isClosed())console.error({body:(await activePage.locator('body').innerText()).slice(-6000),alerts:await activePage.getByRole('alert').allTextContents(),pageErrors:errors})
  throw error
} finally {
  await browser?.close();await vite?.close();await api?.close()
  if(service?.exitCode===null){service.kill('SIGTERM');await until(()=>service.exitCode!==null||service.signalCode!==null,'fixture exit').catch(()=>service.kill('SIGKILL'))}
  await rm(temp,{recursive:true,force:true})
}
