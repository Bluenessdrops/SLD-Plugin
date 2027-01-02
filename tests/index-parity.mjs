// Identical data and independent expected mapping on native Windows and macOS.
// No customer data, host credentials, network requests or plugin installation.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {filesFor} from '../adapters/build.mjs'
import {fixture,hash,uid} from './index-fixture.mjs'

const x=fixture()
try{
  const old=x.add(1,1)
  const last=x.add(1,6,{parent:old,project:101,name:'Atlas'})
  const spec=x.add(2,4,{mode:'prd',project:101,name:'Atlas'})
  const art=x.add(3,3,{mode:'design',project:101,name:'Atlas'})
  const other=x.add(4,5,{project:102,name:'Atlas'})
  const unbound=x.add(5,2,{product:'Legacy'})
  const rows=[['01',uid(101),'Atlas',3,last.id,[last.id,spec.id,art.id]],
    ['02',uid(102),'Atlas',1,other.id,[other.id]],['03','task/general/'+uid(5),'Legacy',1,unbound.id,[unbound.id]]]
  const expected=['| 编号 | 项目 | 子断点数 |','| --- | --- | ---: |',
    '| 01 | Atlas | 3 |','| 02 | Atlas | 1 |','| 03 | Legacy | 1 |','归属未全部确认，项目表不完整。未绑定项按任务链分列。'].join('\n')
  const entries=['../plugins/sld/skills/sld/scripts/sld.mjs','../plugins/sld-claude/skills/sld/scripts/sld.mjs',
    '../skills/sld/scripts/sld.mjs'].map(p=>new URL(p,import.meta.url))
  for(const client of ['cursor','dsh-skill']){
    const dir=path.join(x.base,client)
    for(const [name,body] of filesFor(client,dir)){
      const file=path.join(dir,name)
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.writeFileSync(file,body)
    }
    entries.push(pathToFileURL(path.join(dir,client==='cursor'?'skills/sld':'','scripts','sld.mjs')))
  }
  const outputs=[]
  for(const [i,url] of entries.entries()){
    const {env,cwd}=x.peer('fresh-'+i)
    const {indexProjection}=await import(url)
    const view=indexProjection(env,cwd)
    assert.deepEqual(view.errors,[])
    assert.equal(view.text,expected)
    assert.deepEqual(view.map.map(p=>[p.number,p.id,p.name,p.count,p.target,p.children.map(c=>c.target)]),rows)
    const run=(...args)=>execFileSync(process.execPath,[fileURLToPath(url),...args],{
      env:{...process.env,...env},cwd,encoding:'utf8'}).trim().replaceAll('\r\n','\n')
    assert.equal(run('list','res'),expected)
    const selected=JSON.parse(run('mem','01.02'))
    assert.equal(selected.command,'sync show prd '+spec.id)
    assert.equal(selected.projectId,uid(101))
    assert.equal(selected.versions[0].number,'01.02')
    assert.equal(JSON.parse(run('mem','01')).command,'resume '+last.id)
    const fingerprint=hash([view.rule,view.scope,view.snapshot,view.text,view.map])
    outputs.push(fingerprint)
    console.log(process.platform,'entry',i+1,fingerprint)
  }
  assert.equal(new Set(outputs).size,1)
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'fingerprint='+outputs[0]+'\n')
}finally{x.dispose()}
