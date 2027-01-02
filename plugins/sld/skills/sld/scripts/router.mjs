// Keep only the decision in session state. Never send a prompt to Git or a classifier.
const command=/\[@sld(?:\s*·\s*SelfLearningDesign)?\]\(plugin:\/\/sld@selflearning-design\)|(?:^|[\s[(])(?:[/@$](?:sld:)?sld|selflearningdesign|sld)(?=$|[\s\]，。:：,.])|(?:使用|调用|用)\s*sld(?=$|[\s，。:：]|[\u4e00-\u9fff])|<skill_content\b[^>]*\bname=["']sld["']/im
function afterCommand(text,match){
  const tail=text.slice(match.index+match[0].length)
  return match[0].startsWith('[')?tail.replace(/^\s+@sld(?=\s|$)/i,''):tail
}
export function pluginCheck(prompt){
  // An exact command is independent of the active deliverable. Ignore Gemini's fixed wrapper.
  const text=prompt.trim().replace(/\r?\nActivate the sld skill and follow the selected workflow\.$/i,'')
  const match=command.exec(text)
  if(!match)return false
  return /^(?:use|请)?$/i.test(text.slice(0,match.index).trim())&&
    /^\s+upd(?:ate)?$/i.test(afterCommand(text,match))
}
// Accept only an explicit, leading SLD invocation. A normal request that
// mentions help or an example should continue through regular routing.
export function invocationTail(prompt){
  const text=prompt.trim().replace(/\r?\nActivate the sld skill and follow the selected workflow\.$/i,'')
  const match=command.exec(text)
  if(!match||match[0].startsWith('<')||!/^(?:use|请)?$/i.test(text.slice(0,match.index).trim()))return
  return afterCommand(text,match).trim().toLowerCase().replace(/\s+/g,' ')
}
export function reviewCommand(prompt){
  if(/^(?:我(?:想|要|想要)?(?:给|向)\s*SLD\s*反馈(?:一个)?(?:问题|建议)|给\s*SLD\s*提(?:一个)?建议|report (?:an? )?(?:issue|bug) to sld)(?:[。!！]|[：:].*)?$/i.test(prompt.trim()))return 'feedback'
  const tail=invocationTail(prompt)?.replace(/^rev(?=\s|$)/,'review').replace(/^fb(?=\s|[：:]|$)/,'feedback')
  if(!tail)return
  if(/^(?:list (?:archives?|arc)|查看(?:已归档项目|归档列表))$/.test(tail))return 'list archives'
  if(/^(?:archive|arc|归档(?:当前项目)?)$/.test(tail))return 'archive'
  if(/^(?:feedback|(?:我想|我要)?反馈(?:一个)?(?:问题|建议)?|report (?:an? )?(?:issue|bug))(?:[：:].*)?$/.test(tail))return 'feedback'
  if(/^learn(?:\s|$)/.test(tail))return 'learn'
  if(/^(?:review|feedback (?:status|on|off))$/.test(tail))return tail
  const number=/^review\s+#?(\d+)(?:\s*(?:怎么回事|怎么改的|还有点问题|还有问题))?[？?。!！]*$/.exec(tail)
  if(number)return 'review '+number[1]
}
const excluded=/(?:不用|不要|别|无需|不必)\s*(?:调用|启用|使用|走|用)?\s*[@/$]?sld\b|\b(?:without|do not use|don't use|skip)\s+[@/$]?sld\b/i
const explicitPrefix=/^\s*(?:@\[(?:plugin|skill):sld\]|\[@sld[^\]]*\]\([^)]+\)|[/@$](?:sld:)?sld)\b/i
const maintenance=/(?:安装|卸载|重装|克隆|打包|编译|调试|修复|修好).{0,18}(?:SelfLearningDesign|\bSLD\b(?:\s*插件)?|插件|钩子|\bHooks?\b)|(?:SelfLearningDesign|\bSLD\s*插件|\bSLD\b).{0,18}(?:安装|卸载|重装|不兼容|兼容性|适配|报错|\bbugs?\b)|\b(?:install|uninstall|reinstall|clone|debug|patch)\s+(?:SelfLearningDesign|the\s+SLD\s+plugin|SLD\s+plugin)\b/i
export function pluginMaintenance(prompt){
  if(pluginCheck(prompt)||reviewCommand(prompt)||explicitPrefix.test(prompt))return false
  return maintenance.test(content(prompt).trim())
}
export const selected=prompt=>!excluded.test(prompt)&&!pluginMaintenance(prompt)&&(command.test(prompt)||pluginCheck(prompt))
export const domain=s=>s.mode==='prd'?'prd':'design'

// Check that the prompt requests design work before choosing an output. URLs,
// examples and snippets are evidence, not instructions to edit an artifact.
const content=s=>s.replace(/\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]+\x60|https?:\/\/[^\s)），。；,;]+/gi,' ')
const product=/产品需求|需求(?:文档|说明|板|稿|分析|评审|原型|逻辑)|原型(?:图|稿|设计)?|线框|埋点|产品逻辑|业务逻辑|交互流程|用户流程|\b(?:prd|wireframes?|prototypes?|product requirements?)\b/i
const visual=/设计[稿图]|视觉稿|视觉设计|正式(?:界面|设计)|高保真|样稿|界面设计|设计延展|延展.{0,6}(?:页面|界面|屏)|海报|图标|(?:^|[^a-z])ui\b|\b(?:visual designs?|mockups?|screen designs?)\b/i
const screen=/首页|登录页|注册页|设置页|详情页|支付页|落地页|引导页|页面|界面|弹窗|弹层|按钮样式|(?:画|做|设计|改|优化).{0,8}(?<!每)页(?:$|[，。！？\s])|\b(?:screens?|landing page|login page|app page|dashboard|dialog|modal)\b/i
const zhRequest=/帮我|给我|我要|需要|想要|梳理|整理|写|补|提炼|分析|评审|检查|审查|看看|看下|看一下|审一下|核对|画|绘制|设计(?!稿|图|师)|生成|制作|做|出|改|更新|调整|优化|延展|完善|反推|回填|同步|转为|转成|变成|重排|重构|还原|替换|新增|加个|添加|删除|去掉|都要|有哪些问题|怎么样|→/
const enRequest=/\b(?:design|draft|write|draw|create|make|produce|generate|build|turn|convert|review|check|evaluate|audit|revise|edit|update|change|improve|redesign|extend|refine|rework|add|remove|redraw|prepare|critique)\b/i
const codeTask=/(?:写|改|修复|生成|实现|还原|开发|调试|输出|转成|转为|导出|检查|编写|补充|优化|修改).{0,14}(?:代码|脚本|程序|接口|数据库|前端|单元测试|测试用例|插件|命令|正则|React|Vue|Flutter|SwiftUI)|(?:用|基于)\s*(?:React|Vue|SwiftUI|Flutter|HTML|CSS|TypeScript|JavaScript)|(?:原型链|原型模式|转代码|开发实现|可运行(?:的)?(?:网页|程序|网站)|排查|打不开|修复.*bug)|\b(?:implement|debug|codebase|source code|write code|unit test|prototype chain|javascript prototype|pull request|react component|typescript|css|html)\b/i
const otherTask=/市场需求|需求预测|需求量|供需|翻译|翻成英文|翻成中文|润色邮件|\btranslate\b/i
const reported=/^(?:我|我们|刚才|今天|昨天).{0,15}(?:已经|刚刚|已|刚|昨天|今天)?.{0,5}(?:画|做|修改|更新|提交|完成)(?:完|好)?了[^，。！？!?]*[。！!]?$/i
const discussion=/^(?:(?:请|帮我|给我|能否|可以|想)?(?:问一下|问|解释|介绍|讲讲|科普|举例|说明一下|说说|了解)|什么是|如何|怎么(?:用|才能|学习)|what (?:is|are)|how (?:do|can|to)|explain\b)|为什么|是什么意思|有什么区别|区别是什么|怎么触发|指令.{0,6}(?:触发|识别)|是否能自动识别|(?:更新|做完|提交|修改|完成)(?:好|完)?了(?:吗|没)?[。？！?！\s]*$/i
export function outsideWorkflow(prompt){
  const text=content(prompt).trim()
  return excluded.test(text)||pluginMaintenance(prompt)||otherTask.test(text)||codeTask.test(text)||discussion.test(text)||reported.test(text)
}
export function naturalRequest(prompt){
  const text=content(prompt).trim()
  if(!text||outsideWorkflow(text)||!(zhRequest.test(text)||enRequest.test(text)))return false
  return product.test(text)||visual.test(text)||screen.test(text)||
    /(?:产品|整理|梳理|写|补全|细化|评审|反推|完善|修改|更新|补充|出一份|出个).{0,10}需求|需求.{0,8}(?:整理|梳理|反推|细化|补充|画出|完善|原型)|(?:修改|调整|优化).{0,10}(?:按钮|导航|控件).{0,4}(?:样式|排版|布局)|\b(?:write|review|draft|update) (?:the )?requirements\b/i.test(text)
}

// Called only while a clarification is outstanding in this session.
export function answerMode(prompt){
  const answer=prompt.trim().replace(/^(?:我选|选择|选项|选|要|先做|先出|就做|做|就要|我要|I choose)\s*/i,'').replace(/[吧。.!！\s]+$/,'')
  if(/^1[.、)）]\s*需求与原型$/i.test(answer))return 'prd'
  if(/^2[.、)）]\s*正式\s*UI\s*设计$/i.test(answer))return 'design'
  if(/^(?:都要|两个都要|两份都要|都做|both)$/i.test(answer))return 'both'
  if(/^(?:[1１一A]|第?[1一](?:个|种|项)|需求(?:与原型|原型|文档)?|原型[图稿]?|prd|prototype|wireframe|first)$/i.test(answer))return 'prd'
  if(/^(?:[2２二B]|第?[2二](?:个|种|项)|正式\s*(?:UI|界面|设计稿?|UI\s*设计)|视觉稿|设计[稿图]?|ui(?:\s*设计)?|design|second)$/i.test(answer))return 'design'
}

// Remove only named exemptions, leaving "do not edit" without an object intact.
const artifact=String.raw`(?:正式页|正式稿|历史稿|设计[图稿]|视觉稿|需求板|需求文档|需求稿|需求|原型[图稿]?|UI(?:\s*设计[稿图]?)?|prd|prototype|wireframe|mockup)`
const omit=new RegExp(String.raw`(?:先|暂时)?(?:不要|不用|无需|别再?|不必|不|do not|don't|without)\s*(?:再|重新)?(?:制作|整理|设计|修改|更新|更改|碰|画|做|生成|动|改|出|create|make|draw|write|edit|update|modify|modifying|editing)?\s*(?:一版|新的|the |a )?(?:正式|高保真)?\s*`+artifact+String.raw`(?:\s*(?:、|和|与|及|或)\s*`+artifact+')*','gi')
const unchanged=new RegExp(artifact+String.raw`\s*(?:别动|不动|不要改|保持不变|仅供参考)`,'gi')
const withoutExclusions=text=>text.replace(omit,'').replace(unchanged,'')

export function classify(prompt,previous){
  if(pluginCheck(prompt))return {action:'check-update'}
  const review=reviewCommand(prompt)
  if(review)return {action:review}
  const match=command.exec(prompt)
  const tail=match?afterCommand(prompt,match):prompt
  const forced=match&&/^\s+(prototype|prd|design|des)(?=\s|$|[，。:：,.])/i.exec(tail)
  if(forced){
    const route={mode:forced[1].toLowerCase().replace(/^prototype$/,'prd').replace(/^des$/,'design'),forced:true}
    if(/^\s+upd(?:ate)?(?=\s|$|[，。:：,.])/i.test(tail.slice(forced[0].length)))route.operation='update'
    return route
  }
  const area=match&&/^\s+(?:memory|handoff)(?:\s+(prd|design)\b)?(?=\s|$)/i.exec(tail)
  if(area)return {mode:area[1]?.toLowerCase()||(previous==='prd'?'prd':'design')}
  if(match&&/^\s+(?:grill[ -]?me|需求深度问询)(?:\s|$)/i.test(tail))return {mode:'prd'}
  const text=withoutExclusions(content(prompt))
  const isPRD=s=>product.test(s)||/需求|图文连线|requirements?\b/i.test(s)
  const isUI=s=>visual.test(s)||/产品视觉|定调|美感|界面美化|视觉优化|生图|素材|(?:做|出|转成)(?:一版)?设计(?:$|[，。！？\s])|image generation/i.test(s)
  function unique(s){
    const p=isPRD(s),d=isUI(s)
    if(p!==d)return p?'prd':'design'
  }
  function target(part){
    const one=unique(part)
    // Call out the intended output, not a format mentioned only as a reference.
    if(one&&screen.test(part)&&/(?:根据|按照|基于|参考|对照|从|based on|using|from)/i.test(part)&&
      /(?:画|做|生成|设计|draw |create |make ).{0,12}(?:首页|登录页|页面|界面|screen|page)\s*[。.!！]?$/i.test(part)&&
      !/(?:高保真|正式|原型图|设计稿|线框).{0,4}(?:页面|界面|screen)/i.test(part))return
    if(/(?:根据|按照?|基于|参考|从).*(?:原型|需求|PRD).*?(?:延展|出图|出设计|出稿)/i.test(part))return 'design'
    if(one)return one
    if(!isPRD(part))return
    const [lead,source]=part.split(/参考|根据|对照|按照?|基于|参照|\b(?:based on|using|from|according to|to match|against)\b/i)
    if(source!==undefined&&unique(lead))return unique(lead)
    if(/(?:原型|需求板|线框).{0,14}(?:图标|配色|排版|标注|连线)/.test(part)&&!/(?:设计[稿图]|正式\s*UI)/i.test(part))return 'prd'
    const objects=part.split(/反推|回填|反写|写|转成|转为|生成|输出|交付|制作|做成?|画成?|改成?|更新|修订|调整|同步到|整理成?|补全|补充|完善|出一版|直接出|给出|优化|评审|检查|→|\b(?:into|to|create|produce|generate|write|review|update|revise|edit|modify|redesign)\b/i)
    for(let i=objects.length-1;i>0;i--){
      const side=unique(objects[i])
      if(side)return side
      if(isPRD(objects[i])&&isUI(objects[i]))break
    }
    if(/(?:基于|根据|参考|按照?|从|把).*(?:原型|需求|PRD).*?(?:出|做|转成|绘制|设计).*?(?:UI|设计)/i.test(part))return 'design'
    if(/(?:需求板|原型图?|线框).{0,10}(?:配色|排版|标注|连线)/i.test(part))return 'prd'
  }
  const [first,...rest]=text.split(/(?:然后再?|随后|接着|之后再|再(?=给|帮|去|做|画|出|生成|改|按|更新|把|回填|反推|整理|补|设计|倒着)|and then|\bthen\b)/i)
  if(rest.length){
    const mode=target(first),next=target(rest.join(' '))
    if(mode&&next&&mode!==next)return {mode,next}
  }
  const mode=target(text)
  if(mode)return {mode}
  if(isPRD(text)&&isUI(text)){
    if(/都(?:要|做|改|更新|出)|同时(?:要|做|改|更新|出)|两份|两种|\bboth\b/i.test(text))return {mode:'ask',both:true}
    return {mode:'ask'}
  }
  if(/(?:继续|刚才|上面|上次|这[个版里]|再改|配色|排版|对齐|间距|continue|same|spacing|colou?rs?)/i.test(text)&&['prd','design'].includes(previous))
    return {mode:previous,inherited:true}
  if(/优化.*视觉|视觉效果|延续.*风格|连接检查|check the connection|review this screen/i.test(text))return {mode:'design'}
  return {mode:'ask'}
}

export function readOnlyIntent(text){
  const remaining=withoutExclusions(text)
  if(/改|做|画|生成|更新|出稿|出图|\b(?:edit|update|revise|create|draw)\b/i.test(remaining))text=remaining
  if(/评审|审查|看下|看看|看一下|有没有问题|有哪些问题|怎么样|评估|挑刺|\b(?:review|check|critique|evaluate|audit)\b/i.test(text)&&
    !/并改|并修|调整|修改|改好|改掉|改成|修复|重画|更新|制作|做一|\b(?:fix|edit|apply|update|revise|create)\b/i.test(text))return true
  text=text.replace(/(?:先|暂时)?(?:别|不要|不用|不必)(?:动|改|画|做|更新)(?:正式页|正式稿|正式UI|设计稿|设计图|需求稿|需求板|原型图?|PRD|历史稿)/gi,'')
  return /先(?:跟我|和我)(?:确认|核对)|盲评|blind[ -]?review|(?:只|仅)(?:做|需要|要|用)?(?:评审|讨论|分析|检查|看稿|提建议|给意见)|(?:先|暂时)(?:不要|别|不)(?:改|动|做|画|写|执行|更新)|(?:不要|别)(?:改稿|动稿|动实物|写入)|\b(?:review only|read[ -]?only|do not edit|don't edit)\b/i.test(text)
}
export function followRoute(old,choice,active,fresh=false){
  // Preserve prior work while the user chooses. Store neither the prompt nor a transcript.
  if(choice.mode==='ask'&&fresh){
    if(active&&old&&old.mode!=='ask')return {...choice,prior:old}
    return old?.mode==='ask'?{...old,...choice}:choice
  }
  if(old?.mode==='ask'&&choice.mode!=='ask'){
    if(old.prior?.mode===choice.mode)return {...old.prior,...choice}
    return choice
  }
  if(!old||choice.forced)return choice
  if(active&&old.forced&&choice.mode!==old.mode&&!fresh)return old
  if(choice.inherited&&old.mode===choice.mode)return {...old,inherited:true}
  if(active&&old.mode===choice.mode)return {...old,...choice}
  return choice.mode==='ask'&&active?old:choice
}
export function hint(route){
  if(/^review \d+$/.test(route?.action||''))return '运行 scripts/sld.mjs '+route.action+'，按问题编号只读核对原卡及历史。多张卡先确认需求。稿件号单独识别，询问和反馈不自动改稿或改状态。'
  if(route?.action==='list archives')return '只读执行 scripts/sld.mjs list archives。按 runtime.md 展示列表和选择项，浏览不归档、不恢复、不清理。'
  if(route?.action==='archive')return '按 runtime.md 先预览 archive，核对最终版本和覆盖范围。先交付个人总复盘，清理与反馈分开，禁止擅自删除。'
  if(route?.action==='learn')return '按 learn.md 提炼指定经验。先用 scripts/sld.mjs learn 加实际问题号查当前任务，正文只作经验线索。先保存用户自用副本，Figma 原位更新，缺平台先写 Markdown 再询问目录。分享与 review 共用一次选择，只有明确同意才可提交脱敏副本。只读查询不写入。'
  if(route?.action==='review')return '运行 scripts/sld.mjs review，按 memory.md 在同一需求的原卡增量复盘。保留历史、失效项与编号。只读请求不写入，不切换任务、不改设计。先保存用户自用副本，缺平台时先导出 Markdown。按 memory.md 核对宿主和接收状态，未核实时不提示分享，不投稿。'
  if(route?.action==='feedback')return '单次问题反馈。按 memory.md 先整理脱敏草稿并预览，可修改或取消。禁止从原文推断发送授权，不开启长期分享。'
  if(route?.action?.startsWith('feedback '))return '运行 scripts/sld.mjs '+route.action+'，按 memory.md 核对复盘、经验、归档和验收的共用偏好，接收不可用时只保留本机结果，不改稿或上传。'
  if(route?.action==='check-update')return '先运行 SLD 的 scripts/sld.mjs upd 检查插件版本。只展示当前版本、本机更新时间和更新摘要。仅查询时附加 --only。明确更新时由可信宿主检查并安全更新，核验 Hooks，只报告结果。仅查询不安装。不切换任务、不读知识库、不改稿。'
  if(!route||route.mode==='ask'){
    const question=route?.both?'两份都要，先做哪一份？':'这次要交付哪一种？'
    return '结合本轮目标与上文核对，仍不确定时用选择题问用户「'+question+'」选项「1. 需求与原型」「2. 正式 UI 设计」。支持直接回复编号或名称。等用户选定再执行，不预选流程，不连接资料库，不改稿。同轮选择题工具取得回答后，先运行 route prd 或 route design 登记模式，再执行 source。'
  }
  const prd=route.mode==='prd'
  return (route.forced?'指定':route.inherited?'沿用':'建议')+' '+route.mode+' 模式。'+
    updateHint(route)+
    (route.next?'后续阶段 '+route.next+'，先核实前置结果'+(route.predecessor?'（'+route.predecessor+'）':'')+'。':'')+
    '仅执行 source '+route.mode+' 并读取该库 '+(prd?'SKILL.md':'AGENTS.md')+'。制作前按 '+(prd?'prd.md':'workflow.md')+' 用完整 --pin 启动。'
}
export function updateHint(route){
  if(route?.operation!=='update')return ''
  return '先定位现有'+(route.mode==='prd'?'原型或需求':'设计稿')+'，依据正文核对参考稿与目标，仅改指定范围，保留原对象。只读要求优先。'
}

// Shortcuts belong to one host session. A native mention is never a shortcut.
export function sessionCommand(text,state={},native=false,now=Date.now()){
  if(native||typeof text!=='string')return {}
  const raw=text.trim()
  if(/^(@SLD\s+off|(?:请)?(?:关闭|停用|暂停)\s*SLD|(?:turn off|disable|pause) SLD)[。！!]?$/i.test(raw)||
    state.on&&/^@off$/i.test(raw))return {off:true}
  const full=/^@SLD(?=\s|$)/i.test(raw)||/^\[@sld[^\]]*\]\(plugin:\/\/sld@selflearning-design\)/i.test(raw)
  const open=/^(?:开启|启动|启用)\s*SLD$|^(?:enable|start) SLD$/i.test(raw)
  let prompt=open?'@SLD':raw
  if(!full&&!open){
    if(!state.on&&!state.menu)return {}
    if(state.on&&/^@(?:help|update|upd|design|des|prd|prototype|handoff|hf|resume|res|memory|mem|archive|arc|review|rev|learn|storage|sto|feedback|fb|list\s+(?:arc|archive|res|resume))(?=\s|$)/i.test(raw))
      prompt='@SLD '+raw.slice(1)
    else if(now>=state.at&&now-state.at<300000&&
      (state.menu==='fb'&&/^(on|off)$/i.test(raw)||state.menu==='sto'&&/^(check|setup|set\s+\d+\s*[,，]\s*\d+)$/i.test(raw)))
      prompt='@SLD '+state.menu+' '+raw
    else{
      if(!state.on)return {}
      const actions=[
        [/^(列出断点|查看断点列表|list checkpoints)$/i,'list resume'],
        [/^(继续上次工作|接续最新断点|恢复最新断点|resume last (task|checkpoint))$/i,'resume'],
        [/^(保存断点|打断点|save (a )?checkpoint)$/i,'handoff'],
        [/^(查看项目记忆|查看当前项目|show project memory)$/i,'memory'],
        [/^(列出归档|list archives)$/i,'list archive'],
        [/^(归档当前项目|archive this project)$/i,'archive'],
        [/^(复盘当前项目|review this project)$/i,'review'],
        [/^(提炼经验|learn from this project)$/i,'learn'],
        [/^(配置同步|configure sync)$/i,'storage setup'],
        [/^(反馈设置|feedback settings)$/i,'feedback']]
      const action=actions.find(([pattern])=>pattern.test(raw))
      if(action)prompt='@SLD '+action[1]
      else if(naturalRequest(raw)&&!raw.startsWith('@'))prompt='@SLD '+raw
      else return {}
    }
  }
  prompt=prompt.replace(/^@sld\s+prototype\b/i,'@SLD prd')
  const tail=invocationTail(prompt)
  const menu=/^(?:fb|feedback)$/.test(tail)?'fb':/^(?:storage|sto)$/.test(tail)?'sto':null
  return {prompt,on:open||full&&tail==='',menu}
}
