// Descriptions for public chat shortcuts. CLI operations such as probe and bind
// are documented separately, and are never executed by the help path.
import {pathToFileURL} from 'node:url'
const commands=[
  ['prd','梳理需求，编写 PRD 或绘制原型','Define requirements, write a PRD or draw a prototype'],
  ['prd upd','更新已有需求或原型，也可按 UI 反推','Update a PRD or prototype, including changes inferred from UI'],
  ['design','制作正式 UI，或基于现有设计延展新页面','Create UI designs or extend an existing design to new screens'],
  ['design upd','修改已有设计稿，也可按 PRD 调整','Revise existing UI designs, including changes from a PRD'],
  ['review','汇总本次交付，同一需求持续更新一张复盘卡','Summarize delivery and maintain one review card per requirement'],
  ['review xx','将 xx 换成问题编号，查询原因、改法和状态变化','Replace xx with the issue number to see the cause, fix and status history'],
  ['upd','查看当前版本、本机更新时间和摘要，有新版时选择是否更新','Check for SLD updates and confirm installation in this client. View the current version, local update time and release notes'],
  ['grill me','通过逐项提问澄清需求和边界','Clarify requirements and scope through focused questions'],
  ['handoff','整理当前进度、决定和后续工作，供交接。Codex 桌面端用 @sld hf 追加，换行列出待办后确认','Prepare progress, decisions and next steps for a handoff. In desktop Codex, use @sld hf append followed by one task per line and confirm'],
  ['resume','查找中断任务或交接摘要，核对进度后接着做','Find unfinished tasks or handoffs, verify progress and continue'],
  ['materials','绑定项目资料或恢复某一版的工程文件','Bind project sources or restore a checkpoint into a new folder'],
  ['archive','封存项目全部子断点、历史和资料并生成项目总复盘','Archive the current project and save a retrospective'],
  ['list archives','查看归档，在列表中选择版本或继续工作','Browse archives, inspect a version or continue from it'],
  ['storage','查看保存位置与推荐设置','View storage locations and suggestion settings'],
  ['storage check','立即重新评估存储方案，不改变设置','Reassess storage now without changing settings'],
  ['storage setup','选择交接文档的保存位置','Choose where to save handoff documents'],
  ['storage set 2,8','设置推荐时机，例如满 2 个月且参与 8 个不同项目后','Set when to suggest changes, for example after 2 months and 8 distinct projects'],
  ['memory','查看项目已有的交接摘要','View the saved project summary'],
  ['material','从已绑定的私有库读取指定参考资料','Read a specific reference from a connected private repository'],
  ['transfer','查看或迁移旧版项目断点','Inspect or migrate a legacy project checkpoint'],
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
  return topic.trim().toLowerCase().replace(/\s+/g,' ')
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
  if(commands.some(c=>c[0]===topic))return topic
}
export function commandTable(topic='',locale='en',translate){
  const target=localeOf(locale)
  if(translate&&!['zh-CN','en'].includes(target)){
    return textFields(target,[commandTable(topic,'en')],translate).values[0]
  }
  const col=displayLocale(locale)==='zh-CN'?1:2
  const key=normalize(topic).replace(/^review #?\d+$/,'review xx')
  const title=col===2?'Command | Purpose':'指令 | 用途'
  if(!key){
    const zh=col===1
    const line=(name,aliases=[],wording)=>{
      const row=commands.find(r=>r[0]===name)
      const labels=aliases.length?aliases:namesFor(name)
      return '| '+labels.map(v=>'\x60@sld '+v+'\x60').join(' / ')+' | '+(wording||row[col])+' |'
    }
    const section=(heading,...rows)=>['### '+heading,'','| '+title+' |','| --- | --- |',...rows].join('\n')
    return [
      section(zh?'常用入口':'Essentials',line('upd',['update','upd']),line('help')),
      section(zh?'设计':'Design',line('design',['design','des'],zh?'新建设计、修改或延展 UI，也可从断点继续':'Create, revise or extend a UI, or resume from a checkpoint')),
      section(zh?'需求与原型':'Requirements and prototypes',line('prd',[],zh?'梳理或更新需求，编写 PRD 或绘制原型，可从断点继续':'Define or revise requirements, write a PRD, prototype or resume')),
      section(zh?'断点与接力':'Checkpoints and handoffs',line('handoff',['handoff','hf']),line('resume',['resume','res']),
        zh?'| 设置保存位置 | 直接说「SLD 配置同步」 |':'| Storage location | Say “SLD configure sync” |',
        line('materials'),line('storage'),line('storage check'),line('storage setup'),line('storage set 2,8'),line('memory'),line('transfer')),
      section(zh?'复盘、学习与归档':'Review, learn and archive',line('review',['review','rev']),line('review xx'),
        line('learn'),line('archive',['archive','arc']),line('list archives',['list archives','list arc'])),
      section(zh?'外部资源':'External resources',zh?'| 收藏、学习或推荐 | 贴链接说「收藏这个 Skill」「学习这个项目」或「推荐给 SLD」 |':
        '| Save, study or suggest | Paste a link and say “save this skill”, “study this project” or “recommend to SLD” |',line('material')),
      section(zh?'反馈设置':'Feedback settings',line('feedback'),line('feedback status'),line('feedback on'),line('feedback off'))
    ].join('\n\n')
  }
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
  const [locale,...topic]=process.argv.slice(2)
  console.log(commandTable(topic.join(' '),locale))
}
