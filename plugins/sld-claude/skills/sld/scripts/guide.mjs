import {calendar,storageCommand,reviewStorage} from './storage-advice.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {check,save,read,hash} from './notes.mjs'
import {displayLocale,localeOf,translateCopy,message} from './locale.mjs'
import {transferPlan} from './recovery.mjs'
import {providers,cloudConfigured,storageState,primaryStatus,selectStorage,markOffered,deferStorage} from './sync.mjs'
import {resourceEvent} from './recommend.mjs'

// One action key per row. zh-CN and en are authored strings, never translated at runtime.
const panels = {
  start: [
    ['title','你想做什么？','What would you like to do?'],
    ['design','做设计','Design a UI'],
    ['prd','做需求','Define requirements'],
    ['help','help · 查看全部功能','help · Explore all features'],
    ['hint','也可以直接输入你想做的事……','Or describe what you want to do…']
  ],
  design: [
    ['title','你想怎么做设计？','How would you like to start?'],
    ['new','从零开始设计','Start a new design'],
    ['extend','修改或延展已有设计','Edit or extend an existing design'],
    ['resume','从断点接着做','Resume from a checkpoint']
  ],
  prd: [
    ['title','你想怎么做需求？','How would you like to work on requirements?'],
    ['new','从零梳理需求、画原型','Define requirements and sketch a new prototype'],
    ['extend','修改或扩展已有需求、原型','Revise existing requirements or a prototype'],
    ['resume','从断点接着做','Resume from a checkpoint']
  ],
  storage: [
    ['title','断点保存在哪里？','Where should SLD save checkpoints?'],
    ['hint','断点会记下做到哪一步，方便下次继续。选云盘后，其他设备同步完成也能接着做。','Checkpoints save your progress. With cloud storage, you can resume on another device once it finishes syncing.'],
    ['icloud','iCloud Drive','iCloud Drive'],
    ['onedrive','OneDrive','OneDrive'],
    ['gdrive','Google Drive','Google Drive'],
    ['dropbox','Dropbox','Dropbox'],
    ['other','其他云盘或自定义目录','Another cloud drive or folder'],
    ['local','本机存储','Save on this device'],
    ['skip','取消本次操作','Cancel this operation']
  ],
  reminder: [
    ['title','要把断点同步到云端吗？','Sync your checkpoints to the cloud?'],
    ['hint','目前进度只保存在这台设备。选好云盘后，等另一台设备同步完成，就能从上次的断点接着做，不用重新交代进度。','Your progress is saved only on this device. Choose a cloud drive to pick up where you left off on another device once it syncs.'],
    ['choose','选择云盘','Choose a cloud drive'],
    ['later','以后再说','Maybe later'],
    ['local','只存本机，不再提醒','Keep on this device and stop reminders']
  ],
  hints: [
    ['todoAdd','这项可以先记进待办，下次接着做。','You can say “add a task” to save this for next time.'],
    ['todoView','说“列出待办”能看剩下的事，说“查看已完成”能回顾做完的内容。','Say “list tasks” to see what’s left or “show completed” to review finished work.'],
    ['review','要用 review 看看哪些地方返工最多吗？','Use review to see where you spent the most time on rework.'],
    ['learn','要用 learn 记下这次改法和适用条件吗？','Use learn to save this fix and when to apply it.'],
    ['handoff','要把当前进度和下一步留成断点吗？','Save your progress and next steps as a checkpoint?'],
    ['archive','这版准备收尾的话，可以用 archive 保存最终成果和项目总复盘。','When you finish this version, use archive to save the final work and a project retrospective.'],
    ['help','输入 @sld help 查看全部功能。','Enter @sld help to explore all features.']
  ],
}
const day=86400000
const lang=locale=>displayLocale(locale)==='zh-CN'?1:2
const pick=(locale,z,e)=>lang(locale)===1?z:e
const labels=(kind,locale)=>Object.fromEntries(panels[kind].map(row=>[row[0],row[lang(locale)]]))
const modes=['design','prd','general']
const dir=env=>path.join(home(env),'guide')
const fileFor=(env,session)=>path.join(dir(env),'panel-'+hash(session)+'.json')
const stateFile=env=>path.join(dir(env),'guide.json')
const state=env=>fs.existsSync(stateFile(env))?read(stateFile(env)):{shown:[],used:[],switches:[],through:0}
function locked(env,fn){
  fs.mkdirSync(dir(env),{recursive:true,mode:0o700})
  const lock=path.join(dir(env),'lock'),fd=fs.openSync(lock,'wx',0o600)
  try{return fn()}finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
export const deadlines=start=>[start+7*day,calendar(start,1),calendar(start,3)]
export function panel(kind,locale,items=[],title='',hint=''){
  const copy=Object.hasOwn(panels,kind)?labels(kind,locale):{}
  if(!items.length)items=Object.entries(copy).filter(([id])=>!['title','hint'].includes(id))
  return {kind,title:title||copy.title,hint:hint||copy.hint||'',locale:localeOf(locale),
    single:true,defaultChoice:null,freeText:kind==='start',
    options:items.map(([key,text],i)=>({letter:i<26?String.fromCharCode(65+i):String(i+1),key,text}))}
}
export function asText(p){
  return [p.title,p.kind==='start'?'':p.hint,...p.options.map(o=>o.letter+'　'+o.text),
    p.kind==='start'?p.hint:''].filter(Boolean).join('\n')
}
function storage(env,locale,scope,profile=storageState(env,true),storageObservations){
  if(profile.configured&&!scope)return panel('scope',locale,[
    ['design',pick(locale,'设计','Design')],['prd',pick(locale,'需求与原型','Requirements and prototypes')],
    ['general',pick(locale,'普通交接','General handoffs')]],pick(locale,'要更改哪类断点？','Which checkpoints should change?'))
  scope??='all'
  check(modes.includes(scope)||scope==='all'&&!profile.configured,'请明确选择要更改的工作流。')
  const copy=labels('storage',locale)
  if(typeof storageObservations==='function'){
    try{storageObservations=storageObservations(structuredClone(profile.drives))}catch{storageObservations=undefined}
  }
  const found=Object.keys(providers).filter(id=>profile.drives.some(d=>d.type===id))
  const items=[...found,'other','local','skip'].map(id=>[id,copy[id]])
  // A detected folder alone says nothing about a cloud quota or connection.
  for(const item of items){
    const [type]=item
    if(!found.includes(type)||profile.drives.filter(d=>d.type===type).length!==1)continue
    const rows=storageObservations?.[type]
    const obs=Array.isArray(rows)?rows.length===1?rows[0]:null:rows
    if(!obs||obs.verified!==true||obs.path&&obs.path!==profile.drives.find(d=>d.type===type).path||
      obs.currentAccountId!==undefined&&obs.currentAccountId!==obs.accountId||
      obs.validUntil!==undefined&&!(obs.validUntil>Date.now())||obs.observedAt!==undefined&&!(obs.observedAt<=Date.now())||
      ['signedIn','available','writable','syncEnabled'].some(k=>obs[k]===false))continue
    const amount=Number.isSafeInteger(obs.capacity)&&obs.capacity>0?' · '+Number((obs.capacity/1e9).toPrecision(3))+' GB':''
    let advice=amount?pick(locale,' · 可同存，若工程文件占用较多可另存',' · Keep files together or separate large project files'):''
    try{
      const r=transferPlan(obs)
      if(r.recommendation==='consider_secondary')advice=r.reasons.includes('insufficient_space')?
        pick(locale,' · 空间不足，建议腾出空间或把工程文件另存',' · Insufficient space. Free space or separate project files'):
        pick(locale,' · 建议把工程文件另存，可保留当前选择',' · Consider a separate project location')
      if(r.recommendation==='keep_current')advice=pick(locale,' · 可放在一起',' · Keeping both here looks feasible')
      if(r.recommendation==='allow_more_time')advice=pick(locale,' · 可能需要更多同步时间',' · Sync may take longer')
    }catch{ /* No speculative quota, rate or decision when observations are incomplete. */ }
    item[1]+=amount+advice
  }
  if(profile.configured)items.at(-1)[1]=pick(locale,'跳过，保留原设置','Skip and keep current settings')
  const hint=copy.hint+pick(locale,' 工程文件默认跟随主位置，也可另选位置。云盘交接内容以明文保存。',' Cloud handoffs are saved in plain text. Project files follow this location unless you choose another. Your selection is remembered.')+' '+(scope==='all'?pick(locale,'适用于今后的设计、需求和普通交接。','Applies to future design, requirements and general handoffs.'):
    pick(locale,'设置范围 ','Applies to ')+scope)
  return {...panel('storage',locale,items,'',hint),scope,stamp:profile.stamp,
    drives:profile.drives.filter(x=>found.includes(x.type)).sort((a,b)=>a.path.localeCompare(b.path))}
}
// These are static strings assembled here, except for the account directory rows.
// Keep folder names, option IDs and all other live data out of the adapter.
function translatedCard(view,translate){
  const titles=view.hint?[view.title,view.hint]:[view.title]
  const options=view.kind==='account'?[]:view.options.map(o=>o.text)
  const r=translateCopy(view.locale,[...titles,...options],translate)
  if(!r.translated)return view
  const names=r.values.slice(titles.length)
  if(new Set(names).size!==names.length||names.some(name=>view.options.some(o=>
    o.letter===name.toUpperCase()||o.key===name)))return view
  return {...view,title:r.values[0],hint:view.hint?r.values[1]:'',
    options:view.options.map((o,i)=>({...o,text:names[i]??o.text}))}
}
// Read-only template used by the two-stage Agent adapter. It cannot choose storage.
export function guideCopy(kind,locale,input,translate){
  if(kind==='hint'){
    const text=labels('hints',locale)
    check(Object.hasOwn(text,input.key),'Unknown hint')
    return translateCopy(locale,[text[input.key]],translate).values[0]
  }
  check(['start','design','prd','storage','reminder','scope'].includes(kind),'Unknown panel')
  const selected=Object.keys(providers).filter(id=>Array.isArray(input.drives)&&input.drives.includes(id))
  const p=['storage','scope'].includes(kind)?storage(null,locale,modes.includes(input.scope)?input.scope:undefined,
    {configured:kind==='scope'||modes.includes(input.scope),drives:selected.map(type=>({type,path:''}))}):panel(kind,locale)
  const {drives,stamp,scope,...view}=p
  return translatedCard(view,translate)
}
function display(env,session,p,now,present,translate){
  const {drives,stamp,paths,scope,...view}=p
  const card={...translatedCard(view,translate),id:randomUUID()}
  if(present&&present(structuredClone(card))!==true)return null
  save(fileFor(env,session),{card,drives,paths,stamp,scope,created:now})
  return card
}
export function promptPanel(env,session,kind,options={}){
  const {locale,scope,now=Date.now(),present}=options
  return locked(env,()=>{
    const p=kind==='storage'?storage(env,locale,scope,undefined,options.storageObservations):panel(kind,locale)
    // Carry a fixed workflow name across follow-up panels, never a prompt or command line.
    if(kind==='storage'&&['start','help','storage','index','request','resume','handoff','design','prd'].includes(options.followUp))p.followUp=options.followUp
    return display(env,session,p,now,present,options.translate)
  })
}
export function currentPanel(env,session,now=Date.now()){
  const file=fileFor(env,session)
  if(!fs.existsSync(file))return null
  try{
    const {created,card}=read(file)
    return now>=created&&now-created<hour&&Array.isArray(card?.options)?card:null
  }catch{return null}
}
const hour=3600000
export function dismiss(env,session){
  const file=fileFor(env,session)
  if(fs.existsSync(file))fs.unlinkSync(file)
}
export function choosePanel(env,session,input,{now=Date.now(),present,translate,storageObservations}={}){
  return locked(env,()=>{
    const card=currentPanel(env,session,now)
    check(card&&card.id===input?.id,message('stale',card?.locale||input?.locale||'zh-CN'))
    const {scope,drives,stamp,paths}=read(fileFor(env,session))
    const {kind,locale,followUp}=card
    const after=followUp?{followUp}:{}
    const next=p=>({action:'panel',card:display(env,session,{...p,...after},now,present,translate)})
    if(input.cancel===true){dismiss(env,session);return {action:'closed'}}
    const answer=typeof input.answer==='string'?input.answer.trim():''
    const matches=card.options.filter(o=>o.letter===answer.toUpperCase()||o.key===answer||o.text===answer)
    if(!answer||matches.length!==1||card.defaultChoice!=null||card.options.some(o=>o.selected))return {action:'unselected'}
    const [selected]=matches
    const key=selected.key
    dismiss(env,session)
    if(['start','design','prd'].includes(kind)){
      const mode=kind==='start'?(key==='help'?'general':key):kind
      const status=primaryStatus(env,mode)
      if(status==='missing'){
        const scope=storageState(env).configured?mode:undefined
        return next({...storage(env,locale,scope,undefined,storageObservations),followUp:key==='help'?'help':mode})
      }
      check(status==='ready','主存储不可用，请检查保存位置。原操作已暂停。')
    }
    if(kind==='start')return key==='help'?{action:'help',locale}:next(panel(key,locale))
    if(kind==='design'||kind==='prd')return {action:key,mode:kind,locale}
    if(kind==='scope')return next(storage(env,locale,key,undefined,storageObservations))
    const current=storageState(env)
    check(current.stamp===stamp,message('changed',locale))
    if(kind==='reminder'){
      if(key==='choose')return next(storage(env,locale,undefined,undefined,storageObservations))
      if(key==='later'){deferStorage(env,now);return {action:'later'}}
    }
    if(key==='skip'){
      if(followUp)return {action:'closed'}
      if(!current.configured)deferStorage(env,now)
      return {action:current.configured?'unchanged':'deferred'}
    }
    if(key==='other')return next({...panel('custom',locale,[['folder',pick(locale,'使用指定目录','Use the specified folder')]],
      pick(locale,'请选择已有目录','Choose an existing folder'),pick(locale,'请提供完整路径。','Provide the full path.')),stamp,scope})
    let type=key,target
    if(kind==='account'){
      const row=paths.find(x=>hash(x)===key)
      check(row&&storageState(env,true).drives.some(x=>hash(x)===key),message('directory',locale))
      type=row.type;target=row.path
    }else if(Object.hasOwn(providers,key)){
      const matches=drives.filter(d=>d.type===key)
      const actual=storageState(env,true).drives.filter(d=>d.type===key).sort((a,b)=>a.path.localeCompare(b.path))
      check(matches.length&&hash(matches)===hash(actual),message('drives',locale))
      if(matches.length>1)return next({...panel('account',locale,matches.map(r=>[hash(r),r.path]),
        pick(locale,'要使用哪个目录？','Which folder would you like to use?')),paths:matches,stamp,scope})
      target=matches[0].path
    }else if(type==='folder'){
      check(typeof input.folder==='string'&&path.isAbsolute(input.folder),message('path',locale))
      target=input.folder
    }
    try{
      selectStorage(env,{scope,type,target,stamp})
      check((scope==='all'?modes:[scope]).every(m=>primaryStatus(env,m)==='ready'),'请检查保存位置。原操作已暂停。')
    }catch(err){
      if(displayLocale(locale)==='zh-CN')throw err
      throw Error(message('failed',locale,translate))
    }
    return {action:'configured',scope,type,...after,message:message('configured',locale,translate)}
  })
}
export function storageControl(env,args,options){
  const run=()=>storageCommand(env,args,options)
  return args[0]==='set'?locked(env,run):run()
}
export function recordStorageWork(env,event,now=Date.now()){
  if(event.readOnly||(!event.projectId&&!event.taskId))return
  try{locked(env,()=>reviewStorage(env,event,now))}catch{ /* Optional, never block delivery. */ }
}
// Show only at a confirmed opportunity. Dismissing a displayed invitation
// consumes that opportunity, but a failed presentation does not.
function decide(env,session,event,present,now){
  const {locale,project,point}=event
  if(!event.work||!event.delivered||event.readOnly||
    !['start','pause','handoff','archive','finish'].includes(point))return null
  let suggestion
  try{suggestion=reviewStorage(env,event,now)}catch{ /* Incomplete evidence cannot block other guidance. */ }
  if(event.busy||event.invitation||event.important||event.hooksAvailable===false)return null
  const s=state(env)
  const turn=project&&event.resultId?hash([project,event.resultId]):null
  if(turn&&s.shown.includes(turn))return null
  const persist=()=>save(stateFile(env),s)
  const result=p=>{
    const card=display(env,session,p,now,present,event.translate)
    if(card&&turn){s.shown.push(turn);persist()}
    return card?{action:'panel',card}:null
  }
  const cfg=storageState(env)
  if(!cfg.configured){
    const switching=typeof event.switchId==='string'&&event.switchId.trim()?hash([project,event.switchId]):null
    const fresh=switching&&!s.switches.includes(switching)
    const due=cfg.since===null?0:deadlines(cfg.since).filter(time=>now>=time).length
    if(fresh||due>s.through&&point!=='start'){
      const p=panel('reminder',locale)
      if(event.changedDevice)p.hint=pick(locale,'若断点只在原设备，请先在原设备同步或导出，再在这台设备接力。',
        'If checkpoints are only on the old device, sync or export them there before resuming here.')
      const reply=result({...p,scope:'all',stamp:cfg.stamp})
      if(reply){
        s.through=Math.max(s.through,due)
        if(fresh)s.switches.push(switching)
        persist()
        if(!cfg.offered)markOffered(env)
      }
      return reply
    }
    if(!cfg.offered&&cfg.since===null&&!event.explicit){
      const reply=result(storage(env,locale,undefined,undefined,event.storageObservations))
      if(reply)markOffered(env)
      return reply
    }
  }
  if(!project||point==='start'||event.explicit&&!['handoff','archive'].includes(point))return null
  // A cue is a single sentence after a useful result. Never open a panel
  // for tasks or store the user's words, and don't teach a feature twice.
  const tip=event.sldActive===true&&!event.todoMuted&&cfg.configured&&
    (event.todoTip==='add'?'todoAdd':event.todoTip==='view'?'todoView':null)
  const key=tip|| (event.explicit?null:event.complete?'archive':event.leaving?'handoff':event.correction?'learn':event.stage?'review':event.confused?'help':null)
  if(!turn)return null
  const once=tip&&hash(['tasks',session])
  if(tip&&(s.used.includes(once)||['todoAdd','todoView'].some(k=>s.used.includes(hash([project,k])))))return null
  if(key){
    const used=hash([project,key])
    if(s.used.includes(used))return null
    const msg={action:'hint',key,text:labels('hints',locale)[key]}
    if(key==='handoff'&&modes.includes(event.mode)&&cloudConfigured(env,event.mode))
      msg.text+=pick(locale,'等另一台设备完成同步后，就能接着做。',' Once the other device syncs, you can resume there.')
    msg.text=translateCopy(locale,[msg.text],event.translate).values[0]
    if(present&&present(structuredClone(msg))!==true)return null
    if(once)s.used.push(once)
    s.used.push(used);s.shown.push(turn);persist()
    return msg
  }
  if(cfg.configured&&suggestion){
    const msg={action:'hint',key:'storage',text:suggestion.text}
    if(present&&present(structuredClone(msg))!==true)return null
    suggestion.consume()
    s.shown.push(turn);persist()
    return msg
  }
  if(event.resources&&event.resources.project===project){
    const response=resourceEvent(env,event.resources,{kind:'milestone',point,delivered:true})
    if(response.state==='shown'){
      s.shown.push(turn);persist()
      return {action:'resources',id:response.id}
    }
  }
  return null
}
export function guide(env,session,event,present,now=Date.now()){
  try{return locked(env,()=>decide(env,session,event,present,now))}catch{return null}
}
export function usedFeature(env,project,key){
  if(!project||!['help','review','learn','archive','handoff','todoAdd','todoView'].includes(key))return
  try{locked(env,()=>{
    const s=state(env),id=hash([project,key])
    if(!s.used.includes(id)){s.used.push(id);save(stateFile(env),s)}
  })}catch{ /* An optional hint must not interrupt a task. */ }
}
