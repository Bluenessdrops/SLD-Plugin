// Descriptions for public chat shortcuts. CLI operations such as probe and bind
// are documented separately, and are never executed by the help path.
import {pathToFileURL} from 'node:url'
const groups=[
  ['基础','Basics',[['','','启动当前会话','Start this session'],['off','off','关闭本会话，保留进度','Pause this session and keep progress'],['help','help'],['update','upd','检查并在支持时更新','Check and update where supported']]],
  ['需求与设计','Requirements and design',[['design','des'],['prototype','prd']]],
  ['交接与归档','Handoffs and archives',[['handoff','hf'],['resume','res','接续最新有效断点或指定编号','Resume the latest valid checkpoint or a number'],['memory','mem','只读查看当前项目或指定编号','Inspect the current or numbered project'],['archive','arc'],['list resume','list res','列出活动项目与子断点数','List active projects and checkpoint counts'],['list archive','list arc']]],
  ['复盘与学习','Review and learning',[['review','rev','复盘当前项目，可指定多个 #xx','Review the current project or several #xx issues'],['learn','learn','提炼经验，可指定多个 #xx 或推荐给 SLD','Save lessons from #xx issues or recommend to SLD']]],
  ['设置','Settings',[['storage','sto'],['feedback','fb','查看或设置长期反馈开关','View or change ongoing feedback']]]
]
const commands=[
  ['prd','梳理需求，编写 PRD 或绘制原型','Define requirements, write a PRD or draw a prototype'],
  ['prd upd','更新已有需求或原型，也可按 UI 反推','Update a PRD or prototype, including changes inferred from UI'],
  ['design','制作正式 UI，或基于现有设计延展新页面','Create UI designs or extend an existing design to new screens'],
  ['design upd','修改已有设计稿，也可按 PRD 调整','Revise existing UI designs, including changes from a PRD'],
  ['review','汇总本次交付，同一需求持续更新一张复盘卡','Summarize delivery and maintain one review card per requirement'],
  ['review xx','将 xx 换成问题编号，查询原因、改法和状态变化','Replace xx with the issue number to see the cause, fix and status history'],
  ['upd','查看当前版本、本机更新时间和摘要，有新版时选择是否更新','Check for SLD updates and confirm installation in this client. View the current version, local update time and release notes'],
  ['handoff','整理当前进度、决定和后续工作，供交接。Codex 桌面端用 @sld hf 追加，换行列出待办后确认','Prepare progress, decisions and next steps for a handoff. In desktop Codex, use @sld hf append followed by one task per line and confirm'],
  ['resume','接续最新有效断点、项目 02 或子断点 02.01，编号过期先刷新','Resume the latest project, project 02 or child 02.01 after checking the current list'],
  ['archive','封存项目全部子断点、历史和资料并生成项目总复盘','Archive the current project and save a retrospective'],
  ['list archives','查看归档，在列表中选择版本或继续工作','Browse archives, inspect a version or continue from it'],
  ['storage','查看保存位置与推荐设置','View storage locations and suggestion settings'],
  ['storage check','立即重新评估存储方案，不改变设置','Reassess storage now without changing settings'],
  ['storage setup','选择交接文档的保存位置','Choose where to save handoff documents'],
  ['storage set 2,8','设置推荐时机，例如满 2 个月且参与 8 个不同项目后','Set when to suggest changes, for example after 2 months and 8 distinct projects'],
  ['memory','只读查看当前项目、项目 02 或子断点 02.01','Inspect the current project, project 02 or child 02.01 without switching'],
  ['learn','提炼并保存经验，可追加一个或多个复盘问题号','Extract and save lessons, optionally from one or more review issue numbers'],
  ['feedback','预览、修改或取消一次问题反馈，不改变长期分享','Preview, revise or cancel one issue without changing sharing settings'],
  ['feedback status','查看私有反馈的授权和接收状态','Check private feedback preferences and availability'],
  ['feedback on','查看并确认复盘、经验、归档与验收的分享范围','Review and confirm sharing for reviews, lessons, archives and checks'],
  ['feedback off','停止后续分享，保留个人副本','Stop future sharing and keep personal copies'],
  ['help','列出指令用途，或加指令名查看单条说明','List commands or add a command name to look up one description']
]

import {displayLocale,languageOf,localeOf,textFields} from './locale.mjs'
export {displayLocale}
export const clientLanguage=event=>languageOf(event)&&displayLocale(event)
function normalize(topic){
  return topic.trim().toLowerCase().replace(/^prototype\b/,'prd').replace(/^mem$/,'memory').replace(/^list archive$/,'list archives').replace(/^list res$/,'list resume').replace(/\s+/g,' ')
    .replace(/^des(?= |$)/,'design').replace(/^rev(?= |$)/,'review').replace(/^list arc$/,'list archives').replace(/^arc$/,'archive').replace(/^res$/,'resume').replace(/^hf$/,'handoff').replace(/^sto(?= |$)/,'storage')
    .replace(/^fb(?= |$)/,'feedback').replace(/^storage set(?: \d+\s*[,，]\s*\d+)?$/,'storage set 2,8')
    .replace(/^(prd|design) (upd|update) from (ui|prd)$/, '$1 $2').replace(/\bupdate$/,'upd')
}
// Keep aliases identical in full and topic help, including all subcommands.
function namesFor(name){
  const short=name.replace(/^review xx$/,'rev xx').replace(/^storage(?= |$)/,'sto').replace(/^feedback(?= |$)/,'fb')
  return name===short?[name]:[name,short]
}
export function helpTopic(tail){
  if(tail===undefined)return
  const text=normalize(tail)
  if(['','help','--help','?'].includes(text))return ''
  if(text==='review xx')return text
  const query=/^help (.+)$/.exec(text)?.[1]??/^(.+) --help$/.exec(text)?.[1]
  if(!query)return
  const topic=normalize(query)
  if(/^learn(?: #?\d+)+$/.test(topic))return 'learn'
  if(/^review #?\d+$/.test(topic))return 'review xx'
  if(groups.some(g=>g[2].some(row=>normalize(row[0])===topic))||commands.some(c=>c[0]===topic))return topic
}
export function commandTable(topic='',locale='en',translate){
  const target=localeOf(locale)
  if(translate&&!['zh-CN','en'].includes(target)){
    return textFields(target,[commandTable(topic,'en')],translate).values[0]
  }
  const col=displayLocale(locale)==='zh-CN'?1:2
  const key=normalize(topic).replace(/^review (?:#?\d+|xx)$/,'review')
  const zh=col===1
  const tables=[]
  for(const [cn,en,rows] of groups){
    const lines=[]
    for(const [full,short,cnText,enText] of rows){
      const id=normalize(full)
      if(key&&key!==id)continue
      const purpose=(zh?cnText:enText)??commands.find(c=>c[0]===id)[col]
      lines.push('| `@SLD'+(full?' '+full:'')+'` | '+(short?'`@'+short+'`':'—')+' | '+purpose+' |')
    }
    if(lines.length)tables.push(['### '+(zh?cn:en),'',zh?'| 完整指令 | 精简指令 | 用途 |':'| Full command | Shortcut | Purpose |','| --- | --- | --- |',...lines].join('\n'))
  }
  if(key==='storage')return tables.join('')+'\n\ncheck · setup · set x,y '+(zh?'（月数，项目数）':'(months, projects)')
  if(key==='feedback')return tables.join('')+'\n\non / off'
  if(tables.length)return tables.join('\n\n')
  const title=zh?'指令 | 用途':'Command | Purpose'
  const matches=commands.filter(([name])=>name===key||['storage','feedback'].includes(key)&&name.startsWith(key+' '))
  if(!matches.length)return commandTable('',locale)
  const lines=matches.map(row=>{
    const name=row[0]
    const label=[...namesFor(name),...(name==='archive'?['arc']:name==='list archives'?['list arc']:[]),...(name.endsWith('upd')?[name.replace(/upd$/,'update')]:[])]
      .map(c=>'`@sld '+c+'`').join(' / ')
    return '| '+label+' | '+row[col]+' |'
  })
  const intro=col===1?'贴链接说“收录到学习库”即可个人收藏。也可以说“推荐给 SLD”，只推荐选中的公开资源。':
    'Paste a link and say “save to my library” to keep it for yourself, or “recommend to SLD” to suggest selected public resources.'
  return [...(!key||key==='learn'?[intro,'']:[]),'| '+title+' |','| --- | --- |',...lines].join('\n')
}

// Use only explicitly supplied UI locale hints. Never infer the interface
// language from the operating system, repository or English command names.
export function commandHint(topic,event={},translate){
  const locale=languageOf(event)
  const target=locale?'Use '+(locale==='zh-CN'?'Simplified Chinese':locale==='en'?'English':'the validated '+locale+' copy when available, otherwise English')+'.':
    'Use the client interface language if known, otherwise the conversation language. Use Simplified Chinese for Chinese and English otherwise.'
  return ['Show SLD command help only. Do not run the listed actions, change tasks, access repositories or edit files.',
    target+' Honor explicit choices between Simplified Chinese and English. Do not translate commands. Keep command names in English and show one row per command.',
    commandTable(topic,locale,translate)].join('\n')
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  // The standalone help entry uses the same profile and prerequisite as the
  // normal CLI. Defer the import because that CLI uses this module for text.
  const [locale='en',...topic]=process.argv.slice(2)
  import('./sld.mjs').then(({cli,clientEnv})=>{
    const env=clientEnv?clientEnv(process.env):process.env
    console.log(cli(['help',...topic],env,process.cwd(),undefined,undefined,{locale}))
  }).catch(error=>{console.error('SLD · '+error.message);process.exitCode=1})
}
