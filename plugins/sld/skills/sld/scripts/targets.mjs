// Scope extraction only. Parsing an intent never authorizes a tool.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
export const digest=v=>createHash('sha256').update(v).digest('hex')
const bad=()=>{throw Error('unresolved_target')}
const safe=s=>typeof s==='string'&&s.length&&s===s.trim()&&!/[\\:\p{Cc}\p{Cf}]/u.test(s)&&
  !s.split('/').some(p=>!p||p==='.'||p==='..'||p.endsWith('.')||p.endsWith(' '))
const exact=(root,s)=>{
 if(typeof s!=='string')bad()
 const relative=s.startsWith(root+path.sep)?s.slice(root.length+1):s
 if(!safe(relative)||path.isAbsolute(relative))bad()
 return relative
}
export function inspectFile(root,name){
 const parts=exact(root,name).split('/')
 let dir=root
 if(fs.realpathSync(dir)!==root)bad()
 for(const [index,part] of parts.entries()){
  const last=index===parts.length-1
  const file=path.join(dir,part)
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!stat&&last)return null
  if(!stat||stat.isSymbolicLink()||fs.realpathSync(file)!==file)bad()
  if(!last){
   if(!stat.isDirectory())bad()
   dir=file
   continue
  }
  if(!stat.isFile()||stat.nlink!==1)bad()
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
  try{
   const opened=fs.fstatSync(fd)
   if(opened.ino!==stat.ino||opened.dev!==stat.dev||opened.nlink!==1||!opened.isFile())bad()
   const h=createHash('sha256'),buf=Buffer.allocUnsafe(65536)
   for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n))
   const end=fs.fstatSync(fd)
   if(end.ctimeMs!==opened.ctimeMs||end.size!==opened.size)bad()
   return h.digest('hex')
  }finally{fs.closeSync(fd)}
 }
 bad()
}
export function patchTargets(command){
 if(typeof command!=='string'||/[\0\r]/.test(command.replaceAll('\r\n','\n')))bad()
 const lines=command.replaceAll('\r\n','\n').replace(/\n$/,'').split('\n')
 if(lines.shift()!=='*** Begin Patch'||lines.pop()!=='*** End Patch')bad()
 const list=[]
 let prior
 for(const line of lines){
  const m=/^\*\*\* (Update File|Add File|Delete File|Move to): (.+)$/.exec(line)
  if(m){
   const action={'Add File':'create','Delete File':'delete','Update File':'update','Move to':'move-to'}[m[1]]
   if(action==='move-to'){
    if(prior!=='update')bad()
    list.at(-1).action='move-from'
   }
   list.push({name:m[2],action})
   prior=action
  }else{
   // Reject unknown directives, including indented directives a host may trim.
   if(!list.length||(/^\s*\*\*\*/.test(line)&&line!=='*** End of File')||
      (line!==''&&line!=='*** End of File'&&!/^(?:@@|[ +\-])/.test(line)))bad()
   prior=null
  }
 }
 if(!list.length)bad()
 return list
}
// Small literal read-only subset. No shell expansion, command substitution,
// options that execute programs, redirection, user-supplied wrappers or stdin.
const installedEntry=fileURLToPath(new URL('./sld.mjs',import.meta.url))
const literal=(raw,value)=>raw==='"'+value+'"'||raw==="'"+value+"'"||(!value.includes(' ')&&raw===value)
const windowsLiteral=(raw,value)=>/^[A-Za-z]:\\[\p{L}\p{M}\p{N}_./ +@\\-]+$/u.test(value)&&
 (literal(raw,value)||literal(raw,value.replaceAll('\\','/')))
function localFile(file){
 try{return fs.realpathSync(file)===file&&fs.lstatSync(file).isFile()}catch{return false}
}
// The installation and file inspector are supplied by this module, never by the tool input.
export function readCommand(command,scope,entry=installedEntry,inspect=localFile){
 if(typeof command!=='string'||!command||/[\p{Cc}$`;&|<>()*?{}!~#]/u.test(command))return false
 const words=command.trim().split(/ +/)
 const bin=words.shift()
 const windows=/^[a-z]:\\/i.test(entry)
 if(windows&&scope&&scope.cwd===scope.root){
  if(bin==='Get-Location')return !words.length
  if(bin==='Get-Content'){
   const match=/^Get-Content -LiteralPath (.+)$/.exec(command)
   if(!match)return false
   const root=path.win32.dirname(path.win32.dirname(entry))+'\\'
   const raw=match[1],value=raw.replace(/^(['"])(.+)\1$/,'$2').replaceAll('/','\\')
   if(!value.startsWith(root)||!/^(?:[\w-]+\.md|scripts\\[\w-]+\.mjs)$/.test(value.slice(root.length)))return false
   return windowsLiteral(raw,value)&&inspect(value)
  }
 }
 if(bin==='pwd')return !words.length
 if(['cat','ls','head','tail','wc'].includes(bin)){
  const flags={cat:/^-[benstuv]+$/,ls:/^-[alAFhtr1]+$/,wc:/^-[clmw]+$/,head:/^-(?:n|\d+)$/,tail:/^-(?:n|\d+)$/}
  return words.every(w=>/^[\p{L}\p{M}\p{N}_./-]+$/u.test(w)&&(!w.startsWith('-')||flags[bin].test(w)||w==='--'))
 }
 // Never allow arbitrary node arguments or a lookalike entry point.
 if(bin!=='node'||!scope||scope.cwd!==scope.root)return false
 const safeLiteral=(raw,value)=>/^[\p{L}\p{M}\p{N}_./ +@-]+$/u.test(value)&&literal(raw,value)
 const m=/^node (.+?) verify --from=([a-f0-9]{64}) (.+?)(?: --session=([a-zA-Z0-9_.:-]+))?$/.exec(command)
 if(!m||!(windows?windowsLiteral(m[1],entry):safeLiteral(m[1],entry))||m[2]!==scope.version||(m[4]&&m[4]!==scope.session))return false
 // A receipt can advance local reading only. The CLI verifies the pending token.
 if(/^(?:read(?: [a-f0-9]{10})?|--status-json|incidents|diagnose|progress)$/.test(m[3]))return true
 const ref=/^R([1-9]\d?) (.+)$/.exec(m[3])
 if(!ref)return false
 const name=scope.refs?.[Number(ref[1])-1]
 return typeof name==='string'&&!name.startsWith('-')&&safeLiteral(ref[2],name)
}
// Only a fixed, quoted stdin document can reach the checkpoint CLI. This
// is a separate operation, never a read or permission for arbitrary shell.
export function checkpointCommand(e,state){
 if(process.platform==='win32'||e.tool_name!=='exec_command'||e.agent_type==='subagent')return false
 const input=e.tool_input
 if(!input||typeof input.cmd!=='string'||Object.keys(input).some(k=>
   !['cmd','workdir','yield_time_ms','max_output_tokens'].includes(k)))return false
 if(input.workdir!==undefined&&input.workdir!==state.root)return false
 if(!/^[\p{L}\p{M}\p{N}_./ +@-]+$/u.test(installedEntry)||
    !/^[a-f0-9]{64}$/.test(state.version)||!/^[a-zA-Z0-9_.:-]+$/.test(e.session_id))return false
 const rows=input.cmd.split('\n')
 if(rows.at(-1)==='')rows.pop()
 const first=rows.shift(),last=rows.pop()
 const exact=level=>'node "'+installedEntry+'" relay '+level+' - --from='+state.version+
   ' --session='+e.session_id+" <<'SLD_HANDOFF'"
 if((first!==exact('standard')&&first!==exact('full'))||last!=='SLD_HANDOFF'||
    rows.some(line=>line.trim()==='SLD_HANDOFF'||/[\0\r]/.test(line)))return false
 try{
  const data=JSON.parse(rows.join('\n'))
  return !!data&&typeof data==='object'&&!Array.isArray(data)&&!Object.hasOwn(data,'files')
 }catch{return false}
}
const fsTool=/^mcp__filesystem__(read_file|read_text_file|read_multiple_files|list_directory|get_file_info|directory_tree|search_files)$/
export function classify(e,scope){
 const tool=e.tool_name,input=e.tool_input
 if(['Bash','bash','exec_command','shell','shell_command'].includes(tool)){
  const ok=input&&(!Object.hasOwn(input,'workdir')||(scope&&scope.root===input.workdir&&scope.cwd===scope.root))&&
   Object.keys(input).every(k=>['workdir','command','cmd','timeout','timeout_ms','yield_time_ms','max_output_tokens','description'].includes(k))
  return ok&&!(Object.hasOwn(input,'cmd')&&Object.hasOwn(input,'command'))&&readCommand(input.command??input.cmd,scope)?'read':'opaque'
 }
 if(['apply_patch','apply_patch_tool','Edit','Write','mcp__filesystem__write_file','mcp__filesystem__edit_file','mcp__filesystem__move_file'].includes(tool))return 'file'
 if(fsTool.test(tool)||['update_plan','request_user_input','view_image','list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'].includes(tool))return 'read'
 // Design reads stay subject to the existing design-specific hook too.
 if(/figma|figjam/i.test(tool)&&/(?:__get_screenshot|__get_metadata|__get_design_context|__get_variable_defs|__get_figjam)$/.test(tool))return 'design-read'
 return 'opaque'
}
export function describe(e,root,stateRoot){
 if(classify(e)!=='file')bad()
 const {tool_name:t,tool_input:i}=e
 if(!i||typeof i!=='object'||Array.isArray(i))bad()
 let targets
 if(t==='apply_patch'||t==='apply_patch_tool'){
  if(Object.keys(i).length!==1)bad()
  targets=patchTargets(i.command)
 }else if(t==='mcp__filesystem__move_file'){
  if(Object.keys(i).some(k=>!['source','destination'].includes(k)))bad()
  targets=[{name:i.source,action:'move-from'},{name:i.destination,action:'move-to'}]
 }else{
  const fields={Write:['file_path','content'],Edit:['file_path','old_string','new_string','replace_all'],
   mcp__filesystem__write_file:['path','content'],mcp__filesystem__edit_file:['path','edits','dryRun']}[t]
  if(!fields||Object.keys(i).some(k=>!fields.includes(k)))bad()
  if(fields.includes('content')&&typeof i.content!=='string')bad()
  if(t==='Edit'&&[i.old_string,i.new_string].some(s=>typeof s!=='string'))bad()
  if(t==='mcp__filesystem__edit_file'&&(!Array.isArray(i.edits)||!i.edits.length||i.dryRun===true))bad()
  targets=[{name:i[fields[0]],action:fields.includes('content')?'write':'update'}]
 }
 const seen=new Set()
 return targets.map(({name,action})=>{
  name=exact(root,name)
  const key=name.normalize('NFC').toLowerCase()
  const full=path.join(root,name)
  if(seen.has(key)||full===stateRoot||full.startsWith(stateRoot+path.sep))bad()
  seen.add(key)
  const before=inspectFile(root,name)
  if(action==='write')action=before===null?'create':'update'
  if((before===null)!==['move-to','create'].includes(action))bad()
  return {name,action,before}
 })
}
