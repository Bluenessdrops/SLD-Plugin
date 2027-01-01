import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveRules,comparePlan,reviewFocus} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {renderRules,ruleChecks} from '../plugins/sld/skills/sld/scripts/rules.mjs'

const at=n=>new Date(Date.UTC(2026,11,15,0,0,n)).toISOString()
const projectId='local-project',mode='general'
const scope={decisionId:'H10',target:'Feedback',aspect:'priority',condition:'default'}
const subject=patch=>({...scope,...patch})
const event=(n,patch={})=>({projectId,mode,scope,kind:'user',revision:'r'+n,state:'confirmed',
  value:'排期'+n,reason:'按原决定处理',source:{version:'doc-v'+n,section:'goals',paragraph:n},
  issuedAt:at(n),effectiveAt:at(n),recordedAt:at(n),supersedes:[],...patch})
const one=event(1,{value:'先做反馈'})
const delay=event(2,{state:'deferred',value:'先改核心，Feedback 后移',supersedes:['r1']})
const revoke=event(3,{state:'revoked',value:'撤回操作',supersedes:['r2']})
const source=(revisions,valid=12,known=12)=>({projectId,mode,revisions,validAt:at(valid),knownAt:at(known)})
const view=(...rows)=>resolveRules(source(rows))
const only=(...rows)=>view(...rows).rules[0]
const propose=r=>({scope:r.scope,value:r.current.value,basis:r.basis})
const note=kind=>({kind,revision:kind,scope,projectId,mode,issuedAt:at(3),recordedAt:at(4),
  value:'我会发布',reason:'尚未交付',source:one.source})

test('scheduling Feedback later keeps H10, the engineering milestone and the denial of sending',()=>{
  const task=event(4,{scope:subject({aspect:'task'}),value:'保留 H10'})
  const send=event(5,{scope:subject({aspect:'send'}),state:'rejected',value:'禁止外发'})
  const dev=event(6,{scope:subject({decisionId:'H49',target:'engineering'}),value:'工程第一批未验收'})
  const initial=source([one,task,send,dev])
  const result=resolveRules(initial,[delay])
  assert.deepEqual(result.pending,[{scope,state:'deferred',value:delay.value,missing:[]}])
  assert.deepEqual(result.rules.filter(x=>x.scope.aspect!=='priority'||x.scope.target!=='Feedback'),
    view(task,send,dev).rules)
  assert.equal(result.writePermission,false)
  assert.deepEqual(one.supersedes,[])
})
test('a local exception remains effective across changes to the default',()=>{
  const entry=event(5,{scope:subject({condition:'author_request'}),value:'仅本机检查'})
  const a=propose(only(entry))
  const r=comparePlan(source([entry,one,delay,revoke]),[entry.scope],[a])
  assert.equal(r.status,'consistent')
  assert.equal(r.writePermission,false)
})
test('a withdrawn action never falls back to its confirmed grandparent',()=>{
  const r=only(revoke,one,delay)
  assert.equal(r.state,'revoked')
  assert.deepEqual(r.replaced,['r1','r2'])
  assert.deepEqual(view(one,delay,revoke).pending,[])
})
test('a new authorized correction naming the withdrawal can restore the decision',()=>{
  assert.equal(only(one,delay,revoke,event(4,{supersedes:['r3']})).current.revision,'r4')
})
test('late original cannot revive a revoked instruction',()=>{
  const late={...one,recordedAt:at(6)}
  const r=resolveRules(source([revoke,delay,late],4,4)).rules[0]
  assert.equal(r.state,'incomplete')
  assert.equal(r.current,null)
  assert.deepEqual(r.missing,['r1'])
  assert.equal(only(revoke,delay,late).state,'revoked')
})
test('unlinked late message creates a hold, never a replacement',()=>{
  assert.equal(only(one,delay,revoke,event(5,{issuedAt:at(1)})).state,'conflict')
})
test('knowledge time and retroactive effect are independent',()=>{
  const retro={...delay,recordedAt:at(9),effectiveAt:at(1)}
  assert.equal(resolveRules(source([one,retro],2,7)).rules[0].state,'confirmed')
  assert.equal(resolveRules(source([one,retro],2,9)).rules[0].state,'deferred')
})
test('scheduled changes do not invalidate early and take effect on the boundary',()=>{
  const later={...delay,effectiveAt:at(8)}
  const x=resolveRules(source([one,later],7))
  assert.equal(x.nextChange,at(8))
  assert.equal(x.rules[0].basis,only(one).basis)
  assert.equal(resolveRules(source([one,later],8)).rules[0].state,'deferred')
  assert.equal(view(one,later).nextChange,null)
})
test('an explicit correction can cancel a future amendment before it starts',()=>{
  const later={...delay,effectiveAt:at(20)}
  assert.equal(only(one,later,revoke).state,'revoked')
  assert.equal(view(one,later,revoke).nextChange,null)
  assert.equal(resolveRules(source([one,later,revoke],20)).rules[0].state,'revoked')
})
test('future-only records are not current',()=>{
  const result=only({...one,effectiveAt:at(30)})
  assert.equal(result.state,'scheduled')
  assert.equal(result.current,null)
})
test('sibling conflict does not apply to another subject and needs both tips to resolve',()=>{
  const sibling=event(4,{supersedes:['r1']})
  const other=event(7,{scope:subject({target:'Core'})})
  const rows=[one,delay,sibling]
  assert.deepEqual(view(other,...rows).rules.find(x=>x.scope.target==='Core'),only(other))
  assert.equal(only(...rows).current,null)
  assert.equal(only(...rows,event(5,{supersedes:['r4']})).state,'conflict')
  const fixed=event(6,{supersedes:['r4','r2']})
  assert.equal(only(fixed,...rows).current.revision,'r6')
  assert.deepEqual(fixed.supersedes,['r4','r2'])
})
test('history, questions and digest are independent of delivery order and duplicates',()=>{
  const rows=[one,delay,revoke,note('promise'),event(9,{scope:subject({condition:'local'})})]
  const reference=view(...rows)
  function permute(pending,list=[]){
    if(!pending.length){assert.deepEqual(view(...list,one),reference);return}
    pending.forEach((row,i)=>permute(pending.filter((_,j)=>j!==i),[...list,row]))
  }
  permute(rows)
  assert.equal(view({...one,scope:{...scope}},one).history.length,1)
})
test('speaker identity is separate from the text of a claim',()=>{
  const r=view(note('promise'),note('hypothesis'))
  assert.equal(r.notes.length,2)
  assert.deepEqual(r.rules,[])
  assert.equal(only(one,...r.notes).basis,only(one).basis)
  assert.match(renderRules(r).join("\n"),/助手承诺/)
  assert.match(renderRules(r).join("\n"),/假设/)
})
test('two claims cannot manufacture a supersession relation',()=>{
  assert.throws(()=>view(note('promise'),event(5,{supersedes:['promise']})),/wrong_predecessor/)
  assert.throws(()=>view({...note('hypothesis'),state:'confirmed'}),/invalid_revision/)
})
test('reader can recover scope, source, rationale, replacement and future change',()=>{
  const r=view(one,delay,{...revoke,effectiveAt:at(20)}),md=renderRules(r).join("\n")
  for(const v of ['Feedback','替代 r1','已替代','doc-v2 / goals / 第 2 段',delay.reason,at(20),at(1),'暂缓'])
    assert.ok(md.includes(v),v)
  assert.equal(ruleChecks(r).length,2)
  for(const c of ruleChecks(r))assert.ok(md.includes(c.quote))
})
test('an unchanged value with changed authority still invalidates the previous plan',()=>{
  const latest=event(7,{value:one.value,supersedes:['r1']})
  const a=propose(only(one))
  const r=comparePlan(source([one,latest]),[scope],[a])
  assert.deepEqual(r.invalidate,[scope])
  assert.equal(r.differences[0].reason,'stale')
  assert.equal(r.writePermission,false)
})
test('required subjects are independent, omission and expansion are separate differences',()=>{
  const extra=event(5,{scope:subject({condition:'exception'})})
  const r=comparePlan(source([one,extra]),[scope],[propose(only(extra))])
  assert.deepEqual(r.differences.map(x=>x.reason),['outside_scope','omitted'])
})
test('a plan cannot overwrite the required value or supply its own grant',()=>{
  const act=propose(only(one))
  assert.equal(comparePlan(source([one]),[scope],[{...act,value:'取消 Feedback'}]).differences[0].reason,'mismatch')
  assert.throws(()=>comparePlan(source([one]),[scope],[{...act,authorized:true}]),/invalid_action/)
  assert.equal(only(one).current.value,one.value)
})
test('an unknown subject and a note with no decision cannot pass',()=>{
  assert.equal(comparePlan(source([note('promise')]),[scope],[]).differences[0].reason,'unknown')
})
test('empty or duplicated requirements do not establish coverage',()=>{
  const a=propose(only(one))
  assert.throws(()=>comparePlan(source([one]),[],[]),/empty_plan_scope/)
  assert.throws(()=>comparePlan(source([one]),[scope,scope],[a]),/duplicate_scope/)
  assert.throws(()=>comparePlan(source([one]),[scope],[a,a]),/duplicate_action/)
})
for(const state of ['open','rejected','deferred','revoked']){
  test(state+' does not let a formerly correct plan continue',()=>{
    const r=comparePlan(source([one,{...delay,state}]),[scope],[propose(only(one))])
    assert.equal(r.status,'recheck')
    assert.deepEqual(r.differences,[{scope,reason:state}])
  })
}
for(const [name,patch,reason] of [
  ['wrong project',{projectId:'other'},'invalid_revision'],
  ['cross mode',{mode:'prd'},'invalid_revision'],
  ['unknown kind',{kind:'document'},'invalid_revision'],
  ['metadata injection',{authorized:true},'invalid_revision'],
  ['unstructured condition',{scope:subject({condition:'*'})},'invalid_scope'],
  ['missing condition',{scope:subject({condition:''})},'invalid_scope'],
  ['blank reason',{reason:' '},'invalid_revision'],
  ['line injection',{value:'x\n- [x] done'},'invalid_revision'],
  ['bad source',{source:{...one.source,paragraph:0}},'invalid_source'],
  ['missing time',{effectiveAt:null},'invalid_decision'],
  ['local date string',{effectiveAt:'2026-12-13'},'invalid_decision'],
  ['future issue',{issuedAt:at(5)},'invalid_record_time'],
  ['unverified status',{state:'assumed'},'invalid_decision'],
  ['self reference',{supersedes:['r1']},'invalid_predecessor'],
  ['repeated reference',{supersedes:['p','p']},'invalid_predecessor']
])test('reject '+name,()=>assert.throws(()=>view({...one,...patch}),new RegExp(reason)))
test('same revision identity cannot silently change its meaning',()=>{
  assert.throws(()=>view(one,{...one,value:'取消'}),/revision_collision/)
})
test('different subjects cannot withdraw each other',()=>{
  for(const key of Object.keys(scope))
    assert.throws(()=>view(one,{...delay,scope:subject({[key]:'other'})}),/wrong_predecessor/)
})
test('a formerly issued message cannot supersede a later one',()=>{
  assert.throws(()=>view(one,{...delay,issuedAt:at(0)}),/older_message/)
})
test('cyclic claims with matching timestamps are rejected',()=>{
  assert.throws(()=>view({...one,supersedes:['r2']},{...delay,issuedAt:at(1)}),/cyclic_revisions/)
})
test('a long supersession history does not depend on JavaScript recursion depth',()=>{
  const chain=Array.from({length:10000},(_,i)=>event(i+1,{supersedes:i?['r'+i]:[]}))
  const result=resolveRules(source(chain,11000,11000))
  assert.equal(result.rules[0].current.revision,'r10000')
  assert.equal(result.rules[0].replaced.length,9999)
})
test('model risk is visible separately from the local calculation',()=>{
  assert.ok(!view(one).markers.includes('HIGH_TOKEN_RISK'))
  assert.ok(reviewFocus('C3.model')[0].tags.includes('HIGH_TOKEN_RISK'))
  assert.ok(view(one).markers.includes('EFFECT_UNVERIFIED'))
})
test('conflict discloses the withdrawal and every competing value in the current summary',()=>{
  const r=view(one,delay,revoke,event(4,{supersedes:['r1']}))
  const [now]=renderRules(r)
  for(const part of ['多项冲突','撤回操作','排期4'])assert.ok(now.includes(part))
  assert.equal(comparePlan(source(r.history),[scope],[propose(only(one))]).differences[0].reason,'conflict')
})
test('a plan from before revocation cannot be reused when the same value is restored',()=>{
  const again=event(4,{value:one.value,supersedes:['r3']})
  const rows=[one,delay,revoke,again]
  const result=comparePlan(source(rows),[scope],[propose(only(one))])
  assert.equal(result.differences[0].reason,'stale')
  assert.equal(comparePlan(source(rows),[scope],[propose(only(...rows))]).status,'consistent')
})
test('a late unrelated change leaves the other project decision intact',()=>{
  const other=event(5,{scope:subject({aspect:'acceptance'}),value:'需作者回执'})
  const actions=[propose(only(one)),propose(only(other))]
  const result=comparePlan(source([one,other,delay]),[scope,other.scope],actions)
  assert.deepEqual(result.invalidate,[scope])
})
