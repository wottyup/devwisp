import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-directory-browser-'))
let browser, server, currentPage
const errors = []
try {
  await symlink(join(repo, 'src'), join(qa, 'src'), 'dir')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  await writeFile(join(qa, 'qa.tsx'), `
import React, {useState, useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {DevWispPage} from './src/components/DevWispPage'
import {devwispClient} from './src/lib/devwispClient'
import {readThemePreferences} from './src/lib/themePreferences'
import './src/styles.css'
document.documentElement.style.setProperty('--app-viewport-height','100dvh')
function App() {
  const [tasks,setTasks] = useState(window.initialTasks), [id,setId] = useState(null)
  const [theme,setTheme] = useState({...readThemePreferences(),theme:'warm'})
  const refresh = async () => setTasks((await devwispClient.collaborationTasks('qa')).tasks)
  window.selectGroup = setId; window.refreshApp = refresh; window.activeGroup = id
  useEffect(() => { void refresh() },[])
  return <div className="app-root"><DevWispPage token="qa" visible collaborationTasks={tasks}
    collaboration={{visible:id!==null,selectedId:id,onSelect:setId,onRefresh:refresh,onDissolved:()=>{},onOpenChat:()=>setId(null),listError:''}}
    onOpenCollaboration={setId} onUnauthorized={()=>{}} onUnpair={()=>{}}
    themePreferences={theme} onThemePreferencesChange={setTheme}/></div>
}
createRoot(document.getElementById('root')).render(<App />)
`)
  server = await createServer({configFile:false,root:qa,cacheDir:join(qa,'.vite'),plugins:[react()],
    optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','lucide-react','js-tiktoken/lite','js-tiktoken/ranks/o200k_base']},
    server:{host:'127.0.0.1',port:0,fs:{allow:[qa,repo,dirname(repo)]}}})
  await server.listen()
  browser = await chromium.launch({headless:true,args:['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? {executablePath:process.env.DEVWISP_CHROMIUM_EXECUTABLE} : {})})
  const scenarios = [], writes = []
  for (const width of [1280,390]) {
    const sample = id => ({id,title:id+' 群聊',kind:'group',status:'idle',cwd:'/qa',goal:'',phase:'',round:0,maxRounds:1,
      createdAt:'2026-11-24T00:00:00Z',updatedAt:'2026-11-24T00:00:00Z',run:null,
      members:{c:{name:'Codex 1',engine:'codex',model:'',threadId:'native-'+id}},
      events:[{id:1,role:'human',text:'保留原来的群消息',createdAt:'2026-11-24T00:00:00Z'}]})
    const tasks = {alpha:sample('alpha'),beta:sample('beta')}
    let singleCwd = '/qa', rejectNext = false, hold = null, release = null
    const page = await browser.newPage({viewport:{width,height:900}})
    currentPage = page
    page.setDefaultTimeout(20000)
    page.on('pageerror',error=>errors.push(error.message))
    await page.addInitScript(initialTasks=>{window.initialTasks=initialTasks},Object.values(tasks))
    await page.routeWebSocket('**',socket=>socket.onMessage(raw=>{
      const message=JSON.parse(String(raw))
      if(message.type==='codex.client.hello')socket.send(JSON.stringify({type:'connection',connected:true,available:true,workspace:'/qa'}))
      if(message.type==='ping')socket.send(JSON.stringify({type:'pong',id:message.id}))
    }))
    await page.route('**/api/**',async route=>{
      const request=route.request(),url=new URL(request.url()),path=decodeURIComponent(url.pathname)
      if (request.method()!=='GET') writes.push({path,payload:request.postDataJSON()})
      if (path.includes('/collaboration/groups/') && path.endsWith('/workspace')) {
        if (hold) await hold
        if (rejectNext) {rejectNext=false;return route.fulfill({status:409,json:{detail:'本轮已有开发成果，不能迁移目录'}})}
        const id=path.split('/groups/')[1].split('/')[0]
        tasks[id]={...tasks[id],cwd:request.postDataJSON().cwd}
        return route.fulfill({json:tasks[id]})
      }
      if (path.endsWith('/threads/single/workspace')) {
        singleCwd=request.postDataJSON().cwd
        return route.fulfill({json:{thread_id:'single',cwd:singleCwd}})
      }
      let response={}
      if (path.endsWith('/collaboration/tasks')) response={tasks:Object.values(tasks)}
      else if (path.includes('/collaboration/tasks/')) response=tasks[path.split('/tasks/')[1]]
      else if (path.endsWith('/threads')) response=[{id:'single',name:'单聊对照',cwd:singleCwd,model:'qa',createdAt:1,updatedAt:2}]
      else if (path.includes('/threads/') && !path.endsWith('/queue')) response={id:path.split('/threads/')[1],cwd:singleCwd,messages:[],turns:[]}
      else if (path.endsWith('/models')) response=[]
      else if (path.endsWith('/pins')) response={thread_ids:[]}
      else if (path.includes('/queue/')) response={queue:[]}
      else if (path.endsWith('/codex/status')) response={workspace:'/qa',connected:true,ready:true,model:'qa',approvalPolicy:'on-request'}
      else if (path.endsWith('/workspace/tree')) {
        const cwd=url.searchParams.get('cwd')||'/qa',name=cwd==='/qa'?'project':'nested'
        response={cwd,path:'',entries:[{name,path:name,kind:'directory'}],total:1,hasMore:false}
      }
      else if (path.endsWith('/usage/local')) response={totals:{totalTokens:0},turns:[],engines:[],models:[],daily:[],modelOptions:[]}
      else if (path.includes('/claude/status')) response={available:true}
      await route.fulfill({json:response})
    })
    await page.goto(server.resolvedUrls.local[0]+'qa.html')
    if(width<700) await page.locator('.menu-button:visible').first().click()
    await page.locator('.thread-row').filter({hasText:'alpha 群聊'}).click()
    await page.locator('[data-group-event-id="1"]').waitFor()
    const draft=page.locator('.shared-chat-composer-content:not([hidden]) textarea').first()
    await draft.fill('保留群草稿')
    if (width<700) await page.getByRole('button',{name:'打开文件树',exact:true}).click()
    const root=page.getByRole('textbox',{name:'服务端目录路径',exact:true})
    const directory=page.locator('.workspace-explorer__entry--directory')
    await directory.filter({hasText:'project'}).click({button:'right'})
    const menu=page.getByRole('menuitem',{name:/绑定当前聊天到此目录/})
    await menu.click()
    await page.waitForFunction(()=>document.querySelector('[aria-label="服务端目录路径"]').value==='/qa/project')
    assert.equal(tasks.alpha.id,'alpha');assert.equal(tasks.alpha.members.c.threadId,'native-alpha')
    assert.equal(tasks.beta.cwd,'/qa');assert.equal(await draft.inputValue(),'保留群草稿')
    scenarios.push(width+': directory menu binds the original group and retains members and draft')
    await page.reload()
    if(width<700) await page.locator('.menu-button:visible').first().click()
    await page.locator('.thread-row').filter({hasText:'alpha 群聊'}).click()
    await page.waitForFunction(()=>document.querySelector('[aria-label="服务端目录路径"]').value==='/qa/project')
    if (width<700) await page.getByRole('button',{name:'打开文件树',exact:true}).click()
    scenarios.push(width+': a fresh page reads the persisted group directory')

    tasks.beta.status='running';await page.evaluate(()=>window.refreshApp())
    await page.evaluate(()=>window.selectGroup('beta'))
    await directory.filter({hasText:'project'}).click({button:'right'})
    assert.equal(await menu.isDisabled(),true)
    assert.match(await menu.getAttribute('title'),/暂停并确认成员停止/)
    await page.keyboard.press('Escape')
    scenarios.push(width+': running group keeps a visible disabled menu with its reason')

    tasks.beta.status='idle';await page.evaluate(()=>window.refreshApp())
    rejectNext=true
    await directory.filter({hasText:'project'}).click({button:'right'});await menu.click()
    await page.getByRole('alert').filter({hasText:'本轮已有开发成果，不能迁移目录'}).waitFor()
    assert.equal(await root.inputValue(),'/qa')
    scenarios.push(width+': rejected migration shows the server reason and preserves the directory')

    await page.evaluate(()=>window.selectGroup('alpha'))
    hold=new Promise(resolve=>{release=resolve})
    const sending=page.waitForRequest(request=>request.url().endsWith('/groups/alpha/workspace')&&request.method()==='PUT')
    await directory.filter({hasText:'nested'}).click({button:'right'});await menu.click()
    await sending
    await page.evaluate(()=>window.selectGroup('beta'))
    const refreshed=page.waitForResponse(response=>response.url().includes('/collaboration/tasks')&&response.request().method()==='GET')
    release();hold=null
    await refreshed
    assert.equal(await root.inputValue(),'/qa')
    assert.equal(tasks.alpha.cwd,'/qa/project/nested');assert.equal(tasks.beta.cwd,'/qa')
    scenarios.push(width+': delayed binding remains owned by the clicked group after switching groups')
    if (width===1280) {
      await page.locator('.thread-row').filter({hasText:'单聊对照'}).click()
      await page.waitForFunction(()=>window.activeGroup===null)
      await directory.filter({hasText:'project'}).click({button:'right'})
      await menu.click()
      await page.waitForFunction(()=>document.querySelector('[aria-label="服务端目录路径"]').value==='/qa/project')
      assert.equal(writes.filter(write=>write.path.endsWith('/workspace')).at(-1).path,'/api/v1/codex/threads/single/workspace')
      scenarios.push('single chat still uses its existing workspace binding endpoint')
    }
    await page.close()
  }
  assert.deepEqual(errors,[])
  assert(!writes.some(write=>/\/turns|\/queue\//.test(write.path)),'Directory binding must not submit model or queue requests')
  console.log(JSON.stringify({passed:true,scenarios}))
} catch (error) {
  console.error(JSON.stringify({errors,body:await currentPage?.locator('body').innerText().then(text=>text.slice(0,2400)).catch(()=>null)}))
  throw error
} finally {
  await browser?.close();await server?.close();await rm(qa,{recursive:true,force:true})
}
