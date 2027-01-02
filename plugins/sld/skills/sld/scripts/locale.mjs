// Only code-owned UI copy belongs here. Do not pass user content or an entire card.
import {createHash} from 'node:crypto'
function canonical(tag){
  if(typeof tag!=='string'||tag.length>48||/[\r\n]/.test(tag))return
  try{
    const l=new Intl.Locale(tag.trim().replaceAll('_','-'))
    if(!l.language||l.language==='und')return
    return l.language==='zh'?'zh-CN':l.language==='en'?'en':l.baseName
  }catch{}
}
export function languageOf(event={}){
  if(typeof event==='string')return canonical(event)
  if(!event||typeof event!=='object')return
  return [event.explicit,event.ui,event.ui_locale,event.uiLocale,event.client_locale,event.clientLocale,
    event.locale,event._meta?.['openai/locale'],event.chat,event.conversationLocale].map(canonical).find(Boolean)
}
export const localeOf=input=>languageOf(input)||'en'
export const displayLocale=input=>localeOf(input)==='zh-CN'?'zh-CN':'en'
// The verbs in consent and sync explanations are ordinary language. The
// commands on menu rows, their aliases and backtick spans remain immutable.
const fixed=/\x60[^\x60]*\x60|@sld(?: help)?|SLD configure sync|iCloud Drive|OneDrive|GitHub|Codex|SLD|PRD|\{\{count\}\}|\b(?:design upd|prd upd|help(?! improve\b)|review|learn|archive|handoff|(?<!can )resume|upd|des|rev|arc|res|hf)\b/g
const bad=/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069<>|]|https?:|(?:^|\s)www\.|\]\s*\(|\x60|@sld|[*]{2}/i
// Protect commands before translation. Restore each placeholder in the same field, in order.
export function translateCopy(locale,parts,translate){
  const target=localeOf(locale),fallback={values:parts,translated:false}
  if(target==='zh-CN'||target==='en'||typeof translate!=='function'||!parts.length)return fallback
  try{
    const tokens=[],strings={}
    for(const [i,part] of parts.entries()){
      const words=[]
      strings['t'+i]=part.replace(fixed,word=>{words.push(word);return '{k'+i+'_'+words.length+'}'})
      tokens.push(words)
    }
    const id=createHash('sha256').update(JSON.stringify([target,strings])).digest('hex')
    const answer=translate({target,source:'en',id,strings:{...strings}})
    if(answer instanceof Promise){answer.catch(()=>{});return fallback}
    if(!answer||typeof answer!=='object'||Array.isArray(answer)||![null,Object.prototype].includes(Object.getPrototypeOf(answer))||
      Reflect.ownKeys(answer).length!==parts.length)return fallback
    const values=parts.map((part,i)=>{
      const key='t'+i
      const v=Object.getOwnPropertyDescriptor(answer,key)?.value
      if(typeof v!=='string'||!v.trim()||v.length>Math.max(160,part.length*6)||bad.test(v))throw Error()
      let n=0
      const result=v.replace(/\{k(\d+)_(\d+)\}/g,(token,row,pos)=>{
        if(row!==String(i)||pos!==String(++n)||n>tokens[i].length)throw Error()
        return tokens[i][n-1]
      })
      if(n!==tokens[i].length||/[{}]/.test(v.replace(/\{k\d+_\d+\}/g,''))||
        JSON.stringify(result.match(fixed))!==JSON.stringify(part.match(fixed)))throw Error()
      return result.trim()
    })
    return {values,translated:true}
  }catch{return fallback}
}
// Preserve line breaks, emphasis and command cells in Markdown. Static strings only.
export function textFields(locale,fields,translate){
  const spans=[],slots=fields.map(field=>field.split(/(\n+|\*\*|\||\x60[^\x60]*\x60|^### )/gm).map(x=>{
    if(!/[a-z]/i.test(x)||x.startsWith('\x60'))return x
    return {id:spans.push(x.trim())-1,left:x.match(/^\s*/)[0],right:x.match(/\s*$/)[0]}
  }))
  const result=translateCopy(locale,spans,translate)
  if(!result.translated)return {values:fields,translated:false}
  return {translated:true,values:slots.map(row=>row.map(x=>typeof x==='string'?x:x.left+result.values[x.id]+x.right).join(''))}
}

const messages={
  saved:['断点已保存在本机。','Checkpoint saved on this device.'],
  pending:['已写入同步目录，尚未确认另一端收到。','Saved to the sync folder. Receipt on the other device is unconfirmed.'],
  offline:['同步目录暂时不可用。','The sync folder is unavailable.'],
  unverified:['保存结果尚未核实，请先检查再重试。','Save status unknown. Check before retrying.'],
  queued:['已排队，等待入库。','Queued for submission.'],
  sent:['已提交至 SLD 私有 Feedback 库。','Submitted to the private SLD feedback repository.'],
  configured:['已保存断点设置。仅后续变更使用此设置。','Checkpoint preferences saved. They apply only to future changes.'],
  stale:['选项已变化，请重新打开当前面板。','These options have expired. Reopen the panel.'],
  changed:['保存位置已变化，请重新打开设置。','Storage settings changed. Please reopen settings.'],
  directory:['目录已变化，请重新选择。','The folder changed. Select a folder again.'],
  drives:['候选云盘已变化，请重新选择。','Available cloud drives changed. Please select again.'],
  path:['需要确认的完整目录路径。','Please confirm the full folder path.'],
  unavailable:['面板暂不可用，请直接说明任务。保留现有保存设置。','The panel is unavailable. Describe your task directly. Storage settings are unchanged.'],
  failed:['未能确认设置，请核对当前保存位置。','Could not verify the settings. Check the current storage location.'],
  local:['反馈服务暂不可用，结果仅保存在本机。','Feedback is unavailable. Your result stays on this device.']
}
export function message(key,locale,translate){
  if(!Object.hasOwn(messages,key))throw Error('Unknown UI message')
  return translateCopy(locale,[messages[key][displayLocale(locale)==='zh-CN'?0:1]],translate).values[0]
}
