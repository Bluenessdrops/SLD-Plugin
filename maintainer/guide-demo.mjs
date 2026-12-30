// Reproducible walk-through. The fixture never sees any real user profile.
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {asText,promptPanel,choosePanel,guide,deadlines} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-onboarding-'))
const env={HOME:root,USERPROFILE:root,SLD_HOME:path.join(root,'state')}
const session='example'
const when=Date.UTC(2028,0,31,8)
const date=ms=>new Date(ms).toISOString().slice(0,10)
const show=p=>asText(p).split('\n').map(line=>'> '+line).join('\n>\n')
const select=(card,answer,now=when)=>choosePanel(env,session,{id:card.id,answer},{now})
const pause=(id,now,options={})=>guide(env,session,{work:true,delivered:true,project:'demo',
  resultId:id,point:'pause',locale:'zh-CN',...options},undefined,now)
const emit=(...lines)=>console.log(lines.join('\n\n')+'\n')
try{
  for(const d of ['iCloudDrive','OneDrive'])fs.mkdirSync(path.join(root,d))
  const p=promptPanel(env,session,'start',{locale:'zh-CN',now:when})
  emit('# SLD · 第一次使用时会看到什么','以下内容由本地开发版生成。云盘目录、时间和任务均为模拟数据。','## 只输入 @sld',show(p))
  const branch=select(p,'A').card
  emit('## 选 A 做设计，但还没说要做什么',show(branch),'如果已经说清要改哪张图，直接处理。选 C 时先查看断点，核对需求、变更和待办。')
  select(branch,'A')
  const storage=pause('first',when,{point:'start'}).card
  emit('## 第一次开始制作',show(storage),'只显示本机检测到的云盘。没有 iCloud 时，OneDrive 会排在第一位。暂时不选也可以继续工作。')
  select(storage,'skip')
  const times=deadlines(when)
  emit('## 选择“跳过，暂存本机”','假设 '+date(when)+' 选择跳过，下面是各次最早提醒日期。到期后等工作告一段落才询问。',show(pause('day7',times[0]).card))
  const rows=times.map((ms,i)=>{
    const card=i?pause('round'+i,ms).card:null
    if(card)select(card,'later',ms)
    return '| '+['7 天','1 个月','3 个月'][i]+' | '+date(ms)+' |'
  })
  emit(['| 距首次跳过 | 最早提醒日期（UTC） |','| --- | --- |',...rows].join('\n'),
    '若 5 月才回来，只问一次。选“只存本机，不再提醒”就停止提醒。随时可以说“SLD 配置同步”。','## 不同节点各显示一条')
  const hints=[['阶段完成','stage'],['纠正了做法','correction'],['准备离开','leaving'],['版本收尾','complete'],['不清楚有哪些功能','confused']]
  emit(['| 发生了什么 | 引导文案 |','| --- | --- |',...hints.map(([label,key])=>
    '| '+label+' | '+pause(key,times[2]+1000,{[key]:true}).text+' |')].join('\n'),
    '反馈邀请或重要提示优先。不会自动归档、分享资源或开启同步。','## 首屏选 C 查看功能',commandTable('','zh-CN'))
  emit('## 英文首屏',show(promptPanel(env,session,'start',{locale:'en',now:when})))
}finally{fs.rmSync(root,{recursive:true,force:true})}
