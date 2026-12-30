// Read-only preflight over caller-supplied, already frozen inventories.
import {check,hash} from '../plugins/sld/skills/sld/scripts/notes.mjs'
const normalized=file=>file.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC')
function inventory(list){
  const files=new Map(),parents=new Map()
  for(const row of list){
    const parts=row.path.split('/')
    check(parts.every(v=>v&&v!=='.'&&v!=='..'&&!/[<>:"\\|?*\p{Cc}]|[. ]$/u.test(v)&&
      !/^(\.git$|(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))/i.test(v)),'路径需要人工核对。')
    const key=normalized(row.path)
    check(!files.has(key)&&!parents.has(key),'文件名或父子路径冲突。')
    check(['100644','100755'].includes(row.mode)&&/^[a-f0-9]{40}$/.test(row.oid),'文件内容或类型不明确。')
    files.set(key,row)
    for(let i=1;i<parts.length;i++){
      const parent=parts.slice(0,i).join('/'),k=normalized(parent)
      check(!files.has(k)&&(!parents.has(k)||parents.get(k)===parent),'父目录存在大小写、规范化或文件冲突。')
      parents.set(k,parent)
    }
  }
  return files
}
export function preview({design,prd},existing=[]){
  const rows=[],sources={}
  for(const [mode,list] of Object.entries({design,prd})){
    check(list?.length,'缺少来源清单。')
    sources[mode]=inventory(list)
    for(const {path,mode:bits,oid} of list)rows.push({path:mode+'/'+path,mode:bits,oid})
  }
  inventory([...existing,...rows])
  const collisions=[...sources.design.keys()].filter(k=>sources.prd.has(k)).length
  return {rows,collisions,baseline:hash([design,prd,existing]),
    manual:rows.filter(r=>/(^|\/)(agents\.md|readme.*|license.*|\.github)(\/|$)/i.test(r.path)).map(r=>r.path)}
}
