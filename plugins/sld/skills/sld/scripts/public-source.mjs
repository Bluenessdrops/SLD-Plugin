// No Git credentials or automatic downloads from links in a note. The built-in
// resolver contacts one public API origin, without following redirects.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {check} from './notes.mjs'
import {sourceLink} from './resources.mjs'
import {safePath} from './source.mjs'

const invalid='无法匿名核实公开来源或指定版本。'
const commit=x=>typeof x==='string'&&/^[0-9a-f]{40}$/i.test(x)
const encode=s=>s.split('/').map(encodeURIComponent).join('/')
function anonymous(endpoint){
  const client=[
    'const res=await fetch(process.argv[1],{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(8000),',
    'headers:{Accept:"application/vnd.github+json","User-Agent":"SLD-public-reference"}})',
    'if(res.status===404)process.exit(44)',
    'if(res.status===422&&/^No commit found for SHA/.test((await res.clone().json()).message))process.exit(44)',
    'if(!res.ok||!res.headers.get("content-type")?.includes("application/json"))process.exit(1)',
    'for await (const b of res.body)process.stdout.write(b)'
  ].join('\n')
  const r=spawnSync(process.execPath,['--input-type=module','-e',client,'https://api.github.com'+endpoint],{
    env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{},
    maxBuffer:2_000_000,windowsHide:true,timeout:10000,encoding:'utf8'})
  if(r.status===44)return null
  check(r.status===0,invalid)
  return JSON.parse(r.stdout)
}
function verifiedFile(row,file){
  check(row?.type==='file'&&!row.target&&!row.submodule_git_url&&row.path===file&&
    row.encoding==='base64'&&row.size<=1_000_000&&commit(row.sha),invalid)
  const raw=Buffer.from(row.content,'base64')
  check(raw.length===row.size&&createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex')===row.sha,invalid)
  return {file,proof:createHash('sha256').update(raw).digest('hex'),bytes:raw.length}
}
// Exact text of the PolyForm Noncommercial 1.0.0 license shipped in LICENSE.
// A matching heading, project name or package declaration alone is insufficient.
const knownLicenses=new Map([
  ['ffcca38841adb694b6f380647e15f17c446a4d1656fed51a1e2041d064c94cc8','PolyForm-Noncommercial-1.0.0']
])
export function licenseEvidence(row){
  const declared=row?.license?.spdx_id
  const code=typeof declared==='string'&&/^[A-Za-z0-9.+-]+$/.test(declared)&&
    !/^(?:unknown|none|noassertion)$/i.test(declared)?declared:null
  const receipt=row?.content&&row?.path?verifiedFile(row,row.path):null
  const recognized=knownLicenses.get(receipt?.proof)
  check(!recognized||!code||recognized===code,'许可标识与固定版本的文件内容不一致。')
  return {license:recognized||code||'unknown',licenseFile:receipt,
    licenseBasis:recognized?'exact-content':code?'public-metadata':'unverified'}
}
export function inspectPublic(link,files=[],api=anonymous){
  const initial=sourceLink(link)
  check(initial.source.startsWith('https://github.com/')&&Array.isArray(files)&&files.length<=16,invalid)
  const name=initial.source.slice('https://github.com/'.length),base='/repos/'+encode(name)
  const repo=api(base)
  check(repo&&repo.full_name?.toLowerCase()===name&&repo.private===false&&repo.visibility==='public'&&
    !repo.disabled&&repo.default_branch&&repo.owner?.login,invalid)
  const refs=[]
  let version,ref
  if(commit(initial.ref)){
    version=initial.ref.toLowerCase()
  }else{
    const paths=initial.ref?[initial.ref,...initial.subpath.split('/').filter(Boolean)]:[repo.default_branch]
    check(paths.length<=12,invalid)
    // Try each possible branch/tag boundary, including refs containing slashes.
    for(let i=1;i<=paths.length;i++){
      const key=paths.slice(0,i).join('/')
      const resolved=api(base+'/commits/'+encodeURIComponent(key))
      if(!resolved)continue
      check(commit(resolved.sha),invalid)
      refs.push({name:key,commit:resolved.sha})
    }
    check(refs.length===1,'分支或文件路径不唯一，请给出固定提交。')
    version=refs[0].commit;ref=refs[0].name
  }
  const item=sourceLink(link,repo.default_branch,refs)
  const contents=file=>api(base+'/contents/'+encode(file)+'?ref='+version)
  const requested=new Set()
  for(const file of files){
    check(typeof file==='string'&&file.length<=450&&safePath(file)&&/^[\p{L}\p{N}._ /-]+$/u.test(file),invalid)
    requested.add(file)
  }
  const manifest=[]
  if(item.subpath||initial.ref){
    const entry=contents(item.subpath)
    if(/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\//.test(initial.link)){
      manifest.push(verifiedFile(entry,item.subpath))
      requested.delete(item.subpath)
    }else check(Array.isArray(entry),invalid)
  }
  for(const file of requested)manifest.push(verifiedFile(contents(file),file))
  const license=api(base+'/license?ref='+version)
  const info={link:initial.link,final:initial.link,verified:true,anonymous:true,public:true,publicPath:true,safeHost:true,
    defaultBranch:repo.default_branch,references:refs,version,ref:ref||initial.ref,
    attribution:repo.owner.login,...licenseEvidence(license),files:manifest}
  return info
}
