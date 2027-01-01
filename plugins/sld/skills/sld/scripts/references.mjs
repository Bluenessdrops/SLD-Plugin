// Only paths supplied explicitly on this device are opened. A received manifest is data.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
const ensure=(ok,why)=>{if(!ok)throw Error(why)}
const safeName=p=>typeof p==='string'&&p.length<=320&&p.split('/').every(c=>
  c&&c.trim()===c&&!c.startsWith('.')&&!/[\\:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(c)&&
  !/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(c)&&!c.endsWith('.'))
const clean=v=>typeof v==='string'&&!!v.trim()&&v.length<=180&&!/[\u0000-\u001f]/.test(v)
export function validateFiles(rows,sealed=true){
  ensure(Array.isArray(rows)&&rows.length>0&&rows.length<=48,'每份交接支持 1–48 个明确引用。')
  const names=new Set()
  for(const row of rows){
    ensure(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>
      ['path','role','purpose'].includes(k)||sealed&&k==='sha256')&&safeName(row.path)&&clean(row.purpose)&&
      ['requirement','artifact'].includes(row.role)&&(!sealed||typeof row.sha256==='string'&&/^[a-f0-9]{64}$/.test(row.sha256)),
      '请核对项目相对路径、用途和引用类别。')
    const key=row.path.normalize('NFC').toLowerCase()
    ensure(!names.has(key),'引用路径重复。')
    names.add(key)
  }
  return true
}
function observe(cwd,name,role,copy=false){
  ensure(safeName(name),'仅允许明确授权的项目内相对路径。')
  let file=fs.realpathSync(cwd)
  for(const segment of name.split('/')){
    file=path.join(file,segment)
    ensure(!fs.lstatSync(file).isSymbolicLink(),'不跟随符号链接')
  }
  const limit=role==='requirement'?1024*1024:64*1024*1024
  const stat=fs.statSync(file)
  ensure(stat.isFile()&&stat.size>0&&stat.size<=limit,'文件类型或大小超出核对范围')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    const opened=fs.fstatSync(fd)
    ensure(opened.dev===stat.dev&&opened.ino===stat.ino&&opened.size===stat.size,'文件正在变化')
    const digest=createHash('sha256'),buffer=Buffer.alloc(65536),chunks=[]
    let count=0,n
    while((n=fs.readSync(fd,buffer,0,buffer.length,null))){
      count+=n
      ensure(count<=limit,'文件超限')
      if(copy||role==='requirement')chunks.push(Buffer.from(buffer.subarray(0,n)))
      if(role!=='requirement')digest.update(buffer.subarray(0,n))
    }
    ensure(count===stat.size&&fs.fstatSync(fd).mtimeMs===opened.mtimeMs,'文件正在变化')
    let text
    if(role==='requirement'){
      text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)).replace(/\r\n?/g,'\n')
      ensure(text.trim()&&!text.includes('\0'),'必读原文需为非空 UTF-8 文本')
      digest.update(text)
    }
    return {text,sha256:digest.digest('hex'),bytes:copy?Buffer.concat(chunks):undefined}
  }finally{fs.closeSync(fd)}
}
function reason(e){
  if(e.code==='ENOENT')return '文件缺失或未同步'
  if(['EPERM','EACCES'].includes(e.code))return '无读取权限'
  if(e.code)return '文件或编码不可读取'
  return e.message
}
// A received manifest never grants permission to open files on this machine.
const authorized=new WeakMap()
export function localSources(files){
  const result=new Map()
  for(const row of files||[]){
    const cwd=authorized.get(row)
    if(cwd){
      const observed=observe(cwd,row.path,row.role,true)
      ensure(observed.sha256===row.sha256,'引用在保存前已改变。')
      result.set(row.path,observed.bytes)
      result.cwd=cwd
    }
  }
  return result
}
export function sealFiles(cwd,data){
  if(!data||data.files===undefined)return data
  validateFiles(data.files,false)
  return {...data,files:data.files.map(row=>{
    try{
      const sealed={...row,sha256:observe(cwd,row.path,row.role).sha256}
      authorized.set(sealed,fs.realpathSync(cwd))
      return sealed
    }
    catch(e){throw Error(row.path+' '+reason(e)+'。请补齐或在 uncertain 中列明缺口。')}
  })}
}
export function manifest(files){
  return files?.map((f,i)=>'R'+(i+1)+' '+(f.role==='requirement'?'必读原文':'产物版本')+' '+f.path+' · '+f.purpose+' · SHA256 '+f.sha256).join('\n')||''
}
export function bindFile(s,cwd,id,name){
  const files=s.relay?.files||[]
  ensure(s.bindings&&/^R[1-9]\d*$/.test(id)&&files[+id.slice(1)-1]&&safeName(name),'用 verify R编号 已核实的项目相对路径。')
  s.bindings[id]={cwd:fs.realpathSync(cwd),name}
}
// Never use a portable record's path as a local capability.
export function compareFiles(s){
  const gaps=[],docs=[],issues=[]
  if(s.bindings)for(const [i,f] of (s.relay?.files||[]).entries()){
    const id='R'+(i+1),local=s.bindings[id],label=id+' '+f.path
    if(f.role==='artifact'&&s.verifiedRev!==undefined&&s.rev>s.verifiedRev&&!s.recovering)continue
    if(!local){issues.push({id,code:'unbound'});gaps.push(label+' 待用 verify 核对');continue}
    try{
      const actual=observe(local.cwd,local.name,f.role)
      if(actual.sha256!==f.sha256){
        issues.push({id,code:'version_mismatch'})
        gaps.push(label+' 版本不符，预期 '+f.sha256.slice(0,12)+'，实际 '+actual.sha256.slice(0,12))
      }else if(f.role==='requirement')docs.push({label,text:actual.text,digest:actual.sha256})
    }catch(e){
      issues.push({id,code:e.code==='ENOENT'?'missing_or_syncing':
        ['EACCES','EPERM'].includes(e.code)?'access_denied':'unreadable'})
      gaps.push(label+' '+reason(e))
    }
  }
  return {gaps,docs,issues}
}
export function requireFiles(s){
  const {gaps}=compareFiles(s)
  ensure(!gaps.length,'引用未验证，先只读核实。'+gaps.join(' / '))
}
