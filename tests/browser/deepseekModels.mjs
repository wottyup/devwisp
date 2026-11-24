import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const dist = resolve(process.env.DEVWISP_BROWSER_DIST || 'dist')
const report = process.env.DEVWISP_BROWSER_REPORT_DIR
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2' }
const server = createServer(async (req, res) => {
  try {
    let file = resolve(dist, '.' + new URL(req.url, 'http://localhost').pathname)
    if (!file.startsWith(dist + '/') && file !== dist) throw Error('path')
    if (!(await stat(file).catch(() => null))?.isFile()) file = resolve(dist, 'index.html')
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(await readFile(file))
  } catch { res.statusCode = 404; res.end() }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const url = `http://127.0.0.1:${server.address().port}`
const scenarios = [], errors = []
if(report)await mkdir(report,{recursive:true})
let browser
try {
  browser = await chromium.launch({ headless:true, args:['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? {executablePath:process.env.DEVWISP_CHROMIUM_EXECUTABLE} : {}) })
  for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
    const page = await browser.newPage({viewport}); page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    const original = { model:'legacy-model', displayName:'Legacy' }
    let active = {available:true,hasApiKey:true,model:original.model,models:[original],baseUrl:'https://gateway.example/v1',protocol:'chat',home:'/qa',profile:'sdk',agentPresets:['standard','ptc','minimal','cordis'],reasoningEffortsByModel:{'legacy-model':['default','high']}}
    let profile = {id:'local',name:'QA connection',model:original.model,models:[original],baseUrl:active.baseUrl,protocol:'chat',hasKey:true}
    let revision = 1, modified = false
    const config = () => ({...active,profilesRevision:String(revision),activeProfileId:'local',activeProfileModified:modified,profiles:[profile]})
    const writes = [], tests = []
    await page.addInitScript(() => {
      localStorage.setItem('devwisp-token','qa')
      localStorage.setItem('devwisp-ui-language','zh-CN')
      localStorage.setItem('devwisp.settings-active-section.v1','deepseek-config')
      localStorage.setItem('devwisp.theme-preferences',JSON.stringify({theme:'warm'}))
    })
    await page.routeWebSocket('**', ws => ws.onMessage(raw => {
      const m=JSON.parse(String(raw))
      if(m.type==='codex.client.hello')ws.send(JSON.stringify({type:'connection',connected:true,available:true,workspace:'/qa'}))
      if(m.type==='ping')ws.send(JSON.stringify({type:'pong',id:m.id}))
    }))
    await page.route('**/api/**', async route => {
      const request=route.request(), path=new URL(request.url()).pathname, method=request.method()
      let response={}
      if(path.endsWith('/deepseek/profiles')) {
        if(method==='POST') {
          const draft=request.postDataJSON(); writes.push(draft); revision++
          profile={...profile,model:draft.model,models:draft.models.map(e=>({...e,displayName:e.displayName.trim()||e.model})),name:draft.name}
          modified=true
          if(draft.apply) { active={...active,model:profile.model,models:profile.models};modified=false }
          response={profileId:'local',applied:draft.apply,config:config()}
        } else response=config()
      } else if(path.endsWith('/deepseek/status'))response=active
      else if(path.endsWith('/deepseek/test')) {const d=request.postDataJSON();tests.push(d);response={ok:true,results:d.models.map(e=>({model:e.model,ok:true,latencyMs:20,message:'连接成功，模型已返回回复。'}))}}
      else if(path.endsWith('/deepseek/runtime'))response={installed:true,checked:true,busy:false}
      else if(path.endsWith('/collaboration/tasks'))response={tasks:[]}
      else if(path.endsWith('/threads')&&method==='POST')response={id:'deepseek:qa',engine:'deepseek-harness',cwd:'/qa',turns:[],status:{type:'idle'}}
      else if(path.endsWith('/resume')||path.endsWith('/threads/deepseek:qa'))response={id:'deepseek:qa',engine:'deepseek-harness',cwd:'/qa',turns:[],status:{type:'idle'}}
      else if(path.endsWith('/threads')||path.endsWith('/models'))response=[]
      else if(path.endsWith('/pins'))response={thread_ids:[]}
      else if(path.includes('/queue/'))response={queue:[]}
      else if(path.endsWith('/codex/status'))response={available:true,connected:true,ready:true,workspace:'/qa',model:'qa-model',approvalPolicy:'on-request'}
      else if(path.endsWith('/claude/status'))response={available:true}
      else if(path.endsWith('/translation/config'))response={providers:{}}
      else if(path.endsWith('/workspace/tree'))response={cwd:'/qa',path:'',entries:[],total:0,hasMore:false}
      else if(path.endsWith('/usage/local'))response={totals:{totalTokens:0},turns:[],engines:[],models:[],daily:[],modelOptions:[]}
      else if(path.endsWith('/mcp/approvals'))response={approvals:[]}
      else if(path.includes('/translated-inputs'))response={messages:[]}
      else if(path.endsWith('/questions'))response={requests:[]}
      return route.fulfill({json:response})
    })
    await page.goto(url+'/?panel=settings')
    await page.getByRole('button',{name:'返回对话',exact:true}).waitFor()
    const settings=page.getByRole('region',{name:'DeepSeek Harness',exact:true})
    if(!await settings.isVisible()) {
      if(viewport.width<700)await page.getByRole('button',{name:'打开对话列表',exact:true}).click()
      await page.getByRole('link',{name:'设置',exact:true}).click()
    }
    await settings.getByRole('textbox',{name:'模型 1 实际请求模型',exact:true}).waitFor()
    assert(await settings.getByRole('button',{name:'删除模型 1',exact:true}).isDisabled())
    await settings.getByRole('button',{name:'添加模型',exact:true}).click()
    await settings.getByRole('textbox',{name:'模型 2 实际请求模型',exact:true}).fill('fast-model')
    await settings.getByRole('textbox',{name:'模型 2 显示名称',exact:true}).fill('快速模型')
    await settings.getByRole('button',{name:'添加模型',exact:true}).click()
    await settings.getByRole('textbox',{name:'模型 3 实际请求模型',exact:true}).fill('smart-model')
    await settings.getByRole('textbox',{name:'模型 3 显示名称',exact:true}).fill('深度模型')
    await settings.getByRole('radio',{name:'设为默认模型：深度模型',exact:true}).check()
    await settings.getByRole('button',{name:'删除模型 1',exact:true}).click()
    await settings.getByRole('button',{name:'删除模型 2',exact:true}).click()
    assert(await settings.getByRole('radio',{name:'设为默认模型：快速模型',exact:true}).isChecked())
    assert(await settings.getByRole('button',{name:'删除模型 1',exact:true}).isDisabled())
    await settings.getByRole('button',{name:'添加模型',exact:true}).click()
    await settings.getByRole('textbox',{name:'模型 2 实际请求模型',exact:true}).fill('smart-model')
    await settings.getByRole('textbox',{name:'模型 2 显示名称',exact:true}).fill('深度模型')
    await settings.getByRole('radio',{name:'设为默认模型：深度模型',exact:true}).check()
    await settings.getByRole('button',{name:'测试连通性',exact:true}).click()
    await settings.getByText('连通性测试通过',{exact:true}).waitFor()
    assert.deepEqual(tests[0].models.map(e=>e.model),['fast-model','smart-model']);assert.equal(tests[0].model,'smart-model')
    assert.equal(writes.length,0)
    await settings.getByRole('button',{name:'保存配置',exact:true}).click()
    await settings.getByText('配置已保存，可随时选择并应用。',{exact:true}).waitFor()
    assert.equal(active.model,'legacy-model'); assert(modified)
    await settings.getByRole('button',{name:'保存并应用',exact:true}).click()
    await settings.getByText('已保存，下一次发送时生效。',{exact:true}).waitFor()
    assert.equal(active.model,'smart-model');assert.equal(writes.at(-1).apiKey,'')
    await settings.getByRole('button',{name:'重新读取',exact:true}).click()
    await settings.getByRole('textbox',{name:'模型 2 显示名称',exact:true}).waitFor()
    assert.equal(await settings.getByRole('textbox',{name:'模型 2 显示名称',exact:true}).inputValue(),'深度模型')
    assert(await settings.getByRole('radio',{name:'设为默认模型：深度模型',exact:true}).isChecked())
    assert.equal(await settings.locator('input[type=password]').inputValue(),'')
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    for(const row of await settings.locator('.deepseek-model-row').all()) {
      const layout=await row.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,columns:getComputedStyle(e).gridTemplateColumns,children:[...e.children].map(c=>({tag:c.tagName,width:c.getBoundingClientRect().width,minWidth:getComputedStyle(c).minWidth,grid:getComputedStyle(c).gridColumn}))}))
      if(layout.scroll>layout.width+1) { if(report)await page.screenshot({path:resolve(report,'overflow.png')});console.log('row overflow',viewport,layout) }
      assert(layout.scroll<=layout.width+1)
    }
    if(report) {await mkdir(report,{recursive:true});await page.screenshot({path:resolve(report,`${viewport.width}-settings.png`)})}
    await page.getByRole('button',{name:'返回对话',exact:true}).click()
    await page.getByRole('button',{name:'切换到 DeepSeek Harness 聊天',exact:true}).click()
    if(viewport.width<700)await page.getByRole('button',{name:'打开对话设置',exact:true}).click()
    const modelButton=page.getByRole('button',{name:/^模型，当前值：/})
    await modelButton.click()
    const options=page.getByRole('listbox',{name:'模型',exact:true})
    await options.getByRole('option',{name:'快速模型',exact:true}).waitFor()
    await options.getByRole('option',{name:'深度模型',exact:true}).waitFor()
    assert.equal(await options.getByRole('option').count(),2)
    await options.getByRole('option',{name:'快速模型',exact:true}).click()
    assert.match(await modelButton.getAttribute('aria-label'),/快速模型/)
    scenarios.push(`${viewport.width}px: add, label, default, remove, test all, save versus apply, reread, private key, responsive layout, real chat selector`)
    await page.close()
  }
  assert.deepEqual(errors,[])
  if(report)await writeFile(resolve(report,'browser-report.json'),JSON.stringify({passed:true,scenarios,errors},null,2))
  console.log(JSON.stringify({passed:true,scenarios,errors}))
} catch (error) {
  const page=browser?.contexts()[0]?.pages()[0]
  console.error(JSON.stringify({errors,body:await page?.locator('body').innerText()}))
  if(report&&page)await page.screenshot({path:resolve(report,'failure.png')})
  throw error
} finally { await browser?.close(); await new Promise(done=>server.close(done)) }
