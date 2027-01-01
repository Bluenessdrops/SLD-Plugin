// F, G, K: evidence checks. No access to a real canvas, telemetry or installer.
import {isDeepStrictEqual as same} from 'node:util'
import {createHash} from 'node:crypto'
import {flags} from './focus.mjs'
const text=x=>typeof x==='string'&&!!x.trim()
const key=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const need=(ok,why)=>{if(!ok)throw Error(why)}
const report=(focus,status,rest)=>({...flags(focus),status,...rest,writePermission:false})
function unique(rows,id){
  const m=new Map()
  for(const row of rows){
    const k=id(row)
    need(text(k)&&!m.has(k),'duplicate_or_invalid_id')
    m.set(k,row)
  }
  return m
}
function state(row){
  if(row.request==='success'&&Number.isSafeInteger(row.count)&&row.count>=0)return row.count?'content':'empty'
  if(['loading','forbidden','failed'].includes(row.request)&&row.count===null)return row.request
  throw Error('invalid_condition')
}
export function checkPrototype(input,host){
  const snapshot=()=>structuredClone(host.snapshot())
  const s=snapshot()
  need(s?.source==='confirmed'&&text(s.requirement)&&text(s.revision)&&Array.isArray(s.conditions)&&
    s.conditions.length&&text(s.target)&&s.current===true,'unverified_source')
  const source=unique(s.conditions,c=>c.id)
  const differences=[]
  const add=(id,reason)=>differences.push({id,reason})
  const inspect=(packet,kind)=>{
    need(packet?.source===kind&&Array.isArray(packet.rows),'unknown_evidence')
    if(!['revision','target','requirement'].every(k=>packet[k]===s[k]))add(null,'stale_'+kind)
    const actual=unique(packet.rows,c=>c.id)
    for(const [id,c] of source){
      const x=actual.get(id)
      const expected=state(c)
      need(text(c.node)&&Array.isArray(c.allowedText)&&c.allowedText.length&&c.allowedText.every(text)&&
        Array.isArray(c.actions)&&c.actions.every(a=>text(a.name)&&text(a.target)&&text(a.back)),'incomplete_condition')
      if(!x){add(id,'omitted_'+kind);continue}
      if(x.node!==c.node||x.condition!==expected)add(id,'wrong_condition_'+kind)
      if(!text(x.visibleText)||!c.allowedText.includes(x.visibleText))add(id,'unverified_text_'+kind)
      if(Object.hasOwn(c,'preconditions')&&(!same(c.preconditions,x.preconditions)||
         !Array.isArray(c.preconditions)||!c.preconditions.every(text)))add(id,'preconditions_'+kind)
      if(!same(x.actions,c.actions))add(id,'navigation_'+kind)
      if(kind==='readback'&&(!text(x.evidence)||!x.visible||x.exclusive!==true))add(id,'missing_visual_evidence')
    }
    for(const id of actual.keys())if(!source.has(id))add(id,'unexpected_'+kind)
  }
  inspect(structuredClone(input),'plan')
  const observed=structuredClone(host.inspect())
  if(observed?.source==='readback'&&observed.actor!==input.actor&&text(observed.actor)&&text(input.actor))
    inspect(observed,'readback')
  else add(null,'independent_readback_required')
  if(!same(snapshot(),s))add(null,'changed_decision')
  return report('F',differences.length?'review':'matched',{differences,checked:source.size})
}
export function reviewRollup(entries){
  const receipts=new Map(),rounds=new Map(),issues=new Map()
  for(const e of entries){
    need(['event','project','file','section','requirement','issue','cycle','version','target'].every(k=>text(e[k]))&&
      ['failed','attempt','verified','pending'].includes(e.status),'incomplete_review')
    const scope=key([e.project,e.file,e.section,e.requirement])
    const receipt=key([scope,e.event])
    if(receipts.has(receipt)){need(same(receipts.get(receipt),e),'receipt_changed');continue}
    receipts.set(receipt,e)
    const rid=key([e.project,e.cycle])
    const count=e.total??null
    need(count===null||Number.isSafeInteger(count)&&count>=0,'invalid_cost')
    const known=rounds.get(rid)
    need(count===null||known==null||known===count,'inconsistent_cycle_total')
    rounds.set(rid,known??count)
    const id=key([scope,e.rootCause??e.issue])
    const item=issues.get(id)??{id,issue:e.issue,targets:new Set(),versions:new Set(),attempts:0,
      recurrences:0,status:'pending',verified:false}
    if(item.verified&&(!item.targets.has(e.target)||e.status==='pending')){
      item.verified=false
      item.status='pending'
    }
    item.targets.add(e.target)
    item.versions.add(e.version)
    if(e.status==='failed'){
      if(item.verified)item.recurrences++
      item.verified=false
      item.status='open'
    }
    if(e.status==='attempt'){
      item.attempts++
      if(item.verified){item.verified=false;item.status='pending'}
    }
    if(e.status==='verified'){
      need(text(e.evidence)&&e.independent===true&&Array.isArray(e.covered)&&
        [...item.targets].every(t=>e.covered.includes(t)),'missing_verification')
      item.verified=true
      item.status='verified'
    }
    issues.set(id,item)
  }
  const costs=[...rounds.values()]
  return report('G','local',{issues:[...issues.values()].map(x=>({...x,targets:[...x.targets],versions:[...x.versions]})),
    cycles:rounds.size,measured:costs.filter(n=>n!==null).reduce((a,b)=>a+b,0),unknown:costs.filter(n=>n===null).length,
    delivered:false})
}
// Read, mark-read, reply and resolve each require their own observation.
// A reply never resolves a pin. Revisions invalidate only the changed thread.
export function reviewThreads(events){
  const records=new Map(),threads=new Map()
  for(const e of events){
    need(['event','project','file','section','requirement','thread','revision','node'].every(k=>text(e[k]))&&
      ['read','markRead','reply','resolve','reopen'].includes(e.action),'invalid_comment')
    const scope=key([e.project,e.file,e.section,e.requirement,e.thread])
    const id=key([scope,e.event])
    if(records.has(id)){need(same(records.get(id),e),'comment_changed');continue}
    records.set(id,e)
    let row=threads.get(scope)
    if(!row||row.revision!==e.revision){
      need(e.action==='read'&&(!row||row.revision===e.previous&&!row.history.includes(e.revision)),'stale_comment')
      row={scope,revision:e.revision,node:e.node,history:[...(row?.history??[]),e.revision],
        read:false,markRead:false,reply:false,resolve:false,pending:[]}
      threads.set(scope,row)
    }
    need(row.node===e.node,'wrong_pin')
    if(e.action!=='read')need(row.read,'unread_comment')
    if(e.confirmed!==true||!text(e.evidence)){
      if(!row.pending.includes(e.action))row.pending.push(e.action)
      continue
    }
    row.pending=row.pending.filter(k=>k!==e.action)
    if(e.action==='reopen')row.resolve=false
    else row[e.action]=true
  }
  return report('F','local',{threads:[...threads.values()]})
}
export function replayWorkflow({plan,comments=[],reviews=[]},host){
  const prototype=checkPrototype(plan,host)
  const discussions=reviewThreads(comments)
  const summary=reviewRollup(reviews)
  const open=new Set(reviews.filter(e=>text(e.rootCause)&&summary.issues.some(i=>
    i.id===key([key([e.project,e.file,e.section,e.requirement]),e.rootCause])&&!i.verified))
    .map(e=>key([e.project,e.file,e.rootCause])))
  const warnings=[...new Set(reviews.filter(e=>text(e.rootCause)&&open.has(key([e.project,e.file,e.rootCause])))
    .map(e=>key([e.project,e.file,e.section,e.requirement,e.rootCause])))]
  return report('F',prototype.status==='matched'&&!warnings.length&&summary.issues.every(i=>i.verified)&&
    discussions.threads.every(t=>t.read&&!t.pending.length)?'matched':'review',
    {prototype,discussions,summary,warnings,distinctOpenCauses:open.size})
}
export function retentionPreview(rows,now){
  need(Number.isFinite(now),'unknown_clock')
  const objects=new Map()
  for(const r of rows){
    need(text(r.location)&&text(r.object)&&Number.isSafeInteger(r.bytes)&&r.bytes>=0,'invalid_object')
    const k=key([r.location,r.object])
    const prev=objects.get(k)
    const safe=Number.isFinite(r.archivedAt)&&now-r.archivedAt>=72*3600000&&r.same===true&&
      r.synchronized===true&&r.recovered===true&&r.unique===false&&r.liveLinks===0&&r.unmerged===false
    objects.set(k,{bytes:r.bytes,eligible:safe&&(!prev||prev.eligible&&prev.bytes===r.bytes)})
  }
  return report('G','estimate',{bytes:[...objects.values()].filter(r=>r.eligible).reduce((n,r)=>n+r.bytes,0),
    guarded:[...objects.values()].filter(r=>!r.eligible).length,deleted:0})
}
export function auditHooks(config,observation){
  const {client,session,version,loaded,trusted,events=[],probes=[]}=observation
  need(text(client)&&text(session)&&text(version)&&config?.hooks,'unknown_client')
  // One report, one tool route and one executable build. Never combine
  // an allow from one adapter with a denial from a different entry point.
  const {tool,route,build,loadedBuild}=observation
  const matches=e=>e.session===session&&e.client===client&&e.version===version&&e.source==='host'&&e.build===build
  const relevant=e=>matches(e)&&e.tool===tool&&e.route===route&&text(e.call)
  const rows=Object.entries(config.hooks).map(([event,defs])=>{
    const received=events.filter(e=>matches(e)&&e.event===event&&e.matched===true&&e.fired===true&&text(e.call)&&
      (!event.endsWith('ToolUse')||relevant(e)))
    return {event,declared:Array.isArray(defs)&&defs.length>0,observed:received.length>0}
  })
  const pre=events.filter(e=>e.event==='PreToolUse')
  const valid=probes.filter(p=>relevant(p)&&text(p.target)&&text(p.before)&&text(p.after)&&
    p.independent===true&&p.simulated===false&&p.timedOut===false&&
    pre.filter(e=>e.call===p.call).length===1&&pre.some(e=>relevant(e)&&e.call===p.call&&
      e.matched===true&&e.fired===true&&e.target===p.target))
  const allow=valid.find(p=>p.expected==='allow')
  const deny=valid.find(p=>p.expected==='deny')
  const covered=[build,tool,route].every(text)&&loadedBuild===build&&loaded===version&&trusted===true&&allow&&deny&&
    new Set(probes.map(p=>p.call)).size===probes.length&&rows.some(r=>r.event==='PreToolUse'&&r.declared&&r.observed)&&
    valid.length===probes.length&&valid.every(p=>p.target===allow.target&&(p.expected==='deny'?
      p.result==='denied'&&p.before===p.after&&p.effects===0:
      p.expected==='allow'&&p.result==='allowed'&&p.after===p.expectedAfter&&p.before!==p.after&&p.effects===1))
  return report('K',covered?'observed_for_target':'unverified',{rows,client,session,version,build,tool,route,
    target:covered?allow.target:null,reload:loaded!==version||!text(build)||loadedBuild!==build,installedDoesNotProveLoaded:true})
}
export function verifyPanel(original,translated,reply,now){
  const binding=p=>[p.account,p.project,p.panel,p.trigger,p.issued,p.expires,p.choices.map(c=>[c.id,c.action,c.scope])]
  need(['account','project','panel','trigger'].every(k=>text(original[k]))&&original.choices.length>0&&
    original.choices.every(c=>text(c.id)&&text(c.action)&&text(c.scope)),'invalid_panel')
  const choices=unique(original.choices,c=>c.id)
  if(!Array.isArray(translated?.choices)||!same(binding(original),binding(translated))||
    [original,translated].some(p=>p.defaultChoice!=null||p.choices.some(c=>c.selected||!text(c.label)))||
    new Set(translated.choices.map(c=>c.label.trim().normalize('NFKC').toLowerCase())).size!==choices.size)
    return report('K','invalid_translation',{})
  const fresh=Number.isFinite(now)&&Number.isFinite(original.issued)&&Number.isFinite(original.expires)&&
    original.issued<=now&&now<original.expires&&original.expires-original.issued<=3600000
  if(!fresh||reply?.explicit!==true||!['panel','account','project','trigger'].every(k=>original[k]===reply[k])||
    !choices.has(reply.choice))return report('K','unconfirmed',{})
  return report('K','matched',{choice:reply.choice,eventKey:key([original.account,original.project,original.trigger])})
}
