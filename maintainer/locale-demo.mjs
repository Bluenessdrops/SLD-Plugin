import {languagePreview} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {asText} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {message} from '../plugins/sld/skills/sld/scripts/locale.mjs'
const render=(kind,ui)=>languagePreview('prepare',{kind,ui}).view
const block=p=>asText(p).split('\n').map(line=>'> '+line).join('\n>\n')
const input={ui:'ja-JP',kind:'start'}
const {request}=languagePreview('prepare',input)
const strings={t0:'何をしますか？',t1:'やりたいことを直接入力することもできます。',t2:'UI をデザインする',t3:'要件を整理する',t4:'{k4_1} · すべての機能を見る'}
const ja=languagePreview('render',{...input,id:request.id,strings})
const missing=languagePreview('render',{...input,id:request.id,strings:{...strings,t4:'すべての機能を見る'}})
if(ja.source!=='agent'||missing.source!=='fallback')throw Error('Language preview failed')
console.log(['# SLD · 多语言交互样例','以下文字由本地开发版输出。日文使用预写的测试译文，没有调用线上翻译服务。',
  '## 首次打开','### 中文界面',block(render('start','zh-TW')),'### English',block(render('start','en-GB')),
  '### 日文界面示例',block(ja.view),'### 如果译文漏掉 help 指令','整张面板回退至英文，字母、用户选择和操作保持不变。',block(missing.view),
  '## 授权文案','以下仅为预览，没有请求授权。两个版本都默认选中第一项。',
  ...['zh','en'].flatMap(locale=>{const q=render('feedback',locale);return [q.title,q.options.map((o,i)=>(i?'○ ':'◉ ')+o).join('  \n')]}),
  '## 状态说明',['| 中文 | English |','| --- | --- |',...['saved','pending','offline','queued','sent','local'].map(key=>
    '| '+message(key,'zh')+' | '+message(key,'en')+' |')].join('\n')].join('\n\n'))
