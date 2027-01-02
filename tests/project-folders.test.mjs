import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,profile,versionFile,uid,put} from './index-fixture.mjs'
import {applyFolders,planFolders} from '../plugins/sld/skills/sld/scripts/project-folders.mjs'
import {generalRelay,relay,flush,validateCheckpoint} from '../plugins/sld/skills/sld/scripts/sync.mjs'
import {previewProject,applyProject,indexProjection} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {external} from '../plugins/sld/skills/sld/scripts/resources.mjs'

const change=(a,input)=>applyProject(a.env,previewProject(a.env,'general',input),()=>true)
const view=a=>indexProjection(a.env,a.cwd)
const dir=(drive,id)=>path.dirname(path.dirname(path.dirname(versionFile(drive,id,'json'))))
const tree=drive=>path.join(drive,'SLD','项目')
const list=drive=>fs.readdirSync(tree(drive)).filter(n=>!n.startsWith('.')&&n!=='layout.json').sort()
function raw(x,rec){
  const text='body with CRLF\r\n'+rec.id+'\r\n'
  fs.writeFileSync(x.file(rec).replace('.json','.md'),text)
  return [rec.id,text,fs.readFileSync(x.file(rec))]
}
function sameBytes(drive,original){
  for(const [id,text,buf] of original){
    assert.equal(fs.readFileSync(versionFile(drive,id),'utf8'),text)
    assert.deepEqual(fs.readFileSync(versionFile(drive,id,'json')),buf)
  }
}

test('physical project spans workflows and old versions, renames, splits, merges and undoes on clean devices',t=>{
  const x=fixture(t),{a,b,drive}=x
  const old=x.add(1,1),next=x.add(1,2,{parent:old}),prd=x.add(2,3,{mode:'prd'}),design=x.add(3,4,{mode:'design'})
  const all=[old,next,prd,design],original=all.map(r=>raw(x,r))
  const {projectId}=change(a,{action:'create',versions:[next.id,prd.id],name:'One'})
  change(b,{action:'attach',projectId,versions:[design.id]})
  change(a,{action:'rename',projectId,name:'同一项目 / 新名'})
  assert.equal(list(drive).length,1)
  assert.match(list(drive)[0],/^同一项目 新名 \[/)
  assert.equal(new Set(all.map(r=>dir(drive,r.id))).size,1)
  assert(all.every(r=>!fs.existsSync(x.file(r))))
  sameBytes(drive,original)
  const split=change(a,{action:'split',projectId,versions:[design.id],name:'拆出'})
  assert.equal(list(drive).length,2)
  assert.notEqual(dir(drive,design.id),dir(drive,old.id))
  change(b,{action:'undo',projectId,target:split.id})
  assert.equal(list(drive).length,1)
  const extra=x.add(4,5)
  const other=change(a,{action:'create',name:'同一项目 / 新名',versions:[extra.id]})
  assert.equal(list(drive).length,2)
  const merged=change(b,{action:'merge',projectId,target:other.projectId})
  assert.equal(list(drive).length,1)
  assert.equal(dir(drive,old.id),dir(drive,extra.id))
  change(a,{action:'undo',projectId,target:merged.id})
  assert.equal(list(drive).length,2)
  sameBytes(drive,original)
  const clone=path.join(x.base,'different-mount')
  fs.cpSync(drive,clone,{recursive:true})
  const peer=profile(x.base,'new-device',path.join(clone,'SLD'))
  assert.equal(a.run('list','resume'),peer.run('list','res'))
  assert.deepEqual(view(a).map,view(peer).map)
  assert.equal(view(a).snapshot,view(peer).snapshot)
  assert.equal(fs.existsSync(path.join(clone,'SLD','SLD')),false)
  fs.unlinkSync(versionFile(clone,old.id,'json'))
  assert.match(peer.run('list','resume'),/尚未全部到达/)
  assert.equal(JSON.parse(peer.run('mem','01')).next,null)
})
test('rollback, no blind overwrites and changed companion invalidate the proposed move',t=>{
  const x=fixture(t),h=x.add(3,2),original=[raw(x,h)]
  const groups=[{id:uid(51),name:'Scoped',tasks:[{mode:h.mode,task:h.task}]}]
  const plan=planFolders(x.drive,groups,validateCheckpoint)
  assert.throws(()=>applyFolders(plan,validateCheckpoint,()=>false),/授权/)
  assert.throws(()=>applyFolders(plan,validateCheckpoint,()=>true,()=>{throw Error('cancel')}),/cancel/)
  sameBytes(x.drive,original)
  assert.equal(list(x.drive).length,0)
  const ticket=previewProject(x.a.env,'general',{action:'create',name:'Scoped',versions:[h.id]})
  fs.appendFileSync(versionFile(x.drive,h.id),'edited')
  assert.throws(()=>applyProject(x.a.env,ticket,()=>true),/失效|变化/)
  assert(fs.readFileSync(versionFile(x.drive,h.id),'utf8').endsWith('edited'))
  assert.equal(list(x.drive).length,0)
})
test('unrelated newer checkpoint remains usable, both conflicting tips keep the same folder',t=>{
  const x=fixture(t),old=x.add(1,1),left=x.add(1,2,{parent:old}),right=x.add(1,3,{parent:old})
  const latest=x.add(2,4)
  change(x.a,{action:'create',name:'Atlas',versions:[left.id,right.id,latest.id]})
  assert.equal(list(x.drive).length,1)
  const row=view(x.b).map[0]
  assert.equal(row.count,2)
  assert.equal(row.target,latest.id)
  assert.equal(row.children[1].target,null)
  assert.equal(row.children[1].versions.length,2)
  assert.match(x.b.run('list','resume'),/旧子断点有分支冲突/)
  assert.equal(JSON.parse(x.b.run('mem','01.02')).next,null)
  assert.equal(JSON.parse(x.b.run('mem','01')).command,'resume '+latest.id)
})
test('legacy continuation migrates only the actual lineage, with no title matching or listing writes',t=>{
  const x=fixture(t),prior=x.add(1,1),other=x.add(2,2)
  const original=[raw(x,prior),raw(x,other)]
  x.a.run('list','resume')
  assert(!fs.existsSync(tree(x.drive)))
  const next=generalRelay(x.a.env,relay('standard',{goal:'Changed',done:'A',next:'B',constraints:'C',refs:'D'}),prior.id,()=>true)
  assert.equal(flush(x.a.env),'')
  const id=next.match(/版本 ([a-f0-9]{64})/)[1]
  assert.equal(dir(x.drive,id),dir(x.drive,prior.id))
  assert(!fs.existsSync(x.file(prior)))
  assert(fs.existsSync(x.file(other)))
  sameBytes(x.drive,original)
})
test('archive disposition follows exact task and remains hidden after an approved physical transfer',t=>{
  const x=fixture(t),a=x.add(1,1),b=x.add(2,2),entry='b'.repeat(64)
  const file=path.join(path.dirname(x.file(a)),'archives',entry+'.json')
  put(file,{schema:1,workflow:a.mode,id:entry,task:a.task,project:a.task,head:a.id,covered:[a.id],at:a.at,version:1,undo:null})
  const groups=[{id:uid(21),name:'Common',tasks:[a,b].map(({task,mode})=>({task,mode}))}]
  const plan=planFolders(x.drive,groups,validateCheckpoint)
  assert.equal(applyFolders(plan,validateCheckpoint,()=>true).versions,2)
  assert(!fs.existsSync(file))
  const snapshot=view(x.b)
  assert.deepEqual(snapshot.data.issues,[])
  assert.equal(snapshot.map[0].count,1)
  assert.equal(snapshot.map[0].target,b.id)
  assert(snapshot.data.archived.includes(a.id))
})
test('T04 primary library stays deduplicated after mount and profile changes, independent of project membership',t=>{
  const x=fixture(t),link='https://github.com/Bluenessdrops/SLD-Plugin',urls=[link,link]
  const rows=external(x.a.env,'save',{urls})
  assert.equal(rows.length,1)
  assert.equal(external(x.b.env,'save',{urls})[0].existing,true)
  assert.equal(external(x.b.env,'list').length,1)
  const clone=path.join(x.base,'new-mount')
  fs.cpSync(x.drive,clone,{recursive:true})
  const peer=profile(x.base,'third',clone)
  assert.deepEqual(external(x.a.env,'list'),external(peer.env,'list'))
  assert(!fs.existsSync(path.join(peer.env.SLD_HOME,'external-skills')))
})
