import {intake} from './intake-fixture.mjs'
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {validateResourcePayload} from '../plugins/sld/skills/sld/scripts/recommend.mjs'

export const urls=['https://github.com/sample/ui','https://github.com/sample/prd','https://github.com/other/ui','https://example.org/design']
export const version='a'.repeat(40)
export const manifest=(v=version)=>({version:v,license:'示例授权',platform:'Figma',completeInventory:true,
  files:[{file:'SKILL.md',role:'entry',proof:hash('entry'),dependencies:['layout.md']},
    {file:'layout.md',role:'rule',proof:hash('layout')},{file:'notes.md',role:'other',proof:hash('notes')}],covered:[]})
export const example={version,key:'row-width',type:'exception',topics:['layout'],workflows:['design','prd'],
  section:'layout.md',observation:'列表行应跟随容器宽度',rule:'补充内部标题的宽窄屏验证',
  scenario:'带尾部操作的列表行',execution:'标题占据剩余空间',acceptance:'收窄时确认尾部操作仍可见',
  exception:'图标可以固定尺寸',verification:'unverified'}
export const summary={category:'method',basis:'candidate',scenario:'设置列表',problem:'尾部操作被遮挡',cause:'标题宽度固定',
  solution:'给标题留剩余宽度',rule:'确认尾部操作可见',exception:'定宽图标'}
export function service(){
  const {config}=intake()
  config.simulation=true
  const allow=new Set(urls),grants=new Set(),rows=new Map()
  const publicSource=link=>({public:allow.has(link),link,final:link,anonymous:true,publicPath:true,safeHost:true,
    defaultBranch:'main',verified:true,version})
  const api={config,allow,grants,rows,publicSource,capability:()=>({...config}),
    find:term=>[...allow].filter(x=>x.endsWith('/'+term)),authorized:(...args)=>grants.has(hash(args)),
    status(id){
      const row=rows.get(id)
      return row?{id,state:row.state,proof:row.proof}:{id,state:'absent'}
    },
    enqueue(input){
      check(Object.keys(input).sort().join(',')==='id,payload'&&/^[\da-f-]{36}$/.test(input.id),'envelope')
      const {id,payload}=input
      const proof=hash(validateResourcePayload(payload,api.publicSource))
      if(rows.has(id))check(rows.get(id).proof===proof,'conflict')
      else rows.set(id,{id,proof,payload:structuredClone(payload),state:'queued'})
      return api.status(id)
    },
    store(id){
      const r=rows.get(id)
      check(r.proof===hash(validateResourcePayload(r.payload,api.publicSource)),'changed')
      r.state='archived'
      return api.status(id)
    }}
  return api
}
