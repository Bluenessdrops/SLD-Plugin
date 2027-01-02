import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {inventory,transferPlan,publishBundle,restoreBundle,waitForBundle} from '../plugins/sld/skills/sld/scripts/sld.mjs'

const mb=1024*1024
function setup(t,kind='handoff'){
  const base=fs.mkdtempSync(path.join(tmpdir(),'sld-d-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const [source,store,destination,reuseRoot,second]=['src','sync','target','workspace','second'].map(k=>{
    const d=path.join(base,k)
    fs.mkdirSync(d)
    return d
  })
  const scope={mode:'general',project:'project',account:'a',kind}
  const files=[{path:'guide.md',role:'brief'},{path:'source/app.js',role:'project'}]
  const request={...scope,files,base:null}
  const input={source,store,request,reuseRoot}
  const put=(name,data,root=source)=>{
    const file=path.join(root,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,data)
  }
  put('guide.md','intent\nTODO\nwithdraw')
  put('source/app.js','local edit')
  const approve=()=>({snapshot:()=>({...structuredClone(input),authorized:true,complete:true,sensitiveChecked:true})})
  const publish=(host=approve())=>publishBundle(input,host)
  function receiver(version,options={}){
    const target={store,destination,request:scope,version,reuseRoot,...options}
    return [target,{snapshot:()=>({scope:target.request,store:target.store,destination,reuseRoot:target.reuseRoot,version,authorized:true})}]
  }
  const get=(...args)=>restoreBundle(...receiver(...args))
  const data=(r,name='source/app.js')=>fs.readFileSync(path.join(r.output,name),'utf8')
  function folder(part){
    const root=path.join(store,'SLD-bundles-v1')
    return path.join(root,fs.readdirSync(root)[0],part)
  }
  return {scope,source,store,destination,second,request,input,reuseRoot,put,approve,publish,receiver,get,data,folder}
}
test('S01 blank destination reads latest verified successor even after source disappears',t=>{
  const x=setup(t),first=x.publish()
  x.request.base=first.version
  x.put('source/app.js','new')
  const second=x.publish()
  fs.cpSync(x.store,x.second,{recursive:true})
  fs.rmSync(x.source,{recursive:true})
  fs.rmSync(x.store,{recursive:true})
  const out=x.get(first.version,{store:x.second})
  assert.equal(out.version,second.version)
  assert.equal(x.data(out),'new')
  assert.match(x.data(out,'guide.md'),/withdraw$/)
  assert.equal(out.writePermission,false)
})
const size={total:50*mb,send:mb,receive:50*mb,unpack:50*mb,network:true}
test('S02 only persistent bottlenecks or hard space constraints call for another location',()=>{
  assert.equal(transferPlan(size).recommendation,'unknown')
  assert.equal(transferPlan({...size,send:0}).recommendation,'reuse')
  assert.equal(transferPlan({...size,free:1}).recommendation,'consider_secondary')
  assert.equal(transferPlan({...size,free:1,configured:true}).recommendation,'consider_secondary')
  assert.equal(transferPlan({...size,free:1,reusable:true}).extension,false)
})
test('S03 missing block waits for a sync event, resumes automatically, never exposes partial output',async t=>{
  const x=setup(t),v=x.publish().version
  const dir=x.folder('blocks'),name=path.join(dir,fs.readdirSync(dir)[0]),raw=fs.readFileSync(name)
  fs.unlinkSync(name)
  const [i,h]=x.receiver(v)
  assert.equal(restoreBundle(i,h).status,'needs_review')
  h.transferState=()=>'in_transit'
  assert.equal(restoreBundle(i,h).message,'同步中')
  h.nextEvent=async()=>{assert.deepEqual(fs.readdirSync(x.destination),[]);fs.writeFileSync(name,raw);return true}
  assert.equal((await waitForBundle(i,h)).status,'restored')
})
test('S04 50 MiB plus 1 MiB then same-size replacement transfer just the changed blocks',t=>{
  const x=setup(t)
  const f=path.join(x.source,'source/app.js')
  fs.writeFileSync(f,'')
  for(let i=0;i<50;i++)fs.appendFileSync(f,randomBytes(mb))
  const first=x.publish()
  assert.ok(first.sent>=50*mb)
  fs.appendFileSync(f,randomBytes(mb))
  x.request.base=first.version
  const plus=x.publish()
  assert.equal(plus.sent,mb)
  x.request.base=plus.version
  const fd=fs.openSync(f,'r+')
  fs.writeSync(fd,randomBytes(mb),0,mb,12*mb)
  fs.closeSync(fd)
  const last=x.publish()
  assert.equal(last.sent,mb)
  const out=x.get(last.version)
  assert.ok(out.blockBytes>=51*mb)
  assert.equal(out.unpack,first.total+mb)
})
test('S05 verified workspace is reusable, unpushed edits and new files remain restorable',t=>{
  const x=setup(t)
  x.request.files[1].reuse=true
  x.put('source/app.js','local edit',x.reuseRoot)
  const v=x.publish()
  assert.equal(v.reused,10)
  assert.equal(x.get(v.version).status,'restored')
  x.put('source/app.js','other edit',x.reuseRoot)
  assert.equal(x.get(v.version).status,'needs_review')
  x.request.base=v.version
  x.request.files.push({path:'new.md',role:'requirement'})
  x.put('new.md','not pushed')
  const next=x.publish()
  assert.equal(next.sent,20)
  assert.equal(x.data(x.get(next.version),'new.md'),'not pushed')
})
test('S06 5 GB, 50 GB, upload speed and unknown quota use explicit observations only',()=>{
  const p={...size,share:0.01,free:100000000,reserve:1000,capacity:5e9,wait:60,speed:2e6}
  assert.equal(transferPlan(p).limit,50000000)
  assert.equal(transferPlan({...p,capacity:50e9}).limit,99999000)
  assert.equal(transferPlan({...p,speed:1000}).recommendation,'allow_more_time')
  assert.equal(transferPlan({...p,speed:1000,persistent:true}).recommendation,'consider_secondary')
  assert.equal(transferPlan({...p,speed:0,network:false}).timed,null)
  assert.equal(transferPlan(size).limit,null)
  assert.throws(()=>transferPlan({...p,send:-1}))
})
test('S07 conflicting writers, moved files and unknown branches cannot select a winner',t=>{
  const x=setup(t),one=x.publish()
  x.put('guide.md','fork')
  assert.throws(()=>x.publish(),/base_changed/)
  assert.equal(x.get('b'.repeat(64)).status,'needs_review')
  x.request.base=one.version
  fs.renameSync(path.join(x.source,'guide.md'),path.join(x.source,'moved.md'))
  assert.throws(()=>x.publish(),/missing/)
  assert.equal(x.get(one.version).version,one.version)
})
test('S08 pending jobs and missing dependencies require inspection without remote re-execution',t=>{
  const x=setup(t)
  x.request.operations=[{id:'deploy',state:'unknown'},{id:'paid',state:'confirmed'}]
  x.request.dependencies=['node24','font1']
  const v=x.publish(),out=x.get(v.version,{installed:['font1']})
  assert.equal(out.status,'inspect')
  assert.deepEqual(out.pending,['deploy'])
  assert.deepEqual(out.needs,['node24'])
})
test('S09 archive does not depend on live workspace; reopening never overwrites a prior copy',t=>{
  const x=setup(t,'archive')
  x.request.files[1].reuse=true
  x.put('source/app.js','local edit',x.reuseRoot)
  const v=x.publish()
  x.request.base=v.version
  x.put('source/app.js','changed')
  x.publish()
  fs.rmSync(x.reuseRoot,{recursive:true})
  fs.rmSync(x.source,{recursive:true})
  const a=x.get(v.version)
  fs.writeFileSync(path.join(a.output,'source/app.js'),'manual')
  const b=x.get(v.version)
  assert.notEqual(a.output,b.output)
  assert.equal(x.data(a),'manual')
  assert.equal(x.data(b),'local edit')
})
test('S10 interrupted publish never advances head and same-account retry reuses completed chunks',t=>{
  const x=setup(t),one=x.publish()
  x.request.base=one.version
  x.put('guide.md','new')
  const h=x.approve()
  h.progress=()=>{throw Error('offline')}
  assert.throws(()=>x.publish(h),/offline/)
  assert.equal(x.get(one.version).version,one.version)
  const second=x.publish()
  assert.equal(second.sent,0)
  assert.equal(x.publish().version,second.version)
  assert.equal(x.get(second.version,{request:{...x.scope,account:'other'}}).status,'needs_review')
  assert.equal(x.get(second.version,{availableBytes:1}).status,'insufficient_space')
})
for(const name of ['.env','../goal','C:/a','bad\\file','cookies.json','keys.pem','AUX','Source/App.js'])
  test('reject unsafe, sensitive or ambiguous paths '+name,t=>{
    const x=setup(t)
    x.request.files.push({path:name,role:'project'})
    assert.throws(()=>x.publish())
    assert.deepEqual(fs.readdirSync(x.store),[])
  })
test('symlink and malformed inventory cannot turn a reference into permission',t=>{
  const x=setup(t)
  fs.symlinkSync('guide.md',path.join(x.source,'shortcut'))
  x.request.files.push({path:'shortcut',role:'project'})
  assert.throws(()=>inventory(x.source,x.request))
  assert.throws(()=>x.publish({snapshot:()=>({authorized:true})}),/unconfirmed/)
})
test('changed bytes in a block are rejected even if the provider says syncing',t=>{
  const x=setup(t),v=x.publish()
  const root=x.folder('blocks')
  fs.writeFileSync(path.join(root,fs.readdirSync(root)[0]),'tamper')
  const [i,h]=x.receiver(v.version)
  h.transferState=()=>'in_transit'
  assert.equal(restoreBundle(i,h).status,'needs_review')
  assert.deepEqual(fs.readdirSync(x.destination),[])
})
test('authority revoked during copy never advances the edition',t=>{
  const x=setup(t),h=x.approve()
  h.progress=()=>{h.snapshot=()=>({authorized:false})}
  assert.throws(()=>x.publish(h),/changed/)
  assert.deepEqual(fs.readdirSync(x.folder('heads')),[])
})

test('NAS without hard links publishes once, keeps concurrent data and restores an independent copy',t=>{
  const x=setup(t)
  const link=fs.linkSync
  let calls=0,collide=false,occupied
  try{
    fs.linkSync=(source,target)=>{
      calls++
      if(collide&&!occupied){
        fs.writeFileSync(target,'peer',{flag:'wx'})
        occupied=target
      }
      throw Object.assign(Error('no hard links'),{code:'ENOTSUP'})
    }
    const one=x.publish()
    assert(calls>=4)
    assert.equal(x.data(x.get(one.version)),'local edit')
    assert.equal(x.publish().sent,0)
    x.request.base=one.version
    x.put('source/app.js','change')
    collide=true
    assert.throws(()=>x.publish(),/conflict/)
    assert.equal(fs.readFileSync(occupied,'utf8'),'peer')
    assert.equal(x.data(x.get(one.version)),'local edit')
  }finally{fs.linkSync=link}
})
