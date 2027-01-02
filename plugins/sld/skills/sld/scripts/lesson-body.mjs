// This validator also runs at the private receiver and again at archival.
export const lessonScope='external-method-v1'
const fields=['scenario','problem','cause','solution','rule','exception']
const exact=(obj,keys)=>obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length===keys.length&&
  keys.every(k=>Object.hasOwn(obj,k))
const unsafe=/(?:https?:|www\.|[a-z0-9-]+\.[a-z]{2,}\b|[:：]\s*\d+|[/\\@#<>$`{}\[\]]|\d{5,}|[a-z0-9_-]{24,}|gh[pousr]_|sk-|github_pat_|bearer|password|token|api.?key|cookie|authorization|密钥|密码|电话|邮箱|账号|客户名|项目名|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])/iu
export function lessonBody(input){
  const fail=()=>{throw Error('请逐项脱敏后再确认学习摘要。')}
  if(!exact(input,['version','lesson','verification'])||typeof input.version!=='string'||
    !/^[a-f0-9]{40}$/.test(input.version)||!['passed','failed','unverified'].includes(input.verification))fail()
  const l=input.lesson
  if(!exact(l,['category','basis',...fields])||!['method','execution','defect'].includes(l.category)||
    l.basis!==(input.verification==='passed'?'retested':'candidate'))fail()
  const result={category:l.category,basis:l.basis}
  for(const key of fields){
    const v=l[key]
    if(typeof v!=='string'||v.length<2||v.length>180||v!==v.normalize('NFKC').trim()||unsafe.test(v))fail()
    result[key]=v
  }
  return {version:input.version,lesson:result,verification:input.verification}
}
