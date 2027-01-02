// Explicit post-install check. This is not a hook. No chat, model request,
// approval, trust mutation, shell command or automatic navigation.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {realpathSync} from 'node:fs'
import {hookReviewNotice} from '../skills/sld/scripts/releases.mjs'

const pluginId='sld@selflearning-design'
export function reviewReport(result,locale='zh-CN'){
  const zh=locale==='zh-CN'
  const rows=Array.isArray(result?.data)?result.data:[]
  const hooks=rows.flatMap(r=>r?.hooks||[]).filter(h=>h?.source==='plugin'&&h.pluginId===pluginId)
  const pending=hooks.filter(h=>['untrusted','modified'].includes(h.trustStatus))
  const incomplete=rows.some(r=>r?.errors?.length||r?.warnings?.length)
  const summary={pluginId,total:hooks.length,pending:pending.length,
    events:hooks.map(h=>({event:h.eventName,trust:h.trustStatus,enabled:h.enabled}))}
  if(pending.length)return {...summary,state:'approval-required',...hookReviewNotice(locale)}
  if(incomplete||!hooks.length||hooks.some(h=>!['trusted','managed'].includes(h.trustStatus)))
    return {...summary,state:'unverified',text:zh?'未核实 SLD 钩子的信任状态。':'SLD hook trust is unverified.'}
  if(hooks.some(h=>h.enabled!==true))
    return {...summary,state:'disabled',text:zh?'部分 SLD 钩子未启用。':'Some SLD hooks are disabled.'}
  return {...summary,state:'reviewed',text:zh?'列出的 SLD 钩子均已受信任或由管理员管理。尚未核实实际触发。':
    'Listed SLD hooks are trusted or managed. Actual execution has not been verified.'}
}

// Use the local app-server's read-only catalog. Do not read or write the trust
// store directly. Older clients and missing CLIs fall back to "unverified".
export function listHooks(cwd=process.cwd(),start=spawn){
  return new Promise(resolve=>{
    const p=start('codex',['app-server'],{cwd,windowsHide:true,stdio:['pipe','pipe','ignore']})
    const lines=createInterface({input:p.stdout})
    let finished=false,initialized=false
    const timer=setTimeout(()=>finish(null),15000)
    const finish=value=>{
      if(finished)return
      finished=true
      clearTimeout(timer)
      lines.close()
      p.stdin.end()
      if(p.exitCode===null){
        const stop=setTimeout(()=>p.kill(),1200)
        stop.unref()
        p.once('close',()=>clearTimeout(stop))
      }
      resolve(value)
    }
    const send=message=>p.stdin.write(JSON.stringify(message)+'\n')
    p.once('error',()=>finish(null))
    p.stdin.on('error',()=>finish(null))
    p.once('close',()=>finish(null))
    lines.on('line',line=>{
      let message
      try{message=JSON.parse(line)}catch{return}
      if(finished||message?.method)return
      if(message?.id===1&&!initialized){
        if(!message.result||message.error)return finish(null)
        initialized=true
        send({method:'initialized'})
        send({id:2,method:'hooks/list',params:{cwds:[cwd]}})
      }else if(initialized&&message?.id===2)finish(message.error?null:message.result)
    })
    send({id:1,method:'initialize',params:{clientInfo:{name:'sld_review',title:'SLD hook review',version:'1.0.0'},
      capabilities:{experimentalApi:true}}})
  })
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=reviewReport(await listHooks().catch(()=>null),process.argv.includes('--en')?'en':'zh-CN')
  console.log(process.argv.includes('--json')?JSON.stringify(report):report.text)
}
