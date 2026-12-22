import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {feedback,feedbackQuestion,observed,record,reviewData,sampleRuntime} from '../plugins/sld/skills/sld/scripts/review.mjs'
import {memory} from '../plugins/sld/skills/sld/scripts/memory.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {clientEnv} from '../plugins/sld-claude/skills/sld/scripts/sld.mjs'

function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-reviews-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return {SLD_HOME:root}
}
test('review is a standalone action, ordinary screen reviews stay in design',()=>{
  for(const cmd of ['@SLD REVIEW','/sld review','Use SLD review\nActivate the sld skill and follow the selected workflow.',
    '[@SLD · SelfLearningDesign](plugin://sld@selflearning-design) review']){
    assert.deepEqual(classify(cmd,'prd'),{action:'review'})
  }
  assert.equal(classify('@sld review this screen').mode,'design')
  assert.equal(classify('@sld feedback off').action,'feedback off')
  assert.equal(classify('review this prototype').mode,'prd')
})
test('same-turn tool metadata, model switches, new turn unknown and private memory round-trip',t=>{
  const env=temp(t),s={id:'task',mode:'extend',active:true,rev:1}
  const a=observed('codex',{originator:'Codex Desktop',model:'a',effort:'medium',cli_version:'1.2.3',
    prompt:'private',model_provider:'vendor',tool_input:'private'})
  record(s,a,'draft')
  record(s,observed('codex'),'draft')
  record(s,observed('codex',{model:'b'}),'verification')
  record(s,a,'verification')
  record(s,observed('codex'),'request',true)
  assert.deepEqual(s.reviewRuntime.map(x=>x.model),['a','b','a','unknown'])
  assert.equal(s.reviewRuntime[1].effort,'unknown')
  assert.equal(s.reviewRuntime[0].clientVersion,'unknown')
  assert.equal(s.reviewRuntime[0].application,'Codex Desktop')
  assert.equal(s.reviewRuntime[0].cliVersion,'1.2.3')
  assert.equal(reviewData(s).groups.length,4)
  assert.equal(observed('cursor',{model:'sk-abcdef'}).model,'unknown')
  assert.equal(observed('claude',{model:'/Users/secret'}).model,'unknown')
  const stamp=memory(env,'Demo').stamp
  memory(env,'Demo','save',[stamp,'summary','note',s.reviewRuntime])
  const note=memory(env,'Demo','review',['1']).message
  assert.doesNotMatch(note,/private|tool_input|prompt/)
  assert.deepEqual(JSON.parse(note.split('SLD environment ')[1]),s.reviewRuntime)
  const next=memory(env,'Demo').stamp
  memory(env,'Demo','save',[next,'summary','-',s.reviewRuntime])
  assert.throws(()=>memory(env,'Demo','review',['2']),/找不到/)
})
test('only current structure probes count, no opinions, credentials or raw material',()=>{
  const s={id:'task',active:true,mode:'extend',file:'private',source:{id:'a'},rev:2,
    ui:{file:'private',targets:[{root:'A'},{root:'B'}],version:'a',nonce:'x'},
    audit:{nonce:'x',rev:2,results:{A:{visual:{status:'不通过',detail:'ugly'},structure:{call:'a',errors:[]}},
    B:{structure:{call:'b',errors:['private']}},C:{structure:{call:'c',errors:['extra']}}}}}
  assert.deepEqual(reviewData(s).structure,{checked:2,failed:1})
  assert.doesNotMatch(JSON.stringify(reviewData(s)),/ugly|private|extra/)
  s.rev++
  assert.deepEqual(reviewData(s).structure,{checked:0,failed:0})
})
test('owner, missing repo or network failures never fall back to sharing',t=>{
  const env=temp(t)
  assert.equal(feedback(env,'ask',key=>{assert.equal(key,'user');return {id:1,login:'Bluenessdrops'}}).route,'private')
  assert.equal(feedback(env,'ask',()=>{throw Error('offline')}).route,'local')
  assert.equal(feedback(env,'on',key=>key==='user'?{id:2,login:'test'}:null).route,'local')
  assert.deepEqual(fs.readdirSync(env.SLD_HOME),[])
})
test('first share prompt keeps both choices, privacy, public visibility and purpose in both languages',()=>{
  const zh=feedbackQuestion('zh-CN'),en=feedbackQuestion('en')
  assert.deepEqual(zh.options,['仅自己保留','同意帮助改进SLD'])
  assert.deepEqual(en.options,['Keep to myself','I agree to help improve SLD'])
  for(const tag of ['zh_Hant_TW','zh-HK','zh'])assert.deepEqual(feedbackQuestion(tag),zh)
  for(const tag of ['en-US','fr-FR','ja-JP',undefined])assert.deepEqual(feedbackQuestion(tag),en)
  for(const text of ['公开分享反馈','帮助 SLD 变得更好用','不会擅自读取','不会随反馈上传','本次及以后','复盘检查统计','脱敏后的经验摘要','其他人也能看到'])assert.ok(zh.title.includes(text))
  for(const text of ['publicly','make SLD easier','without permission','this request and future','review check counts','de-identified lesson','you and anyone else'])assert.ok(en.title.includes(text))
  for(const {title} of [zh,en]){
    assert.ok(title.includes('https://github.com/Bluenessdrops/SelfLearningDesign-Feedback'))
    assert.ok(title.includes('https://sld-feedback-intake.tastybush64.chatgpt.site'))
    assert.ok(title.includes('@sld feedback off'))
  }
})

test('community asks once per account, destination and scope. Decisions span local client profiles',t=>{
  const env=temp(t)
  let id=5,repo=3
  const api=(key,payload)=>{
    assert.equal(payload,undefined)
    return key==='user'?{id,login:'user'}:{id:repo,owner:{id:1},full_name:'Bluenessdrops/SelfLearningDesign-Feedback',
      visibility:'public',private:false,has_issues:true}
  }
  const ask=()=>feedback(env,'ask',api).consent
  assert.equal(feedback(env,'status',api).consent,'unset')
  assert.equal(ask(),'ask-once')
  assert.equal(ask(),'off')
  feedback(env,'on',api)
  assert.equal(feedback(clientEnv(env),'ask',api).consent,'on')
  feedback(env,'off',api)
  assert.equal(ask(),'off')
  id++
  assert.equal(ask(),'ask-once')
  repo++
  assert.equal(ask(),'ask-once')
})

test('a repeated Codex snapshot cannot replay earlier models as verification or review work',()=>{
  const s={rev:1}
  const snapshot={start:'t1',environment:{client:'Codex Desktop',cliVersion:'1.2.3',
    provider:'vendor',models:[{model:'a',effort:'low'},{model:'b',effort:'high'}]}}
  sampleRuntime(s,snapshot,'draft')
  sampleRuntime(s,snapshot,'draft')
  sampleRuntime(s,snapshot,'verification')
  snapshot.environment.models.push({model:'c',effort:'low'})
  sampleRuntime(s,snapshot,'review')
  sampleRuntime(s,{start:'t2',environment:{...snapshot.environment,models:[{model:'unknown'}]}},'review')
  assert.deepEqual(s.reviewRuntime.map(r=>[r.turn,r.phase,r.model]),[
    [1,'draft','a'],[1,'draft','b'],[1,'verification','b'],[1,'review','c'],[2,'review','unknown']])
})

const guestLookup=key=>key==='user'?{guest:true}:{id:1507096274,owner:{id:38276497},
  full_name:'Bluenessdrops/SelfLearningDesign-Feedback',visibility:'public',private:false,has_issues:true}
function active(mode='prd'){
  return {id:'private-task',mode,active:true,product:'Secret product',file:'FigmaKey',prompt:'private message',rev:9,
    reviewRuntime:[{turn:1,rev:9,phase:'draft',client:'codex',model:'gpt-5.4',provider:'openai',
      effort:'high',sld:'0.15.0',clientVersion:'0.1.2',cliVersion:'0.2.3',prompt:'do not disclose'},
      {turn:2,rev:9,phase:'review',client:'agy',model:'internal-project-name',provider:'private-organization'}]}
}
test('no-login sharing asks once, excludes identifiers and separates review destinations',t=>{
  const env=temp(t),posts=[]
  const send=(state)=>feedback(env,'submit',guestLookup,state,(url,body)=>{
    assert.equal(url,'https://sld-feedback-intake.tastybush64.chatgpt.site/api/reviews')
    posts.push(body)
    return {queued:true,id:body.id}
  })
  assert.equal(send(active()).consent,'unset')
  assert.equal(feedback(env,'ask',guestLookup).consent,'ask-once')
  assert.equal(send(active()).consent,'off')
  assert.equal(feedback(env,'ask',guestLookup).consent,'off')
  assert.equal(posts.length,0)
  feedback(env,'on',guestLookup)
  assert.equal(send(active()).folder,'prd/review/')
  assert.equal(send(active()).state,'already-queued')
  assert.equal(send(active('extend')).folder,'design/review/')
  assert.equal(posts.length,2)
  assert.deepEqual(posts.map(p=>p.report.workflow),['prd','design'])
  assert.deepEqual(posts[0].report.environment.map(e=>e.model),['gpt-5.4','unknown'])
  assert.doesNotMatch(JSON.stringify(posts),/private|internal|Secret|FigmaKey|disclose|"turns"|"prompt"|"rev"/)
  feedback(env,'off',guestLookup)
  assert.equal(send(active()).consent,'off')
  assert.equal(posts.length,2)
})

test('private bindings and uncertain receipts never fall back to another public post',t=>{
  const env=temp(t)
  feedback(env,'on',guestLookup)
  const submit=(state,post=assert.fail)=>feedback(env,'submit',guestLookup,state,post)
  for(const change of [{reviewOnly:true},{moved:true},{pending:true},{active:false},{mode:'bad'},{route:{mode:'design'}}]){
    assert.equal(submit({...active(),...change}).state,'local')
  }
  assert.equal(submit(active(),()=>{throw Error('ambiguous')}).state,'uncertain')
  assert.equal(submit(active()).state,'uncertain')
  fs.mkdirSync(path.join(env.SLD_HOME,'memory'))
  fs.writeFileSync(path.join(env.SLD_HOME,'memory','target.json'),'{}')
  assert.equal(submit(active('concept')).route,'private')
  assert.equal(feedback(clientEnv(env),'ask',assert.fail).route,'private')
})
test('offline opt-out disables submission until the user opts in again',t=>{
  const env=temp(t)
  feedback(env,'on',guestLookup)
  feedback(env,'off',()=>{throw Error('offline')})
  assert.equal(feedback(env,'submit',guestLookup,active(),assert.fail).consent,'off')
  assert.equal(feedback(env,'ask',guestLookup).consent,'off')
  assert.equal(feedback(env,'on',guestLookup).consent,'on')
})
