// Descriptions for public chat shortcuts. CLI operations such as probe and bind
// are documented separately, and are never executed by the help path.
import {pathToFileURL} from 'node:url'
const commands=[
  ['prd','梳理需求，编写 PRD 或绘制原型','整理需求、撰寫 PRD 或繪製原型','Define requirements, write a PRD or draw a prototype'],
  ['prd upd','更新已有需求或原型，也可按 UI 反推','更新既有需求或原型，也可從 UI 回推','Update a PRD or prototype, including changes inferred from UI'],
  ['design','制作正式 UI，或基于现有设计延展新页面','製作正式 UI，或依現有設計延伸新頁面','Create UI designs or extend an existing design to new screens'],
  ['design upd','修改已有设计稿，也可按 PRD 调整','修改既有設計稿，也可依 PRD 調整','Revise existing UI designs, including changes from a PRD'],
  ['review','汇总本次交付，同一需求持续更新一张复盘卡','彙整交付內容，同一需求持續更新一張回顧卡','Summarize delivery and maintain one review card per requirement'],
  ['review 03','查询问题 03 的原因、改法和状态变化','查詢問題 03 的原因、改法和狀態變化','Look up issue 03, including the cause, fix and status history'],
  ['upd','检查 SLD 插件更新，不安装','檢查 SLD 外掛更新，不安裝','Check for SLD updates without installing anything'],
  ['grill me','通过逐项提问澄清需求和边界','逐項提問，釐清需求和範圍','Clarify requirements and scope through focused questions'],
  ['handoff','整理当前进度、决定和后续工作，供交接','整理目前進度、決策和後續工作以便交接','Prepare progress, decisions and next steps for a handoff'],
  ['receive','读取交接摘要，核对接手范围','讀取交接摘要，確認接手範圍','Read a handoff and check what remains to be done'],
  ['resume','查找当前目录中可恢复的任务','尋找目前目錄中可復原的工作','Find resumable tasks in the current project directory'],
  ['memory','查看项目已有的交接摘要','查看專案既有的交接摘要','View the saved project summary'],
  ['material','从已绑定的私有库读取指定参考资料','從已連結的私人儲存庫讀取指定參考資料','Read a specific reference from a connected private repository'],
  ['transfer','查看或迁移旧版项目断点','查看或移轉舊版專案進度','Inspect or migrate a legacy project checkpoint'],
  ['learn','整理指定经验，区分待验证和已验证的做法','整理指定經驗，區分待驗證和已驗證的做法','Distinguish verified lessons from ideas that still need testing'],
  ['feedback status','查看是否已同意公开分享复盘统计','查看是否已同意公開分享回顧統計','Check whether public review sharing is enabled'],
  ['feedback on','同意今后复盘时免登录公开分享环境和检查统计','同意日後回顧時免登入公開分享環境與檢查統計','Opt in to sharing environment and check counts publicly on future reviews without signing in'],
  ['feedback off','关闭社区反馈，保留本地复盘','關閉社群回饋，保留本機紀錄','Opt out of community feedback and keep local reviews'],
  ['help','列出指令用途，或加指令名查看单条说明','列出指令用途，或加上指令名稱查看單項說明','List commands or add a command name to look up one description']
]

function language(tag){
  if(typeof tag!=='string'||tag.length>48)return
  try{return new Intl.Locale(tag.replaceAll('_','-')).baseName}catch{return}
}
function column(locale){
  if(!/^zh(?:-|$)/.test(locale))return 3
  return new Intl.Locale(locale).maximize().script==='Hant'?2:1
}
function normalize(topic){
  return topic.trim().toLowerCase().replace(/\s+/g,' ')
    .replace(/^(prd|design) (upd|update) from (ui|prd)$/, '$1 $2').replace(/\bupdate$/,'upd')
}
export function helpTopic(tail){
  if(tail===undefined)return
  const text=normalize(tail)
  if(['','help','--help','?'].includes(text))return ''
  const query=/^help (.+)$/.exec(text)?.[1]??/^(.+) --help$/.exec(text)?.[1]
  if(!query)return
  const topic=normalize(query)
  if(commands.some(c=>c[0]===topic)||topic==='feedback'||/^review #?\d+$/.test(topic))return topic
}
export function commandTable(topic='',locale='en'){
  const col=column(language(locale)||'en')
  const key=normalize(topic)
  const title=col===3?'Command | Purpose':'指令 | 用途'
  const issue=/^review #?(\d+)$/.exec(key)?.[1]
  const matches=commands.filter(([name])=>!key||name===(issue?'review 03':key)||key==='feedback'&&name.startsWith('feedback '))
  if(!matches.length)return commandTable('',locale)
  const lines=matches.map(row=>{
    const name=issue?'review '+issue:row[0]
    const label=[name,...(name.endsWith('upd')?[name.replace(/upd$/,'update')]:[])]
      .map(c=>'`@sld '+c+'`').join(' / ')
    const description=issue?row[col].replace('03',issue):row[col]
    return '| '+label+' | '+description+' |'
  })
  return ['| '+title+' |','| --- | --- |',...lines].join('\n')
}

// Use only explicitly supplied UI locale hints. Never infer the interface
// language from the operating system, repository or English command names.
export function commandHint(topic,event={}){
  const locale=[event.ui_locale,event.uiLocale,event.client_locale,event.clientLocale,event.locale,event._meta?.['openai/locale']]
    .map(language).find(Boolean)
  const target=locale?'Use the client language '+locale+'.':'Use the client interface language if known, otherwise the conversation language.'
  return ['Show SLD command help only. Do not run the listed actions, change tasks, access repositories or edit files.',
    target+' Honor explicit language requests. Translate the column headings and descriptions as needed. Keep command names in English and show one row per command.',
    commandTable(topic,locale)].join('\n')
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [locale,...topic]=process.argv.slice(2)
  console.log(commandTable(topic.join(' '),locale))
}
