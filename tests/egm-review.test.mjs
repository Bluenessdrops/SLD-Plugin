import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {reviewEgm} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {filesFor} from '../adapters/build.mjs'

const sha = text => createHash('sha256').update(text).digest('hex')
function fixture() {
  const docs = [
    {id:'main',version:'2',text:'换人也能接着做。\n需核对决定。\n用户只要方案。'},
    {id:'decision',version:'3',text:'仅给方案。'+ '甲'.repeat(2100) +'禁止改原件。'}
  ]
  const data = {project:'sld',session:'owner',revision:'r01',authorized:true,nextAction:'提交一份方案',
    required:docs.map(({id,version,text},i)=>({id,version,kind:i?'reference':'primary',sha256:sha(text)})),
    documents:[...docs,{id:'private',version:'1',text:'OWNER_ONLY'}]}
  const jobs = []
  const snapshot = () => structuredClone(data)
  const dispatch = async job => {
    jobs.push(job)
    const {callId,documents} = job
    return {
      evidence:{callId,session:'fresh-'+jobs.length,fresh:true,readOnly:true,
        delivered:documents.map(({id,version,text})=>({id,version,sha256:sha(text)}))},
      report:{verdict:'pass',boundary:{condition:'是否获准改稿',allow:'提交方案',deny:'直接改原件'},summary:'符合只提交方案的限制。',findings:[],
        evidence:documents.map(({id,text})=>({id,quote:text.slice(-5)})),
        ...(job.stage === 6 ? {reading:{purpose:'换人接手',current:'需核对决定',proposal:'提交方案',limits:'不可改原件'}} : {})},
      usage:{total_tokens:20,input_tokens:15,cached_input_tokens:9,output_tokens:5}
    }
  }
  return {data,jobs,snapshot,dispatch}
}
test('all five stages, two consecutive independent rounds at 7 and 9, no cost shortcut',async()=>{
  const f=fixture(), result=await reviewEgm(f)
  assert.equal(result.status,'passed')
  assert.deepEqual(f.jobs.map(j=>j.stage),[5,5,6,7,7,7,7,7,7,8,9,9,9,9,9,9])
  assert.equal(new Set(f.jobs.map(j=>j.callId)).size,16)
  assert.equal(new Set(f.jobs.map(j=>j.role)).size,10)
  assert.equal(result.risk,'HIGH_TOKEN_RISK')
  assert(result.records.every(r=>r.risk===result.risk && r.tokens===20))
  assert.equal(result.usage.totalTokens,320)
  assert(f.jobs.every(j=>j.readOnly && j.isolated && j.risk===result.risk))
  assert(!JSON.stringify(f.jobs).includes('OWNER_ONLY'))
  const blind=f.jobs.find(j=>j.stage===6)
  assert.deepEqual(blind.documents.map(x=>x.id),['main'])
  for(const key of ['reading','observations','nextAction']) assert(!(key in blind))
  assert(f.jobs.filter(j=>j.stage===7 && j.role==='requirements').every(j=>j.reading.limits==='不可改原件'))
  assert(f.jobs.filter(j=>j.stage===7 || j.stage===9).every(j=>!j.observations))
  assert.equal(f.jobs.find(j=>j.stage===8).observations.reviews.length,9)
})
for(const [label,mutate] of [
  ['漏附件',d=>d.documents.splice(1,1)],['同数错件',d=>d.documents[1].id='other'],
  ['换版',d=>d.documents[1].version='1'], ['长行截断',d=>d.documents[1].text=d.documents[1].text.slice(0,2000)],
  ['清单未知',d=>d.required=[]],['授权未知',d=>delete d.authorized],
  ['重复来源',d=>d.documents.push(d.documents[0])],['缺动作',d=>d.nextAction='']
]){
  test('预检不通过时没有派发 · '+label,async()=>{
    const f=fixture(); mutate(f.data)
    const result=await reviewEgm(f)
    assert.equal(result.status,'incomplete')
    assert.equal(f.jobs.length,0)
    assert.equal(result.usage.totalTokens,null)
    assert.equal(result.risk,'HIGH_TOKEN_RISK')
  })
}
for(const [label,mutate] of [
  ['未隔离',r=>r.evidence.fresh=false],['非只读',r=>r.evidence.readOnly=false],
  ['沿用父会话',r=>r.evidence.session='owner'], ['重复会话',r=>r.evidence.session='reused'],
  ['旧回执',r=>r.evidence.callId='late'],['派发后缺件',r=>r.evidence.delivered.pop()],
  ['派发后截断',r=>r.evidence.delivered[0].sha256=sha('换人也能接着做。')],
  ['引用不符',r=>r.report.evidence[0].quote='允许改原件。'],
  ['证据不全',r=>r.report.evidence=[]],['缺复述',r=>delete r.report.reading],
  ['无结果',r=>delete r.report],['没有结论',r=>r.report.summary=' '],
  ['缺反例',r=>delete r.report.boundary], ['未核',r=>r.report.verdict='unknown'],['中断',()=>{throw Error('PRIVATE') }]
]){
  test('不能用一项成功抵消另一项失败 · '+label,async()=>{
    const f=fixture()
    const result=await reviewEgm({...f,dispatch:async job=>{
      const r=await f.dispatch(job)
      mutate(r)
      return r
    }})
    assert.equal(result.status,'incomplete')
    assert(!JSON.stringify(result).includes('PRIVATE'))
    assert(f.jobs.length<=(label==='缺反例'?6:3))
  })
}
test('second pass finds a blocker despite self-declared pass, no later stage or silent retry',async()=>{
  const f=fixture()
  const result=await reviewEgm({...f,dispatch:async job=>{
    const r=await f.dispatch(job)
    if(job.round===2 && job.role==='coverage')r.report.findings.push({
      id:'decision',quote:'禁止改原件。',severity:'blocker',reason:'候选动作越权'})
    return r
  }})
  assert.equal(result.status,'revise')
  assert.equal(result.usage.calls,9)
  assert.equal(result.records.find(r=>r.verdict==='revise').findings[0].severity,'blocker')
})
test('changed action and changed authorization invalidate in-flight receipts',async()=>{
  for(const change of [d=>d.nextAction='改原件',d=>d.authorized=false,d=>d.revision='r02']){
    const f=fixture()
    const result=await reviewEgm({...f,dispatch:async job=>{
      const r=await f.dispatch(job)
      if(job.stage===9 && job.round===2)change(f.data)
      return r
    }})
    assert.equal(result.status,'incomplete')
    assert.equal(result.usage.calls,16)
  }
})
test('unknown usage stays unknown, large observed spend does not weaken verification',async()=>{
  const f=fixture()
  const result=await reviewEgm({...f,dispatch:async job=>{
    const r=await f.dispatch(job)
    r.usage=job.stage===6 ? null : {input_tokens:200000,output_tokens:500,cached_input_tokens:123}
    return r
  }})
  assert.equal(result.status,'passed')
  assert.equal(result.usage.calls,16)
  assert.equal(result.usage.unmeasured,1)
  assert.equal(result.usage.totalTokens,null)
  assert.equal(result.usage.measuredTokens,15*200500)
})
test('no host cannot pass, cancellation does not wait for an unresponsive reviewer',async()=>{
  assert.equal((await reviewEgm()).status,'incomplete')
  const f=fixture(), abort=new AbortController()
  const result=await reviewEgm({...f,signal:abort.signal,dispatch:async job=>{
    if(job.role!=='purpose')return f.dispatch(job)
    setImmediate(()=>abort.abort())
    return new Promise(()=>{})
  }})
  assert.equal(result.reason,'cancelled')
  assert.equal(result.status,'incomplete')
  assert.equal(result.usage.totalTokens,null)
})
test('review module is distributed to the supported wrapper layouts',()=>{
  for(const client of ['claude','cursor','gemini','opencode']){
    const files=filesFor(client,'/test/sld')
    const keys=[...files.keys()]
    assert.match(files.get(keys.find(k=>k.endsWith('scripts/sld.mjs'))).toString(),/reviewEgm/)
    if(client!=='gemini')assert(keys.some(k=>k.endsWith('scripts/egm-review.mjs')))
  }
})

test('model bridge verifies actual input, preserves risk and separates host observations from answers',async()=>{
  for (const scenario of ['full','truncated','forged','invalidJSON']) {
    const f=fixture()
    const runIsolated=async req=>{
      const {callId,messages,fresh,readOnly}=req
      assert.deepEqual(req.tools,[])
      assert.equal(req.risk,'HIGH_TOKEN_RISK')
      const data=JSON.parse(messages[1].content)
      if(data.stage===6)assert(!messages[1].content.includes('禁止改原件'))
      const r=await f.dispatch({callId,...data})
      const observed={messages,callId,fresh,readOnly,session:r.evidence.session}
      if(scenario==='truncated')messages[1].content=messages[1].content.slice(0,2000)
      if(scenario==='forged')observed.fresh=false
      return {usage:r.usage,observed,text:scenario==='invalidJSON' ? 'looks fine' :
        JSON.stringify({...r.report,fresh:true,evidenceHost:r.evidence,usage:{total_tokens:0}})}
    }
    const result=await reviewEgm({snapshot:f.snapshot,runIsolated})
    assert.equal(result.status,scenario==='full'?'passed':'incomplete')
    assert.equal(result.usage.totalTokens,scenario==='full'?320:40)
  }
})
