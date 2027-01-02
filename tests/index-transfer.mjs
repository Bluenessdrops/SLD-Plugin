// Pass only disposable fixture data between two independently provisioned runners.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {publishBundle,restoreBundle} from '../plugins/sld/skills/sld/scripts/recovery.mjs'
import {archive,browse} from '../plugins/sld/skills/sld/scripts/archive.mjs'
import {applyProject,previewProject,indexProjection} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {profile,put} from './index-fixture.mjs'

const [action,folder,reference]=process.argv.slice(2)
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-cross-'))
const transfer=path.resolve(folder),store=path.join(transfer,'primary'),file=path.join(transfer,'receipt.json')
const hash=b=>createHash('sha256').update(b).digest('hex')
const scope=kind=>({account:'synthetic',mode:'general',project:'Atlas',kind})
const source=path.join(root,'source'),destination=path.join(root,'destination')
const mb=1024*1024
const intent='Use draft A.\nFinal correction: use B only.'
const copy='Unpublished edit · sample only'
const files=[['guide.md','brief',intent],['source/app.txt','project',copy],['required/需求.md','requirement','Use B.'],
  ['cache/progress.dat','asset','page 9'],['review.md','report','synthetic retrospective']]
const started=Date.now()
try{
 if(action==='send'){
  assert.match(reference,/^[a-f0-9]{64}$/)
  fs.mkdirSync(store,{recursive:true})
  fs.mkdirSync(source)
  for(const [name,,body] of files){
   fs.mkdirSync(path.dirname(path.join(source,name)),{recursive:true})
   fs.writeFileSync(path.join(source,name),body)
  }
  const large=path.join(source,'data.bin')
  for(let i=0;i<50;i++)fs.appendFileSync(large,Buffer.alloc(mb,i))
  const receipt={from:process.platform,reference}
  for(const kind of ['handoff','archive']){
   const request={...scope(kind),base:null,files:files.map(([path,role])=>({path,role})),
     operations:[{id:'render',state:'unknown',requires:['cache/progress.dat']}],dependencies:['font']}
   if(kind==='handoff')request.files.push({path:'data.bin',role:'asset'})
   const input={source,store,request}
   const host={snapshot:()=>({...structuredClone(input),reuseRoot:null,authorized:true,complete:true,sensitiveChecked:true})}
   const send=()=>publishBundle(input,host)
   const first=send()
   assert.equal(first.status,'published')
   receipt[kind]=first.version
   if(kind==='handoff'){
    request.base=first.version
    fs.appendFileSync(large,Buffer.alloc(mb,50))
    const added=send()
    request.base=added.version
    const fd=fs.openSync(large,'r+')
    fs.writeSync(fd,Buffer.alloc(mb,65),0,mb,17*mb)
    fs.closeSync(fd)
    const replaced=send()
    assert.equal(added.sent,mb)
    assert.equal(replaced.sent,mb)
    receipt.latest=replaced.version
    receipt.data=hash(fs.readFileSync(large))
    console.log('stored payload bytes',first.sent,added.sent,replaced.sent)
   }
  }
  const a=profile(root,'sender',store)
  const save=goal=>a.run('relay','standard',JSON.stringify({goal,done:'A',next:'B',constraints:'Use B',refs:'sample'})).match(/版本 ([a-f0-9]{64})/)[1]
  const live=save('Atlas'),head=save('Archive')
  const id=indexProjection(a.env,a.cwd).rows.find(p=>p.target===live).id
  applyProject(a.env,previewProject(a.env,'general',{action:'rename',projectId:id,name:'Atlas B'}),()=>true)
  const attachment=path.join(a.cwd,'only.txt')
  fs.writeFileSync(attachment,'independent copy')
  const input={head,files:[{path:'only.txt',purpose:'synthetic attachment'}],summary:'Approved synthetic review'}
  const preview=archive(a.env,a.cwd,{},input)
  const saved=archive(a.env,a.cwd,{},{...input,confirm:preview.confirm})
  receipt.archived=saved.id
  receipt.live=live
  receipt.project=id
  fs.rmSync(a.cwd,{recursive:true})
  fs.rmSync(source,{recursive:true})
  put(file,receipt)
 }else{
  assert.equal(action,'receive')
  const meta=JSON.parse(fs.readFileSync(file))
  assert.notEqual(meta.from,process.platform)
  assert.equal(meta.reference,reference)
  const b=profile(root,'receiver',store)
  const menu=b.run('list','res')
  assert.match(menu,/\| 01 \| Atlas B \| 1 \|/)
  assert(!menu.includes('Archive'))
  const current=JSON.parse(b.run('mem','01'))
  assert.equal(current.projectId,meta.project)
  assert.equal(current.versions[0].id,meta.live)
  assert.equal(current.command,'resume '+meta.live)
  const restored=browse(b.env,{id:meta.archived,action:'restore'},b.cwd)
  assert.match(fs.readFileSync(path.join(restored.output,'report.md'),'utf8'),/Approved synthetic review/)
  const contents=fs.readdirSync(restored.output,{recursive:true}).map(n=>path.join(restored.output,n))
  assert(contents.some(f=>fs.statSync(f).isFile()&&fs.readFileSync(f,'utf8')==='independent copy'))
  fs.mkdirSync(destination)
  for(const kind of ['handoff','archive']){
   const request=scope(kind),version=meta[kind]
   const input={store,request,destination,version}
   const host={snapshot:()=>({store,scope:request,destination,version,reuseRoot:null,authorized:true})}
   const out=restoreBundle(input,host)
   assert.equal(out.status,'inspect')
   assert.equal(out.version,kind==='archive'?version:meta.latest)
   assert.deepEqual(out.pending,['render'])
   assert.deepEqual(out.needs,['font'])
   assert.equal(out.writePermission,false)
   for(const [name,,text] of files)assert.equal(fs.readFileSync(path.join(out.output,name),'utf8'),text)
   if(kind==='handoff'){
    assert.equal(hash(fs.readFileSync(path.join(out.output,'data.bin'))),meta.data)
    assert(out.blockBytes>=51*mb)
   }
   console.log('restored payload and unpacked bytes',kind,out.blockBytes,out.unpack)
  }
  console.log('Verified transfer, archive and identical mapping',meta.from,process.platform,reference)
 }
 console.log(action,'elapsed ms',Date.now()-started)
}finally{fs.rmSync(root,{recursive:true,force:true})}
