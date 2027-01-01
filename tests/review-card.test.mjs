import {chooseLocal} from './storage-fixture.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {reviewCard,reviewIndex} from '../plugins/sld/skills/sld/scripts/review-card.mjs'
import {cli,hook,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {classify} from '../plugins/sld/skills/sld/scripts/router.mjs'
import {clientEnv} from '../plugins/sld-claude/skills/sld/scripts/sld.mjs'

const script=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
const item=(key,status='处理中')=>({key,ref:'稿件 07',title:'问题 '+key,cause:'原因 '+key,action:'准备修复',status})
const first={base:0,observed:null,summary:'初稿',issues:[item('a'),item('b','待确认')]}
const rows={'01':'11:2','02':'11:3'}
const receipt={base:1,node:'11:1',rows}
function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-card-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={SLD_HOME:root},cwd=root
  chooseLocal(env)
  const call=(op,payload,section='10:1',key='pet')=>reviewCard(root,'App','FILE',
    [op,section,key,op==='show'?payload:'-'],()=>JSON.stringify(payload))
  return {root,env,cwd,call,apply:input=>call('apply',input),show:n=>call('show',n),ack:r=>call('receipt',r)}
}

test('one card from initial work through close, retirement, reopen, second close and new issue',t=>{
  const {apply,show,ack}=temp(t)
  assert.equal(show().version,0)
  assert.equal(apply(first).operation,'create')
  assert.equal(apply(first).operation,'locate')
  assert.equal(ack(receipt).synced,true)
  assert.equal(apply(first).operation,'none')
  const update=input=>apply({base:show().version,observed:'11:1',...input})
  const done=update({issues:[{id:'01',status:'已解决',action:'已换图',verification:'截图中头像清晰'}]})
  assert.deepEqual(done.affected,['01'])
  assert.equal(done.operation,'update')
  assert.equal(done.issues[1].status,'待确认')
  ack({...receipt,base:2})
  const retired=update({issues:[{key:'b',status:'已失效',reason:'新版取消此入口'}],summary:'第一次结项',closed:true})
  assert.equal(retired.counts.已失效,1)
  assert.equal(retired.closed,true)
  assert.equal(retired.issues[1].row,'11:3')
  assert.equal(retired.issues[1].reason,'新版取消此入口')
  ack({...receipt,base:3})
  assert.equal(update({closed:true,summary:'第一次结项'}).operation,'none')
  const reopened=update({issues:[{id:'01',status:'已重开',reason:'在暗色复现'}]})
  assert.equal(reopened.closed,false)
  assert.equal(reopened.issues[0].verification,undefined)
  assert.equal(show('01').issue.history[1].verification,'截图中头像清晰')
  assert.equal(show('01').issue.history[0].cause,'原因 a')
  assert.equal(show('01').issue.action,'已换图')
  const end=update({summary:'第二次结项',closed:true,issues:[
    {key:'a',status:'已解决',action:'已修复暗色',verification:'双主题通过'},item('c','待确认')]})
  assert.equal(end.node,'11:1')
  assert.equal(end.closed,true)
  assert.equal(end.summary,'第二次结项')
  assert.deepEqual(end.issues.map(i=>i.id),['01','02','03'])
  assert.deepEqual(end.affected,['01','03'])
  assert.equal(end.issues[1].reason,'新版取消此入口')
  assert.equal(show('2').issue.history.length,2)
  assert.equal(show('01').issue.history.length,4)
  assert.equal(ack({...receipt,base:5,alerts:end.alerts,rows:{...rows,'03':'11:4'}}).synced,true)
})
test('rollback invalid patches, stale writes, row replacement and ID reuse',t=>{
  const {apply,show,ack}=temp(t)
  assert.throws(()=>apply({base:0,summary:'not checked'}),/首次复盘/)
  apply(first)
  for(const bad of [{...receipt,rows:{'01':'11:2'}},{...receipt,rows:{...rows,'01':'11:3'}},
    {...receipt,node:'10:1'},{...receipt,base:0}])assert.throws(()=>ack(bad))
  ack(receipt)
  const snap=show()
  for(const patch of [
    {base:0,summary:'stale'},{remove:['01']},{observed:null},{observed:'11:6'},
    {issues:[{id:'01',status:'已失效'}]},{issues:[{id:'01',status:'已解决'}]},
    {issues:[{id:'01',status:'已重开',reason:'wrong'}]},{issues:[{id:'01',key:'oops'}]},
    {issues:[{...item('a'),key:'renamed'}]},{issues:[{id:'02',delete:true}]},{issues:[item('c'),{id:'02',status:'删除'}]},
    {issues:[{id:'09',...item('c')}]},{issues:[item('a'),item('a')]},{issues:[{id:'01',history:[]}]}
  ])assert.throws(()=>apply({base:1,...patch}))
  assert.throws(()=>ack({...receipt,rows:{...rows,'01':'11:5'}}))
  assert.throws(()=>ack({...receipt,node:'11:8'}))
  assert.deepEqual(show(),snap)
  assert.equal(apply({base:1,issues:[],summary:'初稿'}).operation,'none')
})
test('adopt existing numbers, keep gaps, preserve invalidated rows and history, do not renumber on reopen',t=>{
  const {apply,show,ack}=temp(t)
  const old=apply({base:0,summary:'已有卡',observed:'11:1',issues:[
    {id:'03',...item('a')},{id:'09',...item('b','已失效'),reason:'旧入口下线'}]})
  assert.equal(old.operation,'update')
  ack({base:1,node:old.node,rows:{'03':'11:3','09':'11:9'}})
  assert.throws(()=>apply({base:1,issues:[{id:'09',status:'处理中'}]}),/重开/)
  const next=apply({base:1,observed:old.node,issues:[{id:'09',status:'已重开',reason:'入口恢复'},item('c')]})
  assert.deepEqual(next.issues.map(i=>i.id),['03','09','10'])
  assert.equal(show('09').issue.history[0].reason,'旧入口下线')
  assert.equal(show('09').row,'11:9')
  assert.throws(()=>show('07'),/编号/)
})
test('file, project, requirement and original section isolate cards, account-local clients share lookup',t=>{
  const {root,call,apply,ack,env}=temp(t)
  apply(first);ack(receipt)
  assert.equal(reviewIndex(clientEnv(env).SLD_REVIEW_HOME,'app','FILE','02').issue.key,'b')
  assert.throws(()=>call('apply',{...first,observed:'11:1'},'20:1'),/绑定其他需求/)
  call('apply',first,'20:1')
  call('apply',first,'10:1','another')
  assert.equal(reviewIndex(root,'App','FILE','02').status,'select-requirement')
  assert.equal(reviewIndex(root,'App','FILE').cards.length,3)
  assert.equal(reviewIndex(root,'App','OTHER').cards.length,0)
  assert.equal(reviewIndex(root,'Else','FILE').cards.length,0)
})
test('review CLI and natural-language lookups leave the design task, client environment and issue status intact',t=>{
  const {root,env,cwd}=temp(t)
  const loc=pathsFor(cwd,'demo',env)
  const task={id:'t',product:'App',file:'FILE',mode:'extend',active:true,route:{mode:'design'}}
  fs.mkdirSync(loc.dir,{recursive:true})
  fs.writeFileSync(loc.file,JSON.stringify(task))
  const run=(...args)=>JSON.parse(cli(['review',...args,'--session=demo'],env,cwd))
  const write=(op,input)=>{
    const r=spawnSync(process.execPath,[script,'review',op,'10:1','pet','-','--session=demo'],
      {env:{...process.env,SLD_HOME:root,SLD_REVIEW_HOME:root},cwd,encoding:'utf8',input:JSON.stringify(input)})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  assert.equal(write('apply',first).operation,'create')
  assert.equal(write('receipt',receipt).synced,true)
  assert.equal(run('01').issue.key,'a')
  assert.equal(run().cards.length,1)
  assert.equal(classify('@sld review 02').action,'review 02')
  assert.equal(classify('@sld review this screen').mode,'design')
  for(const prompt of ['01怎么回事','01 怎么改的？','01还有点问题','@sld review 01']){
    const out=hook({hook_event_name:'UserPromptSubmit',session_id:'demo',cwd,prompt},env)
    assert.match(out.hookSpecificOutput.additionalContext,/review 01/)
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(loc.file,'utf8')),task)
  assert.equal(run('01').issue.history.length,1)
  fs.writeFileSync(loc.file,JSON.stringify({...task,active:false,report:{status:'通过'}}))
  assert.equal(run('show','10:1','pet','02').issue.key,'b')
  fs.writeFileSync(loc.file,JSON.stringify({...task,reviewOnly:true}))
  assert.throws(()=>run('apply','10:1','pet','-'),/只读/)
})

test('theme-specific ranges target screen numbers only and require matching Figma readback',t=>{
  const {apply,show,ack}=temp(t)
  const ref='稿件  浅色 01、02   深色 01、02'
  const nodes=['21:1','21:2','22:1','22:2']
  const delta={...item('avatar'),ref,links:{file:'FILE',nodes}}
  const plan=apply({...first,issues:[delta]})
  const ranges=plan.issues[0].ranges
  assert.deepEqual(ranges.map(r=>ref.slice(r.start,r.end)),['01','02','01','02'])
  assert.deepEqual(ranges.map(r=>r.target),nodes.map(value=>({type:'NODE',value})))
  const response={base:1,node:receipt.node,rows:{'01':rows['01']}}
  assert.throws(()=>ack(response),/回读/)
  assert.throws(()=>ack({...response,links:{'01':nodes.slice().reverse()}}),/回读/)
  assert.equal(show().synced,false)
  assert.equal(ack({...response,links:{'01':nodes}}).synced,true)
  assert.throws(()=>apply({base:1,issues:[{id:'01',ref:'稿件 02'}]}),/重新核实/)
  assert.equal(show('01').issue.ranges.length,4)
})
test('only current-file frame candidates are permitted and unresolved targets remain plain',t=>{
  const {apply,ack,show}=temp(t)
  const input=(file,nodes,ref='稿件 07、08')=>({...first,issues:[{...item('a'),ref,links:{file,nodes}}]})
  assert.throws(()=>apply(input('COPIED',['20:1','20:2'])),/当前文件/)
  assert.throws(()=>apply(input('FILE',['20:1','20:2'],'稿件 07–08')),/区间/)
  assert.throws(()=>apply(input('FILE',['20:1'])),/节点/)
  for(const bad of ['10:1','20:1','https://example.com/old']){
    assert.throws(()=>apply(input('FILE',['20:1',bad])),/独立稿件/)
  }
  assert.equal(show().version,0)
  const plan=apply(input('FILE',['20:1',null],'稿件 07、08 待定位'))
  assert.equal(plan.issues[0].ranges[1].target,null)
  assert.equal(ack({base:1,node:'11:1',rows:{'01':'11:2'},links:{'01':['20:1',null]}}).synced,true)
})
test('binding links to a closed legacy card does not reopen it or add an issue event',t=>{
  const {apply,ack,show}=temp(t)
  apply({...first,closed:true})
  ack(receipt)
  const link={id:'01',links:{file:'FILE',nodes:['20:1']}}
  const result=apply({base:1,observed:receipt.node,issues:[link]})
  assert.deepEqual(result.affected,['01'])
  assert.equal(result.closed,true)
  assert.equal(show('01').issue.history.length,1)
  assert.throws(()=>apply({base:2,issues:[{id:'01',links:{file:'FILE',nodes:['11:2']}}]}),/独立稿件/)
  ack({...receipt,base:2,links:{'01':['20:1']}})
  assert.equal(apply({base:2,observed:receipt.node,issues:[link]}).operation,'none')
  assert.equal(show().version,2)
})

test('manual recurrence needs a verified prior repair and exact banner receipt, not repeated edits',t=>{
  const {apply,show,ack}=temp(t)
  apply(first);ack(receipt)
  apply({base:1,issues:[{id:'01',status:'已解决',verification:'复验已通过'},{id:'02',status:'已失效',reason:'取消'}]})
  const repeated=apply({base:2,issues:['01','02'].map(id=>({id,status:'已重开',reason:'新反馈'}))})
  assert.equal(repeated.alerts.length,1)
  assert.match(repeated.alerts[0],/严重警示.*01.*复发 1 次/)
  assert.throws(()=>ack({...receipt,base:3}),/警示回读/)
  assert.throws(()=>ack({...receipt,base:3,alerts:['wrong']}),/警示回读/)
  assert(!show().synced)
  assert(ack({...receipt,base:3,alerts:repeated.alerts}).synced)
  const edit=apply({base:3,observed:receipt.node,issues:[{id:'01',reason:'补充反馈'}]})
  assert.deepEqual(edit.alerts,repeated.alerts)
  assert.equal(edit.alertsChanged,false)
})
test('acceptance-only changes advance the card once and clearing a header requires evidence',t=>{
  const {root}=temp(t)
  const ctx={lineage:'x',warnings:['未验证 · 目检','🔴 严重警示 · A001']}
  const run=(op,input)=>reviewCard(root,'App','FILE',[op,'10:1','pet','-'],()=>JSON.stringify(input),ctx)
  const card=run('apply',first)
  assert.equal(card.alerts[0],ctx.warnings[1])
  assert(run('receipt',{...receipt,alerts:card.alerts}).synced)
  assert.equal(run('apply',first).operation,'none')
  ctx.warnings=[]
  assert.throws(()=>run('receipt',{...receipt,alerts:card.alerts}),/重新 apply/)
  const update=run('apply',{base:1,observed:receipt.node})
  assert.equal(update.operation,'update')
  assert(update.alertsChanged)
  assert.deepEqual(update.affected,[])
  assert.throws(()=>run('receipt',{...receipt,base:2}),/警示回读/)
  assert(run('receipt',{...receipt,base:2,alerts:[]}).synced)
})

test('one task does not copy its own findings to a second unrelated card',t=>{
  const {root}=temp(t)
  const ctx={lineage:'id-1',warnings:['🟠 重点警示 · A001']}
  const run=(key,options)=>reviewCard(root,'App','FILE',['apply','10:1',key,'-'],()=>JSON.stringify(first),options)
  assert.deepEqual(run('one',ctx).alerts,ctx.warnings)
  const unrelated=run('two',ctx)
  assert(unrelated.checksElsewhere)
  assert.deepEqual(unrelated.alerts,[])
})
test('CLI forwards actual verification warnings without copying repair notes into the canvas plan',t=>{
  const {root,env,cwd}=temp(t)
  const loc=pathsFor(cwd,'demo',env)
  const state={id:'task-1',product:'App',file:'FILE',mode:'extend',active:true,route:{mode:'design'},
    verification:{gap:'1:2 缺少截图'},inspections:[{id:'A001',level:3,rule:'width',node:'1:4',
    status:'open',occurrences:2,repairs:1,failedRepairs:0,events:[{kind:'repair',method:'local notes only'}]}]}
  fs.mkdirSync(loc.dir,{recursive:true})
  fs.writeFileSync(loc.file,JSON.stringify(state))
  const result=spawnSync(process.execPath,[script,'review','apply','10:1','pet','-','--session=demo'],
    {cwd,encoding:'utf8',env:{...process.env,SLD_HOME:root,SLD_REVIEW_HOME:root},input:JSON.stringify(first)})
  assert.equal(result.status,0,result.stderr)
  const card=JSON.parse(result.stdout)
  assert.match(card.alerts[0],/严重警示.*修复后复发 1 次/)
  assert.match(card.alerts[1],/缺少截图/)
  assert(!result.stdout.includes('local notes only'))
})
