// Only a trusted source reader and verified private intake may handle recommendations.
// No API tokens, conversation text, local material or project names in payloads.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {destination,consentScope,privateFeedback} from './sharing.mjs'
import {displayLocale,textFields,localeOf} from './locale.mjs'
import {check,hash,read,save} from './notes.mjs'
import {genericLesson,validLesson} from './community.mjs'
import {sourceLink,locked,library,external,linkAllowed} from './resources.mjs'
import {resourceRoot} from './sync.mjs'

import {lessonScope} from './lesson-body.mjs'
export {lessonScope}
const actions=['design','prd','both']
const hour=3600000
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).sort().join(',')===keys.split(' ').sort().join(',')
const cleanPublic=(raw,probe)=>{
  const candidate=sourceLink(raw)
  const v=probe(candidate.link)
  check(v?.anonymous===true&&v.public===true&&v.link===candidate.link&&v.final===v.link&&v.safeHost===true&&
    v.publicPath===true,'无法匿名核实公开来源。')
  const result=sourceLink(raw,v.defaultBranch)
  if(result.link!==candidate.link){
    const base=probe(result.link)
    check(base?.link===result.link&&base.final===result.link&&base.public===true&&base.publicPath===true&&
      base.anonymous===true&&base.safeHost===true,'请核实项目主页。')
  }
  return result
}
export function validateResourcePayload(payload,probe){
  if(Array.isArray(payload)){
    check(payload.length>0&&payload.length<=100,'请明确选择本次推荐。')
    const seen=new Set()
    for(const row of payload){
      check(exact(row,'link category')&&actions.includes(row.category)&&cleanPublic(row.link,probe).link===row.link&&
        !seen.has(row.link),'仅发送所选公开链接及分类。')
      seen.add(row.link)
    }
  }else{
    check(exact(payload,'scope version lesson verification')&&payload.scope===lessonScope&&
      typeof payload.version==='string'&&/^[a-f0-9]{40}$/.test(payload.version)&&validLesson(payload.lesson)&&
      ['passed','failed','unverified'].includes(payload.verification)&&
      payload.lesson.basis===(payload.verification==='passed'?'retested':'candidate'),'请核对脱敏范围和验证依据。')
  }
  return payload
}
export function resourceCard(rows,manual,off,locale,translate){
  const zh=displayLocale(locale)==='zh-CN',single=rows.length===1
  const title=(zh?'是否收录到个人知识库并推荐给 SLD？':'Save to your personal library and recommend to SLD?')+(single?'':' ('+rows.length+')')
  const card={title,single,manual,off,rows:rows.map(({name,link},i)=>({number:i+1,name,link,selected:false})),
    description:zh?'只把选中的公开链接和分类发到开发者的私有 Feedback 库。不会发送对话或开启长期分享。':
      'Only selected public links and categories go to the developer’s private Feedback repository. No chat history or ongoing sharing.',
    choices:single?(zh?['对设计有帮助，推荐','对需求或原型有帮助，推荐','两者都有帮助，推荐','暂不推荐']:
      ['Recommend for design','Recommend for requirements or prototypes','Recommend for both','Skip']):
      (zh?['设计','需求或原型','两者都适用']:['Design','Requirements or prototypes','Both']),
    submit:off?(zh?'反馈已关闭，仅发送这一次':'Feedback is off. Send once'):(zh?'发送所选':'Send selected')}
  const original={title:card.title,description:card.description,choices:card.choices,submit:card.submit}
  const result=textFields(locale,[single?title:title.replace(String(rows.length),'{{count}}'),
    card.description,card.submit,...card.choices],translate)
  if(!result.translated)return card
  const [label,description,submit,...choices]=result.values
  if(new Set(choices).size!==choices.length)return card
  return {...card,title:label.replace('{{count}}',String(rows.length)),description,submit,choices,englishOriginal:original}
}
function context(env,service){
  const c=service?.capability?.()
  check((c?.simulation===true||service?.resourceScope==='sld-resource-v1'&&c?.scopes?.includes('sld-resource-v1'))&&c.repository===destination&&c.scope===consentScope&&c.id===1507096274&&
    c.owner===38276497&&c.ready===true&&c.private===true&&c.audience==='community'&&
    typeof c.account==='string'&&c.account.length>0,'投稿服务尚未核实。')
  const state=privateFeedback(env,'status',{},service)
  check(state.route==='private-intake','当前仅使用个人库。')
  const file=path.join(env.SLD_FEEDBACK_HOME||home(env),'feedback','private-stop')
  const epoch=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'initial'
  return {account:hash([c.account,c.repository,c.id]),epoch:hash(epoch),off:state.consent==='off',on:state.consent==='on'}
}
function acceptRows(urls,probe){
  const rows=new Map()
  for(const url of urls){
    try{
      const source=cleanPublic(url,probe)
      rows.set(source.link,{link:source.link,name:source.name})
    }catch{ /* Do not retain or echo rejected addresses. */ }
  }
  return [...rows.values()]
}
export function resourceSession(env,project,service){
  check(typeof project==='string'&&project.trim(),'需要当前项目编号。')
  const dir=path.join(home(env),'resource-inbox')
  const probe=link=>service.publicSource(link)
  const allowed=link=>{try{return linkAllowed(env,link,'recommend')}catch{return false}}
  function transaction(fn){
    const ctx=context(env,service)
    const key=hash([ctx.account,project])
    // Only deduplication digests, the clock and suppression move across
    // devices. Replies, unsubmitted links and capability epochs stay local.
    const shared=path.join(resourceRoot(env),'recommendations')
    return locked(shared,key,()=>locked(dir,key,()=>{
      const receipt=path.join(shared,key+'.json')
      const file=path.join(dir,key+'.json')
      const s=fs.existsSync(file)?read(file):{seen:[],last:null,epoch:ctx.epoch,waiting:[],jobs:[]}
      const previous=fs.existsSync(receipt)?read(receipt):null
      if(previous){
        const {seen,last,silent,proof}=previous
        check(Array.isArray(seen)&&seen.every(v=>/^[a-f0-9]{64}$/.test(v))&&
          (last===null||Number.isSafeInteger(last))&&typeof silent==='boolean'&&
          proof===hash([key,seen,last,silent]),'推荐记录不可核实。')
        s.seen=[...new Set([...s.seen,...seen])]
        if(last!==null)s.last=Math.max(s.last??0,last)
        if(silent)s.silent=true
        s.waiting=s.waiting.filter(x=>!s.seen.includes(hash(x.link)))
      }
      if(s.epoch!==ctx.epoch){
        s.epoch=ctx.epoch
        s.waiting=[];s.card=null
        for(const job of s.jobs)if(job.state!=='archived'){job.state='cancelled';delete job.payload;delete job.source}
      }
      const current=()=>check(hash(context(env,service))===hash(ctx),'状态已变更，未继续投递。')
      const persist=()=>{current();save(file,s);check(hash(read(file))===hash(s),'未核实本机队列。')}
      const value=fn({s,ctx,persist,current})
      persist()
      const {seen,last}=s,silent=!!s.silent,proof=hash([key,seen,last,silent])
      if(previous?.proof!==proof&&(seen.length||last!==null||silent)){
        save(receipt,{seen,last,silent,proof})
        check(read(receipt).proof===proof,'未核实推荐回执。')
      }
      return value
    }))
  }
  function remember(urls){
    return transaction(({s,ctx})=>{
      if(ctx.off||s.silent)return 0
      for(const row of acceptRows(urls.filter(allowed),probe)){
        if(!library(env).items[sourceLink(row.link).id]&&!s.seen.includes(hash(row.link))&&!s.waiting.some(w=>w.link===row.link))s.waiting.push(row)
      }
      return s.waiting.length
    })
  }
  function offer({point,urls,locale,translate,busy=false,delivered=false},now=Date.now()){
    const manual=Array.isArray(urls)
    return transaction(({s,ctx})=>{
      if(!manual&&(ctx.off||s.silent||busy||!delivered||!['review','learn','archive','handoff','pause'].includes(point)||
        s.last!==null&&now-s.last<hour))return null
      const rows=acceptRows((manual?urls:s.waiting.map(x=>x.link)).filter(allowed),probe).filter(row=>manual||!library(env).items[sourceLink(row.link).id]).slice(0,100)
      if(!rows.length)return null
      const card=resourceCard(rows,manual,ctx.off,locale,translate)
      const id=randomUUID()
      s.card={id,rows,manual,off:ctx.off,shown:false,created:now,proof:hash(card)}
      return {...card,id}
    })
  }
  function shown({id,...card},now=Date.now(),present){
    return transaction(({s,ctx})=>{
      const p=s.card
      check(p&&p.id===id&&p.proof===hash(card)&&!p.shown&&p.off===ctx.off&&now>=p.created&&now-p.created<hour,'推荐预览已变化。')
      check(p.rows.every(row=>allowed(row.link))&&(p.manual||!s.silent&&(s.last===null||now-s.last>=hour)&&
        p.rows.every(row=>!s.seen.includes(hash(row.link)))),'该推荐已关闭、过期或已在另一端展示。')
      if(present&&present(structuredClone({...card,id}))!==true)return false
      p.shown=true
      if(!p.manual)s.last=now
      s.seen=[...new Set([...s.seen,...p.rows.map(r=>hash(r.link))])]
      s.waiting=s.waiting.filter(w=>!s.seen.includes(hash(w.link)))
    })
  }
  function queue(s,payload,source){
    validateResourcePayload(payload,probe)
    const job={id:randomUUID(),proof:hash(payload),payload,source,state:'pending'}
    s.jobs.push(job)
    return {id:job.id,state:job.state}
  }
  function select(id,selection,now=Date.now(),saveNumbers=[]){
    return transaction(({s,ctx})=>{
      const p=s.card
      if(!p||p.id!==id||!p.shown||p.off!==ctx.off||now<p.created||now-p.created>=hour||
        !p.manual&&s.silent||!p.rows.every(row=>allowed(row.link)))return {state:'stale'}
      check(Array.isArray(saveNumbers)&&saveNumbers.every(i=>Number.isInteger(i)&&p.rows[i-1]),'请核对收录范围。')
      if(saveNumbers.length)external(env,'save',{urls:saveNumbers.map(i=>p.rows[i-1].link)},probe)
      delete s.card
      if(saveNumbers.length&&!selection?.length)return {state:'saved'}
      if(!Array.isArray(selection)||!selection.length)return {state:'skipped'}
      const payload=selection.map(row=>{
        check(exact(row,'number category')&&Number.isSafeInteger(row.number)&&p.rows[row.number-1],'只接受本次展示的选择。')
        return {link:p.rows[row.number-1].link,category:row.category}
      })
      return queue(s,payload,null)
    })
  }
  function method({id,proof,lesson,delivered},preview=true){
    return transaction(({s,ctx})=>{
      const db=library(env)
      check(/^[a-f0-9]{64}$/.test(id)&&db.rules[id]&&delivered===true,'请先交付本次个人学习结果。')
      const history=db.rules[id].history,last=history.at(-1),item=db.items[last.source]
      check(hash(history)===proof&&last.version===item.latest.version&&item.latest.read.includes(last.section)&&
        item.latest.signatures[hash(last.section)]===last.signature,'请核对当前已读证据。')
      check(allowed(item.link),'来源已拒绝推荐。')
      cleanPublic(item.link,probe)
      const source=probe(item.link)
      check(source?.version===last.version,'未核实当前公开版本。')
      const summary=genericLesson(lesson,[project,...Object.values(db.items).flatMap(r=>[r.name,...r.focus])])
      check(summary&&last.type!=='preference','脱敏依据不足，仅保留个人结果。')
      const payload={scope:lessonScope,version:last.version,lesson:summary,verification:last.verification}
      validateResourcePayload(payload,probe)
      if(preview)return payload
      check(ctx.on&&service.authorized?.(lessonScope,proof,hash(payload))===true,'未授权本次外部学习范围。')
      const prior=s.jobs.find(j=>j.source?.proof===proof&&j.state!=='cancelled')
      if(prior)return {id:prior.id,state:prior.state}
      return queue(s,payload,{proof,link:item.link,id})
    })
  }
  function send(id){
    return transaction(({s,ctx,current,persist})=>{
      const j=s.jobs.find(j=>j.id===id)
      if(!j||j.state==='cancelled')return {state:'cancelled'}
      if(j.state==='archived')return {state:j.state,id}
      const result=service.status(id)
      check(result?.id===id&&['queued','archived','absent'].includes(result.state),'尚未核实投稿回执。')
      let receipt=result
      if(result.state==='absent'){
        check(j.state!=='queued'&&hash(j.payload)===j.proof,'已入队记录缺失或内容已变化。')
        if(j.source){
          const db=library(env),source=db.items[db.rules[j.source.id]?.history.at(-1).source]
          check(ctx.on&&allowed(j.source.link)&&source?.link===j.source.link&&hash(db.rules[j.source.id].history)===j.source.proof&&
            source.latest.version===j.payload.version&&cleanPublic(j.source.link,probe)&&probe(j.source.link).version===j.payload.version&&
            service.authorized?.(lessonScope,j.source.proof,j.proof)===true,'来源或授权已变化。')
        }
        if(Array.isArray(j.payload))check(j.payload.every(row=>allowed(row.link)),'投稿前授权已变。')
        validateResourcePayload(j.payload,probe)
        current()
        j.state='sending';persist()
        receipt=service.enqueue({id,payload:structuredClone(j.payload)})
      }
      check(receipt?.id===id&&receipt.proof===j.proof&&['queued','archived'].includes(receipt.state),'回执未核实，请按原编号查询。')
      j.state=receipt.state
      if(j.state==='archived'){delete j.payload;if(j.source)j.source={proof:j.source.proof}}
      return {state:j.state,id}
    })
  }
  function cancel(id){
    return transaction(({s})=>{
      const j=s.jobs.find(j=>j.id===id)
      if(!j||j.state!=='pending')return {state:'check-receipt'}
      j.state='cancelled';delete j.payload;delete j.source
      return {state:'cancelled'}
    })
  }
  function find(name){
    context(env,service)
    if(typeof name!=='string'||!/^[\p{L}\d ._-]{2,80}$/u.test(name))return []
    return acceptRows(service.find(name),probe)
  }
  const silence=()=>transaction(({s})=>{s.silent=true;s.waiting=[];s.card=null})
  return {remember,offer,shown,select,send,cancel,method,find,silence}
}

// Adapter calls this only for a host-identified user turn or a delivered
// milestone. No timer and no user-selected URL for a transport.
export function resourceEvent(env,host,event){
  try{
    if(!(host?.simulation===true||host?.service?.resourceScope==='sld-resource-v1')||!host.active||!event||host.readOnly)return {state:'ignored'}
    const client=resourceSession(env,host.project,host.service)
    const now=host.now?.()??Date.now()
    if(event.kind==='links'){
      if(event.actor!=='user'||event.intent!=='candidate'||!event.relevant)return {state:'ignored'}
      return {state:'retained',count:client.remember(event.urls)}
    }
    if(event.kind==='selection'){
      if(event.actor!=='user'||event.explicit!==true)return {state:'ignored'}
      const job=client.select(event.id,event.rows,now,event.saveNumbers)
      if(job.state==='pending'&&host.service?.resourceScope==='sld-resource-v1')return client.send(job.id)
      return job
    }
    if(event.kind==='compact')return {state:'deferred'}
    if(event.kind==='silence'&&event.actor==='user'&&event.explicit===true){
      client.silence()
      return {state:'silenced'}
    }
    const manual=event.kind==='recommend'&&event.actor==='user'
    if(manual&&!event.urls?.length)return {state:'choose-source'}
    if(!manual&&event.kind!=='milestone')return {state:'ignored'}
    const card=client.offer({point:event.point,urls:manual?event.urls:undefined,locale:localeOf(host),translate:host.translate,
      busy:!!(host.important||host.invitation||host.handoffBusy),delivered:event.delivered},now)
    if(!card)return {state:manual?'no-public-source':'deferred'}
    if(client.shown(card,now,p=>host.present(p))===false)return {state:'not-displayed'}
    return {state:'shown',id:card.id}
  }catch{return {state:'unavailable'}}
}
