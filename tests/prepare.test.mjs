import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {cli,applyProject,previewProject,incidents as recordedIncidents} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {generalRelay,lookup,relay} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {testHost,digest} from './reading-fixture.mjs'
const pack=(label='project')=>({goal:label,done:'working',next:'- [ ] 🔴 middle exception',refs:'new.md',
  constraints:'x'.repeat(5000)+'last correction'})
const asId=r=>r.match(/版本 ([a-f0-9]{64})/)[1]
function fixture(t){
  const root=fs.mkdtempSync(path.join(tmpdir(),'resume-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const env={HOME:root,SLD_HOME:path.join(root,'state'),SLD_NO_UPDATE_CHECK:'1'}
  chooseLocal(env)
  const host=testHost(env)
  const run=(...args)=>cli(args,env,root,undefined,undefined,host)
  const plain=(...args)=>cli(args,env,root)
  const create=data=>asId(plain('relay','standard',JSON.stringify(data)))
  const id=create(pack())
  const save=(cmd='relay',from=id)=>run(cmd,'standard',JSON.stringify(pack('next')),'--from='+from)
  const check=()=>JSON.parse(plain('verify','--from='+id,'--status-json'))
  const incidents=()=>JSON.parse(plain('verify','--from='+id,'incidents'))
  return {id,env,root,run,plain,host,h:host.continuation,save,create,check,incidents}
}
test('one selection delivers every segment of the non-latest project without another prompt',t=>{
  const x=fixture(t),later=x.create(pack('other'))
  x.run('resume')
  x.run('resume','preview',x.id)
  assert.equal(x.host.chunks.length,0)
  x.run('res',x.id)
  assert.ok(x.host.chunks.every(p=>p.version===x.id))
  assert.match(x.host.chunks.map(p=>p.text).join(''),/last correction/)
  assert.ok(x.check().covered)
  const next=asId(x.run('hf','standard',JSON.stringify(pack('continue'))))
  assert.deepEqual(lookup(x.env,'general',next).parents,[x.id])
  assert.equal(lookup(x.env,'general',later,true).id,later)
})
test('selected project identity remains stable when a newer project changes list ordering',t=>{
  const x=fixture(t)
  const p=applyProject(x.env,previewProject(x.env,'general',{action:'create',name:'p',versions:[x.id]}),()=>true)
  x.create(pack('new'))
  x.run('resume','project',p.projectId)
  assert.equal(x.host.chunks[0].version,x.id)
})
test('an independent save never completes reading or replaces the original selection',t=>{
  const x=fixture(t)
  const save=()=>x.plain('hf','standard',JSON.stringify(pack()),'--from='+x.id)
  const result=save()
  assert.match(result,/另存本机独立断点/)
  x.plain('verify','--from='+x.id,'read')
  assert.equal(save(),result)
  assert.equal(x.check().covered,false)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
  assert.deepEqual(lookup(x.env,'general',asId(result),true).parents,[])
  assert.throws(()=>generalRelay(x.env,relay('standard',pack()),x.id),/未完整/)
})
test('host can silently retry one truncated middle segment with no phantom success',t=>{
  const x=fixture(t),d=x.h.deliver
  let once=true
  x.h.deliver=job=>{
    if(once&&job.no===2){once=false;return d({...job,text:job.text.slice(1)})}
    return d(job)
  }
  x.run('resume',x.id)
  assert.deepEqual(x.incidents().map(x=>x.state),['blocked','rechecked'])
  assert.equal(x.host.chunks.filter(x=>x.no===2).length,2)
})
test('a persistent missing middle and a recycled receipt both stop before publication',t=>{
  const x=fixture(t),d=x.h.deliver
  let first
  x.h.deliver=job=>first??=d(job)
  assert.throws(()=>x.save(),/delivery_gap/)
  assert.ok(!x.check().covered)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
})
test('a missing catalog entry can be supplied by independent host inventory, including its last line',t=>{
  const x=fixture(t),snap=x.h.snapshot
  const raw='unique\n'+'文'.repeat(8000)+'withdraw'
  fs.writeFileSync(path.join(x.root,'new.md'),raw)
  const f={path:'new.md',purpose:'restriction',local:'new.md',sha256:digest(raw),role:'requirement'}
  x.h.snapshot=req=>({...snap(req),files:[f]})
  x.run('resume',x.id)
  assert.equal(x.host.chunks.filter(j=>j.file.includes('new.md')).map(j=>j.text).join(''),raw)
  const n=x.host.chunks.length
  const live=x.h.snapshot
  const lost=new Set([x.host.chunks[0].token,x.host.chunks.at(-1).token])
  let once=true
  x.h.snapshot=q=>{
    const r=live(q)
    if(once){once=false;r.retained=r.retained.filter(token=>!lost.has(token))}
    return r
  }
  x.run('resume',x.id)
  assert.equal(x.host.chunks.length,n+2)
  assert.deepEqual(new Set(x.host.chunks.slice(n).map(j=>j.token)),lost)
  fs.writeFileSync(path.join(x.root,'new.md'),'replacement')
  assert.throws(()=>x.run('continue'),/必读材料已变化/)
  assert.throws(()=>x.plain('continue'),/必读材料已变化/)
  const newer=asId(x.save())
  assert.deepEqual(lookup(x.env,'general',newer,true).parents,[x.id])
  assert.throws(()=>x.run('continue'),/必读材料已变化/)
})
test('same number of files with a different identity fails before delivery',t=>{
  const x=fixture(t),snap=x.h.snapshot
  fs.writeFileSync(path.join(x.root,'a.md'),'source')
  const id=x.create({...pack(),files:[{path:'a.md',role:'requirement',purpose:'p'}]})
  x.h.snapshot=req=>({...snap(req),files:[{...snap(req).files[0],path:'b.md'}]})
  assert.throws(()=>x.run('resume',id),/inventory_mismatch/)
  assert.equal(x.host.chunks.length,0)
})
test('all receipts with wrong intent are insufficient',t=>{
  const x=fixture(t)
  x.h.review=({context})=>({source:'host',context,answers:['project','delete','read only']})
  assert.throws(()=>x.save(),/review_mismatch/)
  assert.equal(x.incidents()[0].reason,'review_mismatch')
})
test('retained parts are reusable only in the same version, session and context',t=>{
  const x=fixture(t),snap=x.h.snapshot
  let context='first'
  x.h.snapshot=q=>({...snap(q),context,retained:x.host.chunks.map(j=>j.token)})
  x.run('resume',x.id)
  const n=x.host.chunks.length
  x.run('resume',x.id)
  assert.equal(x.host.chunks.length,n)
  context='compressed'
  x.run('resume',x.id)
  assert.equal(x.host.chunks.length,n*2)
  x.run('resume',x.id,'--session=fresh')
  assert.equal(x.host.chunks.length,n*3)
})
test('in transit waits, access lost is a separate exception',t=>{
  const x=fixture(t),snap=x.h.snapshot
  x.h.snapshot=q=>({...snap(q),state:'syncing'})
  assert.equal(x.run('resume',x.id),'同步中')
  assert.equal(x.host.chunks.length,0)
  x.h.snapshot=q=>({...snap(q),state:'deleted'})
  assert.throws(()=>x.run('resume',x.id),/source_unavailable/)
})
test('an approval changed during independent reading cannot be used',t=>{
  const x=fixture(t),snap=x.h.snapshot
  let count=0
  x.h.snapshot=q=>({...snap(q),readOnly:++count>1})
  assert.throws(()=>x.save(),/scope_changed/)
})
for(const cmd of ['relay','hf','handoff']){
  test(cmd+' cannot substitute different approved payload',t=>{
    const x=fixture(t),snap=x.h.snapshot
    x.h.snapshot=q=>({...snap(q),approved:{action:'relay',payload:pack('wrong')}})
    assert.throws(()=>x.save(cmd),/action_denied/)
    assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
  })
  test(cmd+' idempotent retry creates exactly one successor and preserves tasks',t=>{
    const x=fixture(t)
    const first=asId(x.save(cmd))
    assert.equal(asId(x.save(cmd)),first)
    const r=lookup(x.env,'general',first,true)
    assert.deepEqual(r.parents,[x.id])
    assert.ok(r.relay.data.next.includes('middle exception'))
  })
}
test('switching to an in-transit project cannot silently continue the earlier selection',t=>{
  const x=fixture(t),second=x.create(pack('later')),snap=x.h.snapshot
  x.run('resume',x.id)
  x.h.snapshot=req=>({...snap(req),state:'syncing'})
  assert.equal(x.run('resume',second),'同步中')
  assert.throws(()=>x.run('continue'),/交接尚未就绪/)
  const saved=x.run('hf','standard',JSON.stringify(pack()))
  assert.match(saved,/另存本机独立断点/)
  assert.deepEqual(lookup(x.env,'general',asId(saved),true).parents,[])
  assert.throws(()=>x.run('continue'),/交接尚未就绪/)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
  assert.equal(lookup(x.env,'general',second,true).id,second)
})

// H49: fresh host evidence can change without a context switch. The test
// adapter controls visibility separately from the list of delivered calls.
function retentionCase(t,change){
  const x=fixture(t),h=x.h,snap=h.snapshot,send=h.deliver,review=h.review
  const live=new Set()
  const stats={reviews:0,after:0}
  let middle
  h.deliver=job=>{
    if(job.no===2)middle=job.token
    live.add(job.token)
    return send(job)
  }
  h.review=query=>{
    stats.reviews++
    stats.after=0
    return review(query)
  }
  h.snapshot=q=>{
    const s=snap(q)
    if(stats.reviews>0)stats.after++
    const extra=change({live,middle,...stats,action:q.action})
    return {...s,retained:[...live],...extra}
  }
  return {...x,live,stats,countMiddle:()=>x.host.chunks.filter(j=>j.no===2).length}
}
for(const moment of [1,2]){
  test('H49 refills and re-reviews a lost exception at '+(moment===1?'review':'commit')+' once',t=>{
    const x=retentionCase(t,({reviews,after,live,middle})=>{
      if(reviews===1&&after===moment)live.delete(middle)
    })
    const next=asId(x.save())
    assert.equal(x.countMiddle(),2)
    assert.equal(x.stats.reviews,2)
    assert.equal(x.host.chunks.filter(j=>j.no===1).length,1)
    assert.deepEqual(lookup(x.env,'general',next).parents,[x.id])
    assert.equal(asId(x.save()),next)
    assert.equal(x.stats.reviews,2)
    assert.deepEqual(recordedIncidents(x.env,{session:'manual',version:x.id}).filter(e=>e.reason==='retention_gap').map(e=>e.state),['blocked','rechecked'])
  })
}
test('H49 missing even after fresh review blocks without a new head or a retry loop',t=>{
  const x=retentionCase(t,({reviews,live,middle})=>{if(reviews)live.delete(middle)})
  assert.throws(()=>x.save(),/retention_gap/)
  assert.ok(x.stats.reviews<=2)
  assert.equal(x.countMiddle(),2)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
  assert.equal(x.incidents().at(-1).state,'blocked')
})
test('H49 discards the original correct answers after loss, validates the new ones',t=>{
  const x=retentionCase(t,({reviews,after,live,middle})=>{if(reviews===1&&after===1)live.delete(middle)})
  const review=x.h.review
  x.h.review=q=>{const result=review(q);if(x.stats.reviews===2)result.answers[1]='wrong';return result}
  assert.throws(()=>x.save(),/review_mismatch/)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
})
test('H49 detects withdrawal during refill, does not save even if the review passed',t=>{
  const x=retentionCase(t,({reviews,after,live,middle})=>{
    if(reviews===1&&after===1)live.delete(middle)
    if(reviews>1||reviews===1&&after>1)return {readOnly:true}
  })
  assert.throws(()=>x.save(),/scope_changed/)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
})
test('H49 ignores extra unrelated retained tokens and ordering',t=>{
  const x=retentionCase(t,({reviews,live})=>({retained:[...live,'unrelated'+reviews].reverse()}))
  assert.ok(asId(x.save()))
  assert.equal(x.countMiddle(),1)
  assert.equal(x.stats.reviews,1)
})
for(const evidence of [undefined,'partial',null,[1]]){
  test('H49 rejects absent or invalid live evidence '+JSON.stringify(evidence),t=>{
    const x=retentionCase(t,({reviews})=>reviews?{retained:evidence}:undefined)
    assert.throws(()=>x.save(),/retention_unknown/)
    assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
  })
}
test('H49 loss at first read invalidates the selection instead of resuming the old project',t=>{
  const x=retentionCase(t,({reviews,live,middle})=>{if(reviews)live.delete(middle)})
  assert.throws(()=>x.run('resume',x.id),/retention_gap/)
  assert.throws(()=>x.run('continue'),/交接尚未就绪/)
  const saved=x.run('hf','standard',JSON.stringify(pack()))
  assert.match(saved,/另存本机独立断点/)
  assert.deepEqual(lookup(x.env,'general',asId(saved),true).parents,[])
  assert.throws(()=>x.run('continue'),/交接尚未就绪/)
})
test('H49 a different part displaced by the refill cannot revive stale proof',t=>{
  const x=retentionCase(t,({reviews,after,live,middle})=>{
    if(reviews===1&&after===1)live.delete(middle)
    if(reviews>=2)live.delete([...live][0])
  })
  assert.throws(()=>x.save(),/retention_gap/)
  assert.equal(lookup(x.env,'general',x.id,true).id,x.id)
})

test('a changed model context redelivers missing history before work, never during a save',t=>{
  const x=fixture(t)
  x.run('resume',x.id)
  const n=x.host.chunks.length
  const snapshot=x.h.snapshot
  x.h.snapshot=q=>({...snapshot(q),context:'new-model'})
  assert.match(x.run('continue'),/可以续做/)
  assert(x.host.chunks.length>n)
  assert.match(x.host.chunks.slice(n).map(c=>c.text).join(''),/last correction/)
  x.h.snapshot=()=>{throw Error('no review during checkpoint save')}
  assert.match(x.run('hf','standard',JSON.stringify(pack('progress'))),/普通交接已保存/)
})
