// Public Learn accepts an independently written, generic method. Never serialize a
// private card or a review issue into this payload. The intake and archive recheck it.
const keys=['scenario','problem','cause','solution','rule','exception']
const unsafe=/(?:https?:|www\.|[a-z0-9-]+\.(?:com|org|net|cn|io|app|dev|ai|design|co|me|md|png|jpeg|jpg)\b|[:：]\s*\d+|[/\\@#<>$`{}\[\]]|\d{5,}|[a-z0-9_-]{24,}|gh[pousr]_|sk-|github_pat_|bearer|password|token|api.?key|密钥|密码|电话|邮箱|客户名|项目名|[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\ufeff])/i
export function validLesson(o){
  return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length+2&&
    ['execution','defect','method'].includes(o.category)&&
    ['candidate','spec','reproduced','retested'].includes(o.basis)&&
    keys.every(k=>Object.hasOwn(o,k)&&typeof o[k]==='string'&&o[k].length>=2&&o[k].length<=180&&
      o[k]===o[k].trim()&&o[k]===o[k].normalize('NFKC')&&!unsafe.test(o[k]))
}
export function genericLesson(proposal,privateLabels){
  if(!proposal||typeof proposal!=='object'||Array.isArray(proposal))return
  const candidate=Object.fromEntries(Object.entries(proposal).map(([k,v])=>[k,typeof v==='string'?v.normalize('NFKC').trim():v]))
  if(!validLesson(candidate))return
  const body=keys.map(k=>candidate[k]).join('\n').toLowerCase()
  if(privateLabels.some(x=>typeof x==='string'&&x.length>=2&&body.includes(x.normalize('NFKC').toLowerCase())))return
  return candidate
}
