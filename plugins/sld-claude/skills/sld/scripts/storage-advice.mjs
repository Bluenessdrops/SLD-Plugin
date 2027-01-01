import fs from 'node:fs'
import path from 'node:path'
import {home} from './source.mjs'
import {check,save,read,hash} from './notes.mjs'
import {primaryStatus,adviceSettings,providers,storageState} from './sync.mjs'
import {workedProjects} from './projects.mjs'
import {transferPlan} from './recovery.mjs'
import {displayLocale} from './locale.mjs'

export function calendar(start,months){
  const date=new Date(start),d=date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth()+months)
  const end=new Date(date)
  end.setUTCMonth(end.getUTCMonth()+1,0)
  date.setUTCDate(Math.min(d,end.getUTCDate()))
  return date.getTime()
}
const file=env=>path.join(home(env),'guide','storage-advice.json')
const modes=['general','design','prd']
const positive=n=>Number.isSafeInteger(n)&&n>0
const validId=id=>typeof id==='string'&&id.length<=256&&!!id.trim()
const rootPresent=loc=>{
  try{return typeof loc==='string'&&path.isAbsolute(loc)&&fs.statSync(loc).isDirectory()&&fs.realpathSync(loc)===loc}
  catch{return false}
}
function load(env){
  if(!fs.existsSync(file(env)))return {months:1,projects:5,first:null,shown:false,ids:[],tasks:{}}
  const s=read(file(env))
  // Legacy opt-outs have no effect. Drop the retired field on the next write.
  delete s.enabled
  check(typeof s.shown==='boolean'&&positive(s.months)&&positive(s.projects)&&
    (s.first===null||Number.isSafeInteger(s.first)&&s.first>=0)&&Array.isArray(s.ids)&&s.tasks&&
    Object.entries(s.tasks).every(([m,ids])=>modes.includes(m)&&Array.isArray(ids))&&
    [...s.ids,...Object.values(s.tasks).flat()].every(id=>/^[a-f0-9]{64}$/.test(id)),'请核对本机存储建议设置。')
  return s
}
function count(env,s){
  const projects=new Set(s.ids)
  for(const [mode,ids] of Object.entries(s.tasks))
    for(const project of workedProjects(env,mode,ids))projects.add(project)
  return projects.size
}
// The caller supplies either a canonical host ID or a local task lineage.
// A task only contributes once the local registry has resolved it to a project.
function record(env,s,{projectId,taskId,mode},now){
  const direct=validId(projectId)
  if(!direct&&!(validId(taskId)&&modes.includes(mode)))return
  const list=direct?s.ids:(s.tasks[mode]??=[])
  const key=hash(direct?projectId:taskId)
  if(list.includes(key))return
  s.first??=now
  list.push(key)
  save(file(env),s)
}
const providerName=(id,zh)=>providers[id]||({local:zh?'本机':'Local',github:'GitHub',folder:zh?'自定义目录':'Custom folder'})[id]||(zh?'未确定':'Unknown')
// Only host measurements bound to the current account and root are comparable.
// Neither raw samples nor an inventory of installed drives is retained.
function compare(env,mode,observations,now,zh){
  const setting=adviceSettings(env,mode)
  const drives=storageState(env,true).drives
  // A host may refresh its local snapshot for the newly discovered roots.
  // No timer, active network benchmark or write test is involved.
  if(typeof observations==='function')observations=observations(structuredClone(drives))
  const rows=[]
  for(const type of [...Object.keys(providers),'folder']){
    const list=observations?.[type]
    for(const data of Array.isArray(list)?list:[list]){
      if(!data||data.verified!==true||data.network!==true||!validId(data.accountId)||
        (data.currentAccountId!==undefined&&data.currentAccountId!==data.accountId)||
        !['signedIn','available','writable','syncEnabled'].every(k=>data[k]===true)||
        !Number.isSafeInteger(data.observedAt)||data.observedAt>now||
        !Number.isSafeInteger(data.validUntil)||data.validUntil<=now||!rootPresent(data.path))continue
      if(type!=='folder'&&!drives.some(d=>d.type===type&&d.path===data.path))continue
      if(type==='folder'&&!drives.some(d=>d.path===data.path))drives.push({type,path:data.path})
      try{
        const plan=transferPlan(data)
        if(plan.safe===null||plan.fraction===null||plan.timed===null||!positive(data.capacity)||
          data.free>data.capacity||data.speed<=0||data.send>data.total)continue
        rows.push({type,data,plan})
      }catch{ /* Missing samples cannot justify a recommendation. */ }
    }
  }
  const found=[...new Set(drives.map(d=>providerName(d.type,zh)))]
  const result={setting,found}
  if(!setting.path||!rootPresent(setting.path))return result
  const unique=r=>rows.filter(x=>x.data.path===r.data.path).length===1
  const current=rows.find(r=>r.data.path===setting.path&&unique(r)&&
    (setting.secondary||setting.primary==='folder'||r.type===setting.primary))
  if(!current||current.data.persistent!==true||current.plan.recommendation!=='consider_secondary')return result
  const candidates=rows.filter(r=>r.data.path!==setting.path&&unique(r)&&r.data.accountId!==current.data.accountId&&
    r.plan.recommendation==='keep_current'&&['send','total','share','wait','reserve'].every(k=>r.data[k]===current.data[k]))
  if(!candidates.length)return result
  const names=[...new Set(candidates.map(r=>{
    const name=providerName(r.type,zh)
    return drives.filter(d=>d.type===r.type).length>1?name+(zh?' 的部分账号':' (specific accounts)'):name
  }))].join(zh?'、':', ')
  const speed=current.plan.reasons.every(reason=>reason==='speed')
  const reason=speed?(zh?'近期同步持续较慢':'Sync has been consistently slow'):
    (zh?'近期工程增量持续超出建议的空间范围':'Recent changes repeatedly exceed the suggested storage allowance')
  result.message=zh?reason+'。按同样增量，'+names+' 有足够空间，预计可在目标时间内同步。可用 @sld storage 调整工程位置，当前设置保持不变。':
    reason+'. For the same changes, '+names+' has room and should meet the sync target. Use @sld storage to review project storage. Your settings are unchanged.'
  return result
}
// Called under the guide lock. Recording and silent checks do not consume a
// presentation. The caller commits only after an actual delivered invitation.
export function reviewStorage(env,event,now){
  const s=load(env)
  record(env,s,event,now)
  if(!modes.includes(event.mode)||!event.point||event.point==='start'||event.busy||event.invitation||event.important)return
  const afterMonth=s.first!==null&&now>=calendar(s.first,s.months)
  if(!afterMonth)return
  const result=compare(env,event.mode,event.storageObservations,now,displayLocale(event.locale)==='zh-CN')
  if(!result.message||s.shown||count(env,s)<s.projects)return
  return {text:result.message,consume:()=>{s.shown=true;save(file(env),s)}}
}
export function storageCommand(env,args,{locale,storageObservations,mode='general',readOnly=false,now=Date.now()}={}){
  const zh=displayLocale(locale)==='zh-CN'
  const s=load(env)
  const [cmd='status',...params]=args
  const usage=zh?'用 @sld sto 查看设置。静默评估始终开启。调整推荐时机请用 @sld sto set 2,8。':
    'Use @sld sto for settings. Silent checks are always on. To change suggestion timing, use @sld sto set 2,8.'
  if(cmd==='set'){
    const pair=/^([1-9]\d*)\s*[,，]\s*([1-9]\d*)$/.exec(params.join(' '))
    check(pair&&positive(+pair[1])&&positive(+pair[2])&&Number.isFinite(calendar(now,+pair[1])),usage)
    check(!readOnly,zh?'当前只读。':'Read only.')
    s.months=+pair[1]
    s.projects=+pair[2]
    save(file(env),s)
  }else check(!params.length&&['status','check'].includes(cmd),usage)
  const active=modes.includes(mode)?mode:'general'
  const setting=adviceSettings(env,active)
  const state=primaryStatus(env,active)
  const primary=state==='missing'?(zh?'未设置':'Not configured'):providerName(setting.primary,zh)+(state==='ready'?'':zh?'（不可用）':' (unavailable)')
  const project=setting.secondary?providerName(setting.secondary,zh):zh?'跟随主位置':'Same as primary'
  const shown=s.shown?(zh?'，已提示过':' (already shown)'):''
  const lines=zh?['交接文档（'+active+'） · '+primary+'　工程文件 · '+project,
    '静默评估始终开启。首次实际使用满 '+s.months+' 个自然月且已参与 '+s.projects+' 个不同项目后，最多建议一次'+shown+'。']:
    ['Brief ('+active+') · '+primary+'   Project files · '+project,
    'Silent checks are always on. At most one suggestion after '+s.months+' calendar month(s) and work on '+s.projects+' distinct projects'+shown+'.']
  if(cmd==='check'){
    const result=compare(env,active,storageObservations,now,zh)
    lines.push((zh?'已识别的候选目录 · ':'Detected folders · ')+(result.found.join(zh?'、':', ')||(zh?'暂无':'None')))
    lines.push(result.message||(zh?'目前没有足够依据建议更换位置。':'No clear evidence to recommend a change.'))
    lines.push((zh?'已识别的项目数 · ':'Identified projects · ')+count(env,s))
  }
  if(cmd==='status')lines.push(...(zh?[
    '@sld sto check　立即重新评估',
    '@sld sto setup　选择交接文档位置。也可直接说「把工程文件另存到指定目录或私有仓库」。',
    '@sld sto set 2,8　例如改成满 2 个月且有 8 个项目']:
    ['@sld sto check   Check again now',
    '@sld sto setup   Choose a checkpoint location. You can also specify a project folder or private repository.',
    '@sld sto set 2,8   Example for 2 months and 8 projects']))
  return lines.join('\n')
}
