import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {cli} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {selectStorage,storageState} from '../plugins/sld/skills/sld/scripts/sync.mjs'

export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export function put(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,JSON.stringify(data))
}
export function profile(base,client,drive){
  const root=path.join(base,client),cwd=path.join(root,'workspace')
  fs.mkdirSync(cwd,{recursive:true})
  const env={HOME:root,SLD_HOME:path.join(root,'data'),SLD_NO_UPDATE_CHECK:'1'}
  selectStorage(env,{scope:'all',type:'folder',target:drive,stamp:storageState(env).stamp})
  const run=(...args)=>cli(args,env,cwd)
  return {env,cwd,run}
}
export function fixture(t){
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'index-')))
  const dispose=()=>fs.rmSync(base,{recursive:true,force:true})
  t?.after(dispose)
  const drive=path.join(base,'store')
  fs.mkdirSync(drive)
  const peer=name=>profile(base,name,drive)
  const a=peer('a'),b=peer('b')
  const file=r=>path.join(drive,'SLD',r.mode,'history',r.id+'.json')
  function add(n,day,{mode='general',product='Example',project,name='Example',parent,extra={}}={}){
    const body={version:1,mode,task:uid(n),device:uid(900),at:'2026-06-'+String(day).padStart(2,'0')+'T12:00:00.000Z',
      parents:parent?[...parent.parents,parent.id]:[],kind:mode==='design'?'concept':mode,
      active:true,pending:false,product,file:'F',output:'',source:mode==='general'?'':'b'.repeat(40),
      stage:'handoff',rev:1,waiting:'',plan:[],checkpoint:'review',decisions:{},result:'',
      relay:{level:'standard',data:{goal:product,done:'progress',next:'- [ ] verify',constraints:'keep',refs:'doc'}},...extra}
    const record={...body,id:hash(body)}
    if(project){
      const tree=path.join(drive,'SLD','项目'),folder=path.join(tree,'Portable '+project)
      put(path.join(tree,'layout.json'),{schema:1})
      put(path.join(folder,'project.json'),{schema:1,projectId:uid(project),name})
      put(path.join(folder,mode,record.task,record.id+'.json'),record)
    }else put(file(record),record)
    return record
  }
  return {a,b,base,drive,peer,dispose,file,add}
}

// Locate by file name, independently of the production project reader.
export function versionFile(drive,id,ext='md'){
  const root=path.join(drive,'SLD')
  const rows=fs.readdirSync(root,{recursive:true}).filter(f=>path.basename(f)===id+'.'+ext&&!f.startsWith('资料库'+path.sep))
  if(rows.length>1)throw Error('duplicate checkpoint files')
  return rows.length?path.join(root,rows[0]):null
}
