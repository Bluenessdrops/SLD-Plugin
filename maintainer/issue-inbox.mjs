// Directory-backed integration driver for the private, single-issue protocol.
// For isolated testing only. There is no network or public fallback. The caller
// supplies independently authenticated identities, never fields from the report.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {check,hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {issueProof,issueBody,isTicket,singleScope} from '../plugins/sld/skills/sld/scripts/single-feedback.mjs'
import {destination,feedbackPolicy} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})
function folder(root,name){
 check(path.isAbsolute(root)&&fs.lstatSync(root).isDirectory(),'invalid local root')
 const dir=path.join(fs.realpathSync(root),name)
 fs.mkdirSync(dir,{mode:0o700,recursive:true})
 check(fs.lstatSync(dir).isDirectory(),'invalid inbox')
 return dir
}
function load(file){
 const stat=exists(file)
 if(!stat)return null
 check(stat.isFile()&&stat.size<24576,'invalid record')
 const r=JSON.parse(fs.readFileSync(file,'utf8'))
 check(isTicket(r.id)&&r.id+'.json'===path.basename(file)&&r.proof===issueProof(r.body)&&
  r.scope===singleScope&&r.subject&&r.body,'inconsistent record')
 return r
}
function putOnce(file,record){
 const temp=file+'.'+randomUUID()
 const fd=fs.openSync(temp,'wx',0o600)
 try{
  try{fs.writeFileSync(fd,JSON.stringify(record));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  try{fs.linkSync(temp,file)}catch(e){if(e.code!=='EEXIST')throw e}
 }finally{fs.unlinkSync(temp)}
 const copy=load(file)
 check(copy?.subject===record.subject&&copy?.proof===record.proof,'submission conflict')
 return copy
}
function ticket(dir,id){
 check(isTicket(id),'invalid ticket')
 return path.join(dir,id+'.json')
}
const receipt=(r,state)=>({id:r.id,proof:r.proof,state})
export function privateInbox({root,account,now=Date.now,capacity=144}){
 check(typeof account==='string'&&account.trim(),'missing identity')
 const queue=folder(root,'pending'),stored=folder(root,'received')
 const subject=hash([singleScope,account])
 const capability=()=>({scope:singleScope,repository:destination,private:true,id:1507096274,owner:38276497,
  ready:true,audience:'community',...feedbackPolicy,account,localOnly:true})
 function status(id){
  const saved=load(ticket(stored,id))
  const row=saved||load(ticket(queue,id))
  if(!row)return {id,state:'absent',authoritative:true}
  check(row.subject===subject,'wrong sender')
  return receipt(row,saved?'archived':'queued')
 }
 function enqueue(message){
  check(message.scope===singleScope&&Object.keys(message).sort().join(',')==='body,id,scope','invalid envelope')
  const {id}=message,body=issueBody(message.body),proof=issueProof(body)
  const previous=status(id)
  if(previous.state!=='absent'){
   check(previous.proof===proof,'submission conflict')
   return previous
  }
  check(fs.readdirSync(queue).filter(f=>f.endsWith('.json')).length<capacity,'busy')
  putOnce(ticket(queue,id),{id,scope:singleScope,subject,proof,body,created:now()})
  return status(id)
 }
 return {capability,status,enqueue}
}
// Kept out of the client adapter. A crash after the durable write but before
// removal of the temporary copy is repaired by reading the same ticket again.
export function authorInbox({root},identity){
 // A trusted test host supplies the current owner, never the submission.
 const owner=()=>check(typeof identity==='function'&&identity()===38276497,'owner access required')
 owner()
 const queue=folder(root,'pending'),stored=folder(root,'received')
 const lookup=id=>{owner();return load(ticket(stored,id))}
 const list=()=>{
  owner()
  return fs.readdirSync(queue).filter(name=>isTicket(name.slice(0,-5))&&name.endsWith('.json')).map(s=>s.slice(0,-5))
 }
 function archive(id,afterSave){
  owner()
  const file=ticket(queue,id),pending=load(file),existing=lookup(id)
  if(!pending)return existing?receipt(existing,'archived'):{id,state:'absent'}
  const saved=putOnce(ticket(stored,id),pending)
  afterSave?.()
  owner()
  const live=load(file)
  if(live){
   check(saved.proof===live.proof&&saved.subject===live.subject&&lookup(id)?.proof===saved.proof,'record changed')
   // Retire only the redundant queue copy after a durable, verified read.
   fs.unlinkSync(file)
  }
  return receipt(saved,'archived')
 }
 // A simulated retention window reports counts only. No purge or flagging.
 function audit({at=Date.now(),trialDays=null}={}){
  owner()
  check(Number.isSafeInteger(at)&&(trialDays===null||Number.isSafeInteger(trialDays)&&trialDays>=0),'invalid audit period')
  const ids=new Set([...list(),...fs.readdirSync(stored).filter(n=>n.endsWith('.json')&&isTicket(n.slice(0,-5))).map(n=>n.slice(0,-5))])
  let received=0,queued=0,duplicateCopies=0,trialCount=0
  for(const id of ids){
   const a=lookup(id),p=load(ticket(queue,id))
   if(a&&p){
    check(a.subject===p.subject&&a.proof===p.proof,'submission conflict')
    duplicateCopies++
   }
   if(a)received++
   else if(p)queued++
   if(trialDays!==null&&a&&at-a.created>=trialDays*86400000)trialCount++
  }
  owner()
  return {received,queued,duplicateCopies,trialCount,...feedbackPolicy,deleted:0}
 }
 return {list,lookup,archive,audit}
}
