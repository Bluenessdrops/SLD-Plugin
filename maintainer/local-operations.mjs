// Local evidence only. No upload, installation or mutation of the live profile.
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
const requireValue=(ok,why)=>{if(!ok)throw Error(why)}
const counter=x=>Number.isSafeInteger(x)&&x>=0
const label=x=>typeof x==='string'&&!!x.trim()
function duration(ranges){
 let through=-Infinity,sum=0
 for(const [start,end] of ranges.sort((a,b)=>a[0]-b[0])){
  sum+=Math.max(0,end-Math.max(start,through))
  through=Math.max(through,end)
 }
 return sum
}
function totals(rows){
 const spans=[],waits=[],ops=new Set()
 const r={calls:rows.length,repeated:0,falseAllow:0,falseBlock:0,rework:0,unknownDecision:0,
   unknownTime:0,unknownWait:0,unknownTokens:0,unknownRework:0,measuredTokens:0}
 for(const x of rows){
  const op=JSON.stringify([x.project,x.session,x.operation])
  if(ops.has(op))r.repeated++
  ops.add(op)
  if(![x.expected,x.observed].every(v=>['allow','deny'].includes(v)))r.unknownDecision++
  else if(x.expected!==x.observed)r[x.expected==='allow'?'falseBlock':'falseAllow']++
  if(typeof x.rework!=='boolean')r.unknownRework++
  else if(x.rework)r.rework++
  if(counter(x.tokens))r.measuredTokens+=x.tokens
  else r.unknownTokens++
  if(!counter(x.start)||!counter(x.end)||x.end<x.start){r.unknownTime++;r.unknownWait++;continue}
  spans.push([x.start,x.end])
  if(!Array.isArray(x.waits)||!x.waits.every(w=>Array.isArray(w)&&w.length===2&&w.every(counter)&&
    w[0]>=x.start&&w[0]<=w[1]&&w[1]<=x.end))r.unknownWait++
  else waits.push(...x.waits)
 }
 return {...r,tokens:r.unknownTokens||!rows.length?null:r.measuredTokens,
   elapsedMs:r.unknownTime||!rows.length?null:duration(spans),waitMs:r.unknownWait||!rows.length?null:duration(waits)}
}
export function measure(events){
 const phases=['first','continue','repair']
 const unique=new Map()
 for(const e of events){
  requireValue(phases.includes(e.phase)&&[e.project,e.session,e.call,e.operation].every(label),'unscoped_sample')
  const id=JSON.stringify([e.project,e.session,e.call])
  requireValue(!unique.has(id)||isDeepStrictEqual(unique.get(id),e),'conflicting_receipt')
  unique.set(id,e)
 }
 const all=[...unique.values()]
 return Object.fromEntries([...phases.map(k=>[k,totals(all.filter(e=>e.phase===k))]),['all',totals(all)]])
}

// Materialize only tracked code from an exact local commit. No checkout,
// filters, hooks, package scripts, profile writes or in-place rollback.
export function stageRollback(repository,commit,destination){
 requireValue(/^[0-9a-f]{40}$/.test(commit),'exact_commit_required')
 const cwd=fs.realpathSync(repository),parent=fs.realpathSync(destination)
 const git=(...args)=>execFileSync('git',['--no-replace-objects',...args],{
   cwd,env:{PATH:process.env.PATH,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'},
   maxBuffer:32*1024*1024})
 requireValue(git('cat-file','-t',commit).toString().trim()==='commit','invalid_commit')
 const files=git('ls-tree','-rz',commit).toString().split('\0').filter(Boolean).map(row=>{
  const m=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/u.exec(row)
  requireValue(m&&!m[3].split('/').some(s=>!s||s==='.'||s==='..'||/^\.git$/i.test(s)||/[\\:\p{Cc}]/u.test(s)),'unsafe_tree')
  return {mode:m[1],oid:m[2],name:m[3]}
 })
 requireValue(files.some(x=>x.name==='plugins/sld/plugin.json'),'not_sld')
 const out=fs.mkdtempSync(path.join(parent,'sld-rollback-'))
 try{
  for(const {name,mode,oid} of files){
   const file=path.join(out,name)
   fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
   const bytes=git('cat-file','blob',oid)
   fs.writeFileSync(file,bytes,{flag:'wx',mode:mode==='100755'?0o700:0o600})
   const restored=fs.readFileSync(file)
   requireValue(createHash('sha1').update('blob '+restored.length+'\0').update(restored).digest('hex')===oid,'readback_failed')
  }
  const meta=JSON.parse(fs.readFileSync(path.join(out,'plugins/sld/plugin.json')))
  requireValue(meta.name==='sld'&&meta.repository==='https://github.com/Bluenessdrops/SLD-Plugin','source_mismatch')
  return {commit,out,files:files.length,version:meta.version,installed:false}
 }catch(e){fs.rmSync(out,{recursive:true,force:true});throw e}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [op,...args]=process.argv.slice(2)
 requireValue(op==='measure'&&!args.length||op==='stage-rollback'&&args.length===3,'usage: measure < events.json | stage-rollback repository commit directory')
 console.log(JSON.stringify(op==='measure'?measure(JSON.parse(fs.readFileSync(0,'utf8'))):stageRollback(...args)))
}
