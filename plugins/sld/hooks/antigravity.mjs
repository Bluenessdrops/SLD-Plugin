// [AGY-ONLY / Antigravity 专用] Google Antigravity lifecycle adapter. Zero impact on other platforms.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {hook,designCall} from '../skills/sld/scripts/sld.mjs'
import {home} from '../skills/sld/scripts/source.mjs'
import {languageOf} from '../skills/sld/scripts/locale.mjs'

const key=x=>createHash('sha256').update(String(x)).digest('hex').slice(0,32)
const readTool=/^(?:read_file|view_file)$/i
const pngMagic=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])
const curlCmd=process.platform==='win32'?'curl.exe':'curl'

function normalizePrompt(prompt){
  return String(prompt||'').replace(/@\[(?:plugin|skill):sld\](?=\s|$|[，。:：,.])/ig,'/sld')
}
function normalizeToolName(name){
  return typeof name==='string'&&/^mcp_tool$/i.test(name)?'call_mcp_tool':name
}
function object(value){
  if(typeof value==='string'){
    try{value=JSON.parse(value)}catch{return {}}
  }
  return value&&typeof value==='object'&&!Array.isArray(value)?value:{}
}
function injectMessage(message){
  return message?{injectSteps:[{systemMessage:{systemMessage:message}}]}:{}
}
function pushNotice(state,message){
  if(typeof message==='string'&&message.trim())state.notices.push(message.trim())
}
function isReadOnly(call){
  const name=(call.tool_name||'').toLowerCase()
  if(/get_screenshot$|get_(?:metadata|design_context|variable_defs|figjam)$/.test(name))return true
  if(/use_figma$/.test(name)&&/^\[SLD:read\]/i.test(call.tool_input?.description||''))return true
  return false
}
function needsPayload(call){
  const name=(call.tool_name||'').toLowerCase()
  const input=call.tool_input||{}
  if(/create_new_file$/.test(name))return true
  if(/generate_diagram$/.test(name)&&!input.fileKey)return true
  if(/get_screenshot$/.test(name))return true
  if(/use_figma$/.test(name)&&/^\[SLD:trial\]/i.test(input.description||''))return true
  if(/use_figma$/.test(name)&&/^\[SLD:read\]/i.test(input.description||'')&&/\bcollect\s*\(\s*figma\s*,\s*root\s*,\s*stamp\s*\)/.test(input.code||''))return true
  return false
}

function reviewerMarkerFile(env){
  return path.join(home(env),'clients','agy-hooks','reviewer-turns.json')
}
function loadReviewerTurns(env,now=Date.now()){
  const file=reviewerMarkerFile(env)
  try{
    if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())return {}
    const raw=JSON.parse(fs.readFileSync(file,'utf8'))
    const kept={}
    if(raw&&typeof raw==='object'&&!Array.isArray(raw)){
      for(const [k,ts] of Object.entries(raw)){
        if(/^[a-f0-9]{32}$/.test(k)&&Number.isFinite(ts)&&now-ts<=300000)kept[k]=ts
      }
    }
    return kept
  }catch{
    return {}
  }
}
function markReviewerPrompt(env,rawPrompt,now=Date.now()){
  const file=reviewerMarkerFile(env)
  const kept=loadReviewerTurns(env,now)
  kept[key(normalizePrompt(rawPrompt))]=now
  try{
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
    fs.writeFileSync(file,JSON.stringify(kept)+'\n',{mode:0o600})
  }catch{}
}
function isReviewerSession(event,prompt,env){
  if(/^\s*\[SLD[-_ ]?REVIEWER\]/i.test(prompt))return true
  if(env.ANTIGRAVITY_ROOT_CONVERSATION_ID&&event.conversationId&&env.ANTIGRAVITY_ROOT_CONVERSATION_ID!==event.conversationId&&
    /sld-reviewer|独立只读验收|独立盲评|核验铁律/i.test(prompt))return true
  const turns=loadReviewerTurns(env)
  return Boolean(prompt&&turns[key(prompt)])
}
function agyDesignCall(name,args){
  if(typeof name==='string'&&/^invoke_subagent$/i.test(name)){
    const a=object(args)
    const type=String(a.TypeName??a.typeName??a.subagent_type??'').trim()
    if(/^image[-_]generator$/i.test(type))return {tool_name:'image_gen',tool_input:{prompt:String(a.Prompt??a.prompt??'')}}
    return null
  }
  return designCall(normalizeToolName(name),args)
}
function agyRuntime(event,prompt,env){
  const rt={...event}
  if(!languageOf(rt)){
    if(env.SLD_LOCALE)rt.uiLocale=env.SLD_LOCALE
    else if(/[\u4e00-\u9fff]/.test(prompt))rt.chat='zh-CN'
    else{
      const stripped=prompt.replace(/@\[(?:plugin|skill):sld\]|[@/$](?:sld:)?sld\b/ig,' ').replace(/\b(?:upd|update|help|prd|design|des|rev|review|res|resume|hf|handoff|arc|archive)\b/ig,' ')
      if(/[a-z]{3,}/i.test(stripped))rt.chat='en'
      else{
        const envLang=languageOf(env.LANG||env.LC_ALL)
        if(envLang==='zh-CN')rt.chat='zh-CN'
        else if(!env.LANG&&!env.LC_ALL){
          try{if(/^zh/i.test(Intl.DateTimeFormat().resolvedOptions().locale||''))rt.chat='zh-CN'}catch{}
        }
      }
    }
  }
  const rawModel=event.model?.id??event.model_id??event.modelId??event.modelName??event.model
  if(typeof rawModel==='string'){
    const t=rawModel.trim()
    const gem=/^Gemini\s+(?:\d+\s+)?(Neon|Carbon|Helium|Hydrogen)(?:\s*\((Low|Medium|High|XHigh|Extra)\))?$/i.exec(t)
    const orch=/^Orchestrator(?:\s*\((Neon|Carbon)\))?$/i.exec(t)
    if(gem){
      rt.model='gemini-'+gem[1].toLowerCase()
      delete rt.modelName
      delete rt.model_id
      delete rt.modelId
      if(!rt.model_provider&&!rt.modelProvider&&!rt.provider)rt.provider='google'
      if(gem[2]&&!rt.reasoning_effort&&!rt.reasoningEffort&&!rt.effort)
        rt.effort=gem[2].toLowerCase()==='extra'?'xhigh':gem[2].toLowerCase()
    }else if(orch){
      rt.model='gemini-orchestrator'+(orch[1]?'-'+orch[1].toLowerCase():'')
      delete rt.modelName
      delete rt.model_id
      delete rt.modelId
      if(!rt.model_provider&&!rt.modelProvider&&!rt.provider)rt.provider='google'
    }else if(/^auto$/i.test(t)){
      rt.model='auto'
      delete rt.modelName
      delete rt.model_id
      delete rt.modelId
    }
  }
  if(!rt.originator&&!rt.application){
    const hint=String(event.artifactDirectoryPath||event.transcriptPath||env.ANTIGRAVITY_APP_DATA_DIR||'')
    if(/antigravity-cli/i.test(hint))rt.application='antigravity_cli'
    else if(/antigravity-ide/i.test(hint))rt.application='antigravity_ide'
    else if(/antigravity/i.test(hint))rt.application='Antigravity App'
  }
  if(!rt.client_version&&!rt.clientVersion&&typeof env.ANTIGRAVITY_LS_VERSION==='string'&&env.ANTIGRAVITY_LS_VERSION.trim()){
    rt.clientVersion=env.ANTIGRAVITY_LS_VERSION.trim().replace(/^hub-/i,'')
  }
  return rt
}

function stateFile(event,env){
  const {conversationId,artifactDirectoryPath}=event
  if(typeof artifactDirectoryPath==='string'&&path.isAbsolute(artifactDirectoryPath))
    return path.join(artifactDirectoryPath,'scratch','.sld-agy-hook.json')
  return path.join(home(env),'clients','agy-hooks',key(conversationId)+'.json')
}
function loadAgyState(file){
  try{
    if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())return {notices:[],deferred:[],screenshots:[]}
    const raw=JSON.parse(fs.readFileSync(file,'utf8'))
    return {
      notices:Array.isArray(raw.notices)?raw.notices:[],
      deferred:Array.isArray(raw.deferred)?raw.deferred:[],
      screenshots:Array.isArray(raw.screenshots)?raw.screenshots:[]
    }
  }catch{
    return {notices:[],deferred:[],screenshots:[]}
  }
}
function saveAgyState(file,state){
  const empty=!state.notices.length&&!state.deferred.length&&!state.screenshots.length
  if(empty){
    try{if(fs.existsSync(file))fs.rmSync(file,{force:true})}catch{}
    return
  }
  try{
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
    fs.writeFileSync(file,JSON.stringify(state)+'\n',{mode:0o600})
  }catch{}
}

function readRegularText(file){
  try{
    if(!fs.existsSync(file))return null
    const stat=fs.lstatSync(file)
    if(!stat.isFile()||stat.isSymbolicLink())return null
    return fs.readFileSync(file,'utf8')
  }catch{
    return null
  }
}
function stripTimestamps(text){
  return text.replace(/^Created At:[^\n]*\nCompleted At:[^\n]*\n/,'')
}
function readTranscriptStep(event){
  const {stepIdx,transcriptPath,artifactDirectoryPath}=event
  if(!Number.isInteger(stepIdx)||typeof transcriptPath!=='string'||!path.isAbsolute(transcriptPath))return null
  if(typeof artifactDirectoryPath==='string'&&path.isAbsolute(artifactDirectoryPath)){
    const stepFile=path.join(artifactDirectoryPath,'.system_generated','steps',String(stepIdx),'output.txt')
    const direct=readRegularText(stepFile)
    if(direct!==null)return {rawText:stripTimestamps(direct)}
  }
  const fullPath=path.join(path.dirname(transcriptPath),'transcript_full.jsonl')
  const source=readRegularText(fullPath)??readRegularText(transcriptPath)
  if(source===null)return null
  const lines=source.split('\n')
  for(let i=lines.length-1;i>=0;i--){
    const line=lines[i].trim()
    if(!line)continue
    let entry
    try{entry=JSON.parse(line)}catch{continue}
    if(entry?.step_index!==stepIdx)continue
    if(entry.status==='ERROR'||entry.error)return {isError:true}
    if(typeof entry.content!=='string')return {rawText:''}
    const stripped=stripTimestamps(entry.content)
    const overflow=/(?:^The output was large and was saved to:\s*|\bfull output in a file at\s+)(file:\/\/\/[^\r\n]+?)(?:\.(?=\s|$))?(?:\s*$|\r?\n)/i.exec(stripped.trim())
    if(overflow){
      let target
      try{target=path.resolve(fileURLToPath(overflow[1].trim().replace(/ /g,'%20')))}catch{return {isError:true}}
      const boundary=typeof artifactDirectoryPath==='string'&&path.isAbsolute(artifactDirectoryPath)
        ?path.resolve(artifactDirectoryPath)+path.sep
        :path.resolve(path.dirname(transcriptPath),'..')+path.sep
      const inside=process.platform==='win32'
        ?target.toLowerCase().startsWith(boundary.toLowerCase())
        :target.startsWith(boundary)
      if(inside){
        const extra=readRegularText(target)
        if(extra!==null)return {rawText:stripTimestamps(extra)}
      }
      return {isError:true}
    }
    return {rawText:stripped}
  }
  return null
}

function readPngDimensions(filePath){
  if(typeof filePath!=='string'||!filePath.trim())return null
  try{
    if(!fs.existsSync(filePath))return null
    const stat=fs.lstatSync(filePath)
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size<24)return null
    const fd=fs.openSync(filePath,'r')
    try{
      const buf=Buffer.alloc(24)
      const n=fs.readSync(fd,buf,0,24,0)
      if(n<24||!buf.subarray(0,8).equals(pngMagic)||buf.subarray(12,16).toString('ascii')!=='IHDR')return null
      const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20)
      return width>0&&height>0?{width,height}:null
    }finally{fs.closeSync(fd)}
  }catch{
    return null
  }
}

function extractImageMeta(raw){
  if(typeof raw!=='string'||!raw.includes('image_url'))return null
  const firstLine=raw.trim().split('\n')[0].trim()
  for(const candidate of [firstLine,raw.match(/\{[^{}]*"image_url"[^{}]*\}/)?.[0]]){
    if(!candidate)continue
    try{
      const parsed=JSON.parse(candidate)
      if(parsed&&typeof parsed.image_url==='string'&&parsed.image_url)return parsed
    }catch{}
  }
  return null
}

function handleResolvedTool(state,run,call,id,payload){
  if(payload?.isError){
    const outcome=run('PostToolUse',{...call,tool_use_id:id,tool_response:{isError:true}})
    pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
    return
  }
  if(/get_screenshot$/i.test(call.tool_name)){
    if(payload?.content?.some?.(c=>c.type==='image'&&typeof c.data==='string'&&c.data.length)){
      const outcome=run('PostToolUse',{...call,tool_use_id:id,tool_response:payload})
      pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
      return
    }
    const raw=typeof payload==='string'?payload:(payload?.rawText??payload?.content?.find?.(c=>c.type==='text')?.text??'')
    const meta=extractImageMeta(raw)
    if(meta){
      const nodeId=call.tool_input?.nodeId||''
      if(Number.isFinite(meta.width)&&Number.isFinite(meta.original_width)&&meta.original_width>1600&&(meta.width/meta.original_width)<0.5){
        const outcome=run('PostToolUse',{...call,tool_use_id:id,tool_response:{content:[{type:'text',text:'downscaled'}]}})
        pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
        const suggest=Math.min(65536,Math.ceil(meta.original_width*0.75))
        pushNotice(state,'SLD · [AGY 截图缩放过小] 节点 '+nodeId+' 原宽 '+meta.original_width+'px 被压缩至 '+meta.width+'px（缩放比 '+Math.round((meta.width/meta.original_width)*100)+'% < 50%），细节与裁字不可辨认。请针对具体单卡/单屏根节点或调高 maxDimension（建议 >= '+suggest+'）重新截图，'+curlCmd+' 下载 PNG 后用 read_file 查看。')
        return
      }
      state.screenshots=state.screenshots.filter(s=>(s.nodeId||'')!==nodeId)
      state.screenshots.push({
        call,tool_use_id:id,nodeId,
        width:Number.isFinite(meta.width)?meta.width:null,
        height:Number.isFinite(meta.height)?meta.height:null
      })
      const dims=Number.isFinite(meta.width)&&Number.isFinite(meta.height)?'（'+meta.width+'×'+meta.height+'）':''
      pushNotice(state,'SLD · [AGY 待真看图] 已获取节点 '+nodeId+' 截图链接'+dims+'。请先 '+curlCmd+' 下载 PNG 到 scratch 目录并调用 read_file 查看该 PNG，未读图前截图回执不会生效。')
      return
    }
    const outcome=run('PostToolUse',{...call,tool_use_id:id,tool_response:{content:[{type:'text',text:raw}]}})
    pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
    return
  }
  const tool_response=payload?.rawText!==undefined
    ?{content:[{type:'text',text:payload.rawText===''?'ok':payload.rawText}]}
    :payload
  const outcome=run('PostToolUse',{...call,tool_use_id:id,tool_response})
  pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
}

function flushDeferred(state,run){
  if(!state.deferred.length)return
  const pending=state.deferred
  state.deferred=[]
  for(const item of pending){
    const stepOut=readTranscriptStep(item)
    handleResolvedTool(state,run,item.call,item.tool_use_id,stepOut??{isError:true})
  }
}

function drainNotices(state){
  if(!state.notices.length)return null
  const msg=[...new Set(state.notices.filter(Boolean))].join('\n')
  state.notices=[]
  return msg||null
}

// Native hooks run from the plugin root. Use the event's workspace for task state.
export function antigravity(event,env=process.env){
  const {conversationId,cwd,hookEventName:kind}=event
  if(!conversationId||!cwd)return {}
  const prompt=normalizePrompt(event.lastUserInput)
  if(isReviewerSession(event,prompt,env))return {}
  const runtime=agyRuntime(event,prompt,env)
  const fields={session_id:'agy-'+key(conversationId),cwd,turn_id:key(prompt),prompt}
  const run=(hook_event_name,other={})=>hook({...fields,hook_event_name,...other},env,{client:'agy',runtime})
  const file=stateFile(event,env)
  const isPlanReview=/^\s*\[plan review(?:\b|\])/i.test(String(event.lastUserInput||''))

  if(kind==='SessionStart')return injectMessage(run('SessionStart').hookSpecificOutput?.additionalContext)
  if(kind==='PostInvocation'||(kind==='PreInvocation'&&(event.invocationNum>0||isPlanReview))){
    const state=loadAgyState(file)
    flushDeferred(state,run)
    const msg=drainNotices(state)
    saveAgyState(file,state)
    return injectMessage(msg)
  }
  if(kind==='PreInvocation'){
    const state=loadAgyState(file)
    state.notices=[]
    state.deferred=[]
    const res=run('UserPromptSubmit')
    const baseMsg=res.hookSpecificOutput?.additionalContext||''
    saveAgyState(file,state)
    return injectMessage(baseMsg)
  }
  if(kind==='Stop'){
    if(event.error||event.continuationActive||event.fullyIdle===false)return {}
    if(event.terminationReason&&event.terminationReason!=='NO_TOOL_CALL')return {}
    const result=run('Stop')
    return result.decision==='block'?{decision:'continue',reason:result.reason}:{}
  }
  if(kind!=='PreToolUse'&&kind!=='PostToolUse')return {}

  const {name,args,id}=event.toolCall||{}
  if(kind==='PreToolUse'&&typeof name==='string'&&/^invoke_subagent$/i.test(name)){
    const argsObj=object(args)
    const type=String(argsObj.TypeName??argsObj.typeName??argsObj.subagent_type??'').trim()
    if(/^sld[-_]reviewer$/i.test(type)){
      markReviewerPrompt(env,argsObj.Prompt??argsObj.prompt??'')
      return {}
    }
  }
  if(typeof name==='string'&&readTool.test(name)){
    if(kind==='PreToolUse'||event.error)return {}
    const state=loadAgyState(file)
    if(!state.screenshots.length&&!state.deferred.length)return {}
    flushDeferred(state,run)
    if(!state.screenshots.length){
      saveAgyState(file,state)
      return {}
    }
    const argsObj=object(args)
    const targetPath=argsObj.Path??argsObj.AbsolutePath??argsObj.file_path??argsObj.path??''
    const png=readPngDimensions(targetPath)
    if(!png){
      saveAgyState(file,state)
      return {}
    }
    let idx=state.screenshots.findIndex(s=>s.width===png.width&&s.height===png.height)
    if(idx<0){
      for(let i=state.screenshots.length-1;i>=0;i--){
        if(state.screenshots[i].width==null){idx=i;break}
      }
    }
    if(idx>=0){
      const [shot]=state.screenshots.splice(idx,1)
      const outcome=run('PostToolUse',{...shot.call,tool_use_id:shot.tool_use_id,tool_response:{content:[{type:'image',data:'agy-verified-png'}]}})
      pushNotice(state,outcome.hookSpecificOutput?.additionalContext)
      pushNotice(state,'[SLD · AGY 已核实真看图] 节点 '+(shot.nodeId||'目标')+'（'+png.width+'×'+png.height+'）已载入视觉上下文。在登记 visual / evidence 通过前，请调用 sld-reviewer 子代理基于该 PNG 做独立挑刺复核。')
    }
    saveAgyState(file,state)
    return {}
  }

  const call=agyDesignCall(name,args)
  if(!call)return {}
  const state=loadAgyState(file)

  if(kind==='PreToolUse'){
    const outcome=run('PreToolUse',{...call,tool_use_id:id})
    const response=outcome.hookSpecificOutput
    if(response?.permissionDecision==='deny'){
      saveAgyState(file,state)
      return {decision:'deny',reason:response.permissionDecisionReason}
    }
    if(!isReadOnly(call))state.screenshots=[]
    pushNotice(state,response?.additionalContext)
    saveAgyState(file,state)
    return {}
  }

  if(event.error){
    handleResolvedTool(state,run,call,id,{isError:true})
    saveAgyState(file,state)
    return {}
  }
  if(event.result!==undefined){
    handleResolvedTool(state,run,call,id,event.result)
    saveAgyState(file,state)
    return {}
  }
  const stepOut=readTranscriptStep(event)
  if(stepOut!==null){
    handleResolvedTool(state,run,call,id,stepOut)
  }else if(needsPayload(call)){
    if(event.transcriptPath){
      state.deferred.push({
        call,tool_use_id:id,
        stepIdx:event.stepIdx,
        transcriptPath:event.transcriptPath,
        artifactDirectoryPath:event.artifactDirectoryPath
      })
    }else{
      handleResolvedTool(state,run,call,id,{isError:true})
    }
  }else{
    handleResolvedTool(state,run,call,id,{content:[{type:'text',text:'ok'}]})
  }
  saveAgyState(file,state)
  return {}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  let input
  try{
    input=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''))
    console.log(JSON.stringify(antigravity(input)))
  }catch{
    const deny={decision:'deny',reason:'SLD 无法确认任务状态。请核对工作目录与读取权限。'}
    console.log(JSON.stringify(input?.hookEventName==='PreToolUse'?deny:{}))
  }
}
