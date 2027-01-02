// Opt-in, on-demand references. No database writes, URL resolution, model calls
// or executable interpretation. The environment supplies the only readable root.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {check,hash,read,save} from './notes.mjs'
import {resourceRoot} from './sync.mjs'
import {locked} from './resources.mjs'

const parts=new Set(['摘要','核心知识点','关键时间戳','操作步骤','相关资源','可溯源证据'])
const allowed=['research','recurrence','revision']
const clean=v=>v.replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu,'').trim()
const norm=s=>s.normalize('NFKC').toLowerCase()
const sha=v=>createHash('sha256').update(v).digest('hex')
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const cmp=(a,b)=>a<b?-1:a>b?1:0
const unique=xs=>[...new Set(xs)]
const unavailable='笔记目录不完整或不可读。'
function parse(raw){
  const m=/^---\n([\s\S]*?)\n---\n([\s\S]*)$/u.exec(raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'))
  check(m,unavailable)
  const header=new Map()
  for(const line of m[1].split('\n')){
    const pair=/^(bvid|videoKey|page|title|author|tags):\s*(.+)$/.exec(line)
    if(!pair)continue
    check(!header.has(pair[1]),unavailable)
    header.set(pair[1],JSON.parse(pair[2]))
  }
  const {bvid,videoKey,page,title,author='',tags=[]}=Object.fromEntries(header)
  check(/^BV[A-Za-z0-9]{10}$/.test(bvid)&&Number.isSafeInteger(page)&&page>=1&&page<=100000&&
    (!videoKey||videoKey===bvid+(page===1?'':'#p'+page)||videoKey===bvid+'#p'+page)&&
    typeof title==='string'&&title.length<=600&&typeof author==='string'&&author.length<=300&&
    Array.isArray(tags)&&tags.every(t=>typeof t==='string'&&t.length<=200),unavailable)
  const id=hash(['video',bvid,page])
  const meta={id,bvid,page,title:clean(title),author:clean(author),tags:tags.map(clean),
    link:'https://www.bilibili.com/video/'+bvid+(page===1?'':'?p='+page)}
  const chapters=new Map()
  for(const piece of m[2].split(/^##[ \t]+/m).slice(1)){
    const n=piece.indexOf('\n'),name=piece.slice(0,n).trim()
    if(n<0||!parts.has(name))continue
    const text=clean(piece.slice(n+1).split(/^#\s+/m)[0])
    if(!text)continue
    check(!chapters.has(name),unavailable)
    chapters.set(name,{text,proof:hash([id,name,meta.author,text])})
  }
  check(chapters.size>0,unavailable)
  // Omit private sections, task IDs and timestamps, even from the search index.
  const sections=Object.fromEntries([...chapters].map(([k,v])=>[k,v.proof]).sort(([a],[b])=>cmp(a,b)))
  return {meta,chapters,stamp:{version:hash([meta,sections]),sections}}
}
function scan(env){
  const base=env.SLD_NOTES_ROOT
  check(typeof base==='string'&&path.isAbsolute(base),'未指定已授权的笔记目录。')
  const root=path.resolve(base)
  check(fs.lstatSync(root).isDirectory()&&fs.realpathSync(root)===root,unavailable)
  const entries=new Map(),stats=[],tree=[]
  let bytes=0,count=0,duplicates=0
  function walk(folder,level){
    check(level<=8&&tree.length<2048,unavailable)
    const children=fs.readdirSync(folder).filter(s=>!s.startsWith('.')).sort()
    tree.push([folder,children])
    for(const name of children){
      const child=path.join(folder,name),s=fs.lstatSync(child)
      check(!s.isSymbolicLink(),unavailable)
      if(s.isDirectory()){walk(child,level+1);continue}
      if(!/\.md$/i.test(name))continue
      check(s.isFile()&&s.nlink===1&&s.size<=2_000_000&&++count<=10000&&(bytes+=s.size)<=128_000_000,unavailable)
      const fd=fs.openSync(child,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
      try{
        const info=fs.fstatSync(fd)
        check(info.isFile()&&info.dev===s.dev&&info.ino===s.ino&&info.size===s.size&&info.mtimeMs===s.mtimeMs,unavailable)
        const raw=fs.readFileSync(fd)
        check(raw.length===s.size,unavailable)
        const item=parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
        const prev=entries.get(item.meta.id)
        if(prev){
          check(prev.stamp.version===item.stamp.version,unavailable)
          duplicates++
        }else entries.set(item.meta.id,item)
        stats.push([child,s])
      }finally{fs.closeSync(fd)}
    }
  }
  walk(root,0)
  for(const [child,s] of stats){
    const now=fs.lstatSync(child)
    check(now.isFile()&&s.ino===now.ino&&s.dev===now.dev&&s.mtimeMs===now.mtimeMs&&s.size===now.size,unavailable)
  }
  for(const [folder,names] of tree)check(hash(fs.readdirSync(folder).filter(s=>!s.startsWith('.')).sort())===hash(names),unavailable)
  check(fs.realpathSync(root)===root,unavailable)
  const index=Object.fromEntries([...entries].sort(([a],[b])=>cmp(a,b)).map(([id,x])=>[id,x.stamp]))
  return {root,entries,index,duplicates}
}
function termsFor(query){
  check(typeof query==='string'&&query.trim()&&query.length<=240,'请给出具体问题或检索词。')
  const terms=norm(query).match(/[a-z0-9][a-z0-9._-]*|[\p{Script=Han}]+/gu)||[]
  const keys=unique(terms.flatMap(t=>/^\p{Script=Han}{3,}$/u.test(t)?
    [t,...Array.from(t).slice(1).map((b,i)=>Array.from(t)[i]+b)]:[t]).filter(t=>t.length>=2))
  check(keys.length>0&&keys.length<=80,'请提供更具体的检索词。')
  return keys
}
function search(entries,input){
  const terms=termsFor(input.query),limit=input.limit??5
  check(Number.isInteger(limit)&&limit>=1&&limit<=10,'最多返回 10 个相关片段。')
  const rows=[]
  for(const {meta,chapters,stamp} of entries.values()){
    const title=norm([meta.title,meta.bvid,...meta.tags].join(' '))
    const boost=terms.filter(t=>title.includes(t)).length*3
    let best
    for(const [section,{text,proof}] of chapters){
      const body=norm(text)
      const positions=terms.map(t=>body.indexOf(t)).filter(n=>n>=0)
      const score=boost+positions.length
      if(!score||best&&best.score>=score)continue
      const offset=Math.max(0,(positions.length?Math.min(...positions):0)-60)
      best={id:meta.id,version:stamp.version,bvid:meta.bvid,page:meta.page,title:meta.title,author:meta.author,link:meta.link,
        section,proof,score,excerpt:text.slice(offset,offset+360),duplicate:sha(body)}
    }
    if(best)rows.push(best)
  }
  const matches=new Map()
  for(const {duplicate,...row} of rows.sort((a,b)=>b.score-a.score||cmp(a.id,b.id))){
    if(!matches.has(duplicate))matches.set(duplicate,{...row,also:[]})
    else matches.get(duplicate).also.push({id:row.id,section:row.section,proof:row.proof,link:row.link})
  }
  return [...matches.values()].slice(0,limit)
}
function assess(index,refs){
  check(Array.isArray(refs)&&refs.length<=500,'引用清单无效。')
  return refs.map(({id,section,proof})=>{
    check(digest(id)&&parts.has(section)&&digest(proof),'引用无效。')
    const current=index[id]?.sections[section]
    return {id,section,state:!current?'withdrawn':current===proof?'current':'changed'}
  })
}
function changes(before,after){
  const added=[],changed=[],withdrawn=[]
  for(const id of Object.keys(after)){
    const old=before[id],item=after[id]
    if(!old)added.push(id)
    else if(old.version!==item.version)changed.push({id,sections:unique([...Object.keys(old.sections),...Object.keys(item.sections)])
      .filter(k=>old.sections[k]!==item.sections[k])})
  }
  for(const id of Object.keys(before))if(!after[id])withdrawn.push(id)
  return {added,changed,withdrawn}
}
export function knowledge(env,op,input={}){
  check(['lookup','chapter','refresh','check'].includes(op)&&allowed.includes(input.purpose),'请指定调研、复发排查或版本评审。')
  if(!env.SLD_NOTES_ROOT)return {state:'unconfigured',matches:[]}
  let snapshot
  try{snapshot=scan(env)}catch{return {state:'unknown',matches:[],reason:unavailable}}
  const {entries,index,root,duplicates}=snapshot
  const result={state:'current',referenceOnly:true,notes:entries.size,videos:new Set([...entries.values()].map(x=>x.meta.bvid)).size,
    duplicates,snapshot:hash(index)}
  if(op==='lookup')return {...result,matches:search(entries,input)}
  // An offline share can leave its empty mount point behind. An empty
  // listing alone cannot confirm withdrawal of every existing reference.
  if(op==='check'){
    const refs=assess(index,input.refs)
    if(!entries.size&&refs.length)return {state:'unknown',matches:[],reason:unavailable}
    return {...result,refs}
  }
  if(op==='chapter'){
    const item=entries.get(input.id),section=item?.chapters.get(input.section)
    check(section&&input.proof===section.proof,'所选章节已变更或撤回，请重新查阅。')
    const offset=input.offset??0
    check(Number.isSafeInteger(offset)&&offset>=0&&offset<section.text.length,'请核对阅读位置。')
    const text=section.text.slice(offset,offset+12000)
    return {...result,source:item.meta,section:input.section,version:item.stamp.version,proof:section.proof,
      text,offset,next:offset+text.length<section.text.length?offset+text.length:null}
  }
  // Only an explicit refresh persists a digest-only manifest. A failed scan
  // never advances it. Multiple machines can share a named source.
  const space=env.SLD_NOTES_SPACE||root
  const name='notes-'+hash(space)
  const dir=resourceRoot(env)
  const inside=path.relative(root,dir)
  check(inside==='..'||inside.startsWith('..'+path.sep)||path.isAbsolute(inside),'笔记目录只读。')
  return locked(dir,name,()=>{
    const target=path.join(dir,name+'.json')
    const stored=fs.existsSync(target)?read(target):null
    check(!stored||stored.schema===1&&stored.proof===hash(stored.index),'上次记录不可核实。')
    const previous=stored?.index||{}
    if(!entries.size&&Object.keys(previous).length)return {state:'unknown',reason:unavailable}
    if(stored?.proof!==result.snapshot){
      // Do not let a slower scan replace a more recent device's result.
      let live
      try{live=scan(env)}catch{return {state:'unknown',reason:unavailable}}
      if(hash(live.index)!==result.snapshot)return {state:'unknown',reason:unavailable}
      save(target,{schema:1,proof:result.snapshot,index})
      check(hash(read(target).index)===result.snapshot,'未核实笔记索引。')
    }
    return {...result,changes:changes(previous,index)}
  })
}
