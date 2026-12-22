// The private draft always exists before asking where to put a portable copy.
// Only a directory explicitly chosen by the user can become the default.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'

export const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const check=(ok,message)=>{if(!ok)throw Error(message)}
export const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
export function save(file,body){
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,typeof body==='string'?body:JSON.stringify(body)+'\n',{mode:0o600,flag:'wx'})
  fs.renameSync(tmp,file)
}
function directory(folder){
  check(typeof folder==='string'&&path.isAbsolute(folder)&&fs.statSync(folder).isDirectory(),'请选已有的绝对目录。')
  return fs.realpathSync(folder)
}
export function markdown(root,kind,key,body,{folder,remember=true,deliver=true}={}){
  check(['review','learn'].includes(kind)&&typeof key==='string'&&typeof body==='string'&&body.trim()&&
    body.length<=500000&&!/github_pat_|gh[pousr]_[\w]{20,}|BEGIN [A-Z ]*PRIVATE KEY|authorization:\s*bearer/i.test(body),'请核对 Markdown 的内容和范围。')
  const dir=path.join(root,'notes'),pref=path.join(dir,'destination.json')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const name='SLD-'+kind+'-'+hash(key).slice(0,16)+'.md'
  const draft=path.join(dir,name)
  save(draft,body)
  if(!deliver)return {draft}
  try{
    const choice=folder??(fs.existsSync(pref)?read(pref).directory:null)
    if(!choice)return {draft,operation:'choose-folder'}
    const resolved=directory(choice)
    check(folder||resolved===choice,'已记住的目录发生变化。')
    const file=path.join(resolved,name)
    const receipt=path.join(dir,hash(file)+'.json')
    const match=hash(body)
    if(file!==draft){
      if(!fs.existsSync(file)){
        fs.writeFileSync(file,body,{flag:'wx',mode:0o600})
      }else{
        const stat=fs.lstatSync(file)
        check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=2000000,'目的文件不安全。')
        const before=hash(fs.readFileSync(file,'utf8'))
        if(before!==match){
          if(!fs.existsSync(receipt)||read(receipt).hash!==before)return {draft,operation:'keep-manual-edits',file}
          save(file,body)
        }
      }
      check(fs.readFileSync(file,'utf8')===body,'回读不一致。')
      save(receipt,{hash:match})
    }
    if(folder&&remember===true)save(pref,{directory:resolved})
    return {draft,file,operation:'saved'}
  }catch{return {draft,operation:'choose-folder',reason:'目录不可用或文件不可安全写入，已保留本机草稿。'}}
}
