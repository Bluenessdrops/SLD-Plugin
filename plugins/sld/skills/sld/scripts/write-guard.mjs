import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {home} from './source.mjs'
import {digest} from './targets.mjs'
import {resolveProject} from './projects.mjs'

const id=x=>typeof x==='string'&&!!x.trim()
const need=(x,why)=>{if(!x)throw Error(why)}
// Session-wide index prevents a cwd change from looking like a fresh task.
// The working copy and the protected state store must have separate permissions.
export function guardStore(env,session,transaction){
 const dir=path.join(home(env),'guard-v1',digest(session))
 const file=path.join(dir,'state.json'),lock=path.join(dir,'write.lock')
 function read(){
  for(const d of [path.dirname(dir),dir]){
   const info=fs.lstatSync(d,{throwIfNoEntry:false})
   if(info)need(info.isDirectory(),'invalid_state')
  }
  const st=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!st)return null
  need(st.isFile()&&st.nlink===1,'invalid_state')
  const state=JSON.parse(fs.readFileSync(file,'utf8'))
  need(id(state.epoch)&&id(state.version)&&id(state.root),'invalid_state')
  return state
 }
 const alter=fn=>{read();return transaction({dir,file,lock},fn)}
 function begin(cwd,version,portable=false){
  const root=fs.realpathSync(cwd),epoch=randomUUID()
  alter(s=>{Object.assign(s,{root,epoch,version,project:null,waiting:true,turn:null,refs:[]})})
  return (files=[],linked=null)=>{
   const binding=portable?null:resolveProject(env,'general',{version})
   alter(s=>{
    need(s.epoch===epoch,'selection_changed')
    s.portable=portable
    s.selectionRoot=root
    if(portable&&linked){
      s.root=fs.realpathSync(linked.root)
      s.project=linked.projectId
    }else s.project=binding?.status==='identified'?binding.projectId:null
    // Check only locally selected names here. The CLI validates contents and version.
    s.refs=files.map(f=>f.path)
    s.waiting=false
   })
  }
 }
 return {session,env,read,alter,begin}
}
export function guardEvent(store,event){
 const e=event
 const state=store.read()
 if(!state)return null
 if(['Interrupt','UserPromptSubmit','SessionStart'].includes(e.hook_event_name)){
  store.alter(s=>{
   s.epoch=randomUUID()
   s.turn=e.hook_event_name==='UserPromptSubmit'?e.turn_id||null:null
   // A new epoch invalidates an in-flight confirmation, never the selected checkpoint.
  })
  return null
 }
 return null
}
