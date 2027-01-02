import {chooseLocal} from './storage-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {hook,languagePreview} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {promptPanel,choosePanel,guide} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {feedbackQuestion} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {resourceCard} from '../plugins/sld/skills/sld/scripts/recommend.mjs'
import {commandTable} from '../plugins/sld/skills/sld/scripts/commands.mjs'
import {localeOf,message,translateCopy} from '../plugins/sld/skills/sld/scripts/locale.mjs'
import {naturalRequest} from '../plugins/sld/skills/sld/scripts/router.mjs'
const fake=({strings})=>Object.fromEntries(Object.entries(strings).reverse().map(([k,v])=>[k,'訳 '+v]))
function fixture(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'sld-locale-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  return {HOME:base,USERPROFILE:base,SLD_HOME:path.join(base,'state')}
}
test('precedence, region tags, empty and invalid language',()=>{
  assert.equal(localeOf({explicit:'en_GB',ui:'zh-TW',chat:'ja'}),'en')
  assert.equal(localeOf({explicit:'invalid\nlang',ui:'zh_Hant_HK',chat:'en'}),'zh-CN')
  assert.equal(localeOf({ui:'ko-KR',chat:'zh'}),'ko-KR')
  assert.equal(localeOf({ui:'und',chat:'ja_jp'}),'ja-JP')
  assert.equal(localeOf({locale:45,chat:'fr-CA'}),'fr-CA')
  assert.equal(localeOf({}),'en')
})
test('no translator for all built-in regions and cards',t=>{
  const env=fixture(t)
  let called=0
  const translate=()=>called++
  for(const locale of ['zh-Hans','zh-TW','en','en-GB',undefined]){
    for(const name of ['start','design','prd','storage'])promptPanel(env,'A',name,{locale,translate})
    commandTable('',locale,translate)
    feedbackQuestion(locale,translate)
    resourceCard([{}],true,true,locale,translate)
    message('queued',locale,translate)
  }
  assert.equal(called,0)
})
test('location names remain local across nested translations',t=>{
  const env=fixture(t),packets=[]
  for(const name of ['OneDrive - SensitiveCo','OneDrive - Personal'])fs.mkdirSync(path.join(env.HOME,name))
  const opt={locale:'ja',translate:packet=>{packets.push(packet);return fake(packet)}}
  const storage=promptPanel(env,'one','storage',opt)
  const select=choosePanel(env,'one',{id:storage.id,answer:'A'},opt)
  assert.equal(select.card.kind,'account')
  assert.match(select.card.title,/訳/)
  assert.equal(packets.length,2)
  assert(!JSON.stringify(packets).includes(env.HOME))
  assert.doesNotMatch(JSON.stringify(packets),/SensitiveCo|Personal|onedrive|OneDrive|folderId/)
  assert(select.card.options[0].text.endsWith('Personal'))
  assert.equal(choosePanel(env,'one',{id:select.card.id,answer:'A'},opt).action,'configured')
})
test('help translation has no issue number and cannot change aliases or Markdown syntax',()=>{
  let request
  const t=commandTable('rev 819037','it',p=>{request=p;return fake(p)})
  assert(!JSON.stringify(request).includes('819037'))
  assert.doesNotMatch(t,/819037/)
  assert.match(t,/@SLD review.*@rev/)
  assert.match(t,/訳 Review the current project/)
  const help=commandTable('','de',fake)
  assert.match(help,/### 訳/)
  assert.deepEqual(help.match(/@SLD [^\x60]+/g),commandTable().match(/@SLD [^\x60]+/g))
  assert.equal(commandTable('','fr',p=>({...fake(p),t0:'injected | action'})),commandTable())
})
test('resource adapter sees neither project links, labels nor the actual batch count',()=>{
  const rows=Array.from({length:37},(_,i)=>({name:'secret '+i,link:'https://example.org/project/'+i}))
  let packet
  const card=resourceCard(rows,true,true,'ja',p=>{packet=p;return fake(p)})
  assert.match(card.title,/訳 .*37/)
  assert.doesNotMatch(JSON.stringify(packet),/secret|https|project|:37\b| 37 /)
  assert.equal(card.rows.length,37)
  assert(card.rows.every(r=>!r.selected))
  assert.equal(card.rows[0].link,rows[0].link)
  assert.equal(card.englishOriginal.submit,'Feedback is off. Send once')
})
test('translated consent includes the English original and preserves decline as the default',()=>{
  const c=feedbackQuestion('ko',fake)
  assert.equal(c.defaultIndex,0)
  assert.equal(c.options[0],'訳 Not now')
  assert.deepEqual(c.englishOriginal,feedbackQuestion('en'))
  assert.match(c.title,/GitHub/)
  assert.equal(c.title.split('\n').length,c.englishOriginal.title.split('\n').length)
})
test('all or nothing for missing, extra, inherited, unsafe or invalid strings',()=>{
  for(const error of [undefined,null,[],{},Object.create({t0:'bad'}),{t0:'bad',t1:'extra'},
    {t0:1},{t0:' '},{t0:'a\nb'},{t0:'<tag>'},{t0:'@sld update'},{t0:'https://a.b'},{t0:'\u202eabc'}]){
    assert.equal(message('saved','es',()=>error),message('saved','en'))
  }
  for(const translate of [()=>{throw Error()},async()=>{throw Error()},p=>({...fake(p),t1:'{k0_1}'})]){
    assert.deepEqual(feedbackQuestion('it',translate),feedbackQuestion('en'))
  }
})
test('changing, omitting, duplicating and reordering immutable tokens fails closed',()=>{
  const parts=['Save to SLD and GitHub']
  for(const t0 of ['保存','{k0_1}','{k0_2} {k0_1}','{k0_1} {k0_2} {k0_2}','{k0_1} {k0_2} review','{k1_1} {k0_2}']){
    assert.deepEqual(translateCopy('fr',parts,()=>({t0})),{translated:false,values:parts})
  }
})
test('Japanese consent and storage copy can translate verbs without changing commands, meaning or choices',t=>{
  const env=fixture(t)
  const english=feedbackQuestion('en')
  const consent=feedbackQuestion('ja',({strings})=>{
    assert.equal(strings.t8,'I agree to help improve {k8_1}')
    return {t0:'{k0_1} をより使いやすくするために',t1:'問題の発見や待ち時間、手戻りの削減にご協力ください。',
      t2:'個人を特定できない形で共有する情報',t3:'クライアント、AI モデル、実行設定、所要時間、トークン使用量、確認結果、修正内容と学習の要約。',
      t4:'収集も利用もしない個人情報',t5:'設計、要件、プロジェクト情報、ソースコード、非公開リンク、会話など。',
      t6:'{k6_1} はフィードバックの収集のために個人資料を読みません。同意した場合のみ Cloudflare に一時保存し、{k6_2} の非公開リポジトリに保管します。一般には公開されず、作者のみが {k6_3} の改善のために閲覧します。作者が手動で削除するまで無期限に保管します。共有を停止すると今後の送信が止まります。',
      t7:'今は共有しない',t8:'{k8_1} の改善のための共有に同意する',
      t9:'今回と今後の振り返り、学習、アーカイブ、自動検証に適用されます。送信内容のプレビューや今後の共有停止は設定から行えます。'}
  })
  assert.deepEqual(consent.options,['今は共有しない','SLD の改善のための共有に同意する'])
  assert.equal(consent.defaultIndex,0)
  assert.deepEqual(consent.englishOriginal,english)
  assert.match(consent.title,/読みません。.*同意した場合のみ.*非公開.*無期限.*今後の送信/)
  const card=promptPanel(env,'jp','storage',{locale:'ja',translate:({strings})=>{
    assert.match(strings.t1,/can resume on another device/)
    return {t0:'{k0_1} の保存先を選択',t1:'同期後は別の端末から再開できます。クラウドでは平文で保存されます。保存先は今後の設計、要件、一般の引き継ぎに使います。プロジェクトファイルは別の保存先も選べます。',
      t2:'ほかのクラウドまたはフォルダ',t3:'この端末に保存',t4:'キャンセル'}
  }})
  assert.equal(card.defaultChoice,null)
  assert.deepEqual(card.options.map(x=>x.key),['other','local','skip'])
  assert.equal(card.options[2].text,'キャンセル')
  assert.equal(choosePanel(env,'jp',{id:card.id,answer:'キャンセル'}).action,'deferred')
  assert.equal(translateCopy('ja',['help · Explore all features'],()=>({t0:'すべての機能'})).translated,false)
})
test('native entry and choice resolve the original IDs after reordered replies',t=>{
  const env=fixture(t),cards=[]
  chooseLocal(env)
  const ask=prompt=>hook({hook_event_name:'UserPromptSubmit',cwd:env.HOME,session_id:'S',prompt,ui_locale:'ja-JP'},
    env,{translate:fake,presentGuide:p=>{cards.push(p);return true}})
  ask('@sld')
  assert.equal(cards[0].options[0].key,'design')
  assert.match(cards[0].options[0].text,/訳/)
  ask('A')
  assert.equal(cards[1].kind,'design')
  assert.equal(cards[1].defaultChoice,null)
  assert.match(ask('B').hookSpecificOutput.additionalContext,/source design/)
})
test('two-phase CLI only translates code-owned strings and binds replies to original language and screen',t=>{
  const env=fixture(t)
  const exe=fileURLToPath(new URL('../plugins/sld/skills/sld/scripts/sld.mjs',import.meta.url))
  const run=(op,x)=>JSON.parse(execFileSync(process.execPath,[exe,'language',op,'-'],{cwd:env.HOME,env,input:JSON.stringify(x)}))
  const input={kind:'start',ui:'ja',project:'secret',text:'secret'}
  const {request}=run('prepare',input)
  assert.doesNotMatch(JSON.stringify(request),/secret|project/)
  const reply={...input,id:request.id,strings:fake(request)}
  assert.equal(run('render',reply).source,'agent')
  assert.equal(run('render',{...reply,ui:'de'}).source,'fallback')
  assert.equal(run('render',{...reply,kind:'prd'}).source,'fallback')
  assert.equal(run('prepare',{kind:'feedback',ui:'zh'}).source,'builtin')
  assert(!fs.existsSync(env.SLD_HOME))
})
test('translation does not change status semantics, drive order or the hint mechanism',t=>{
  const env=fixture(t)
  for(const key of ['saved','pending','offline','unverified','queued','sent','stale','failed','configured','local']){
    assert.match(message(key,'fr',fake),/^訳/)
    assert.notEqual(message(key,'zh'),message(key,'en'))
  }
  for(const kind of ['storage','scope','reminder','design','prd','hint','recommend','status']){
    const input={kind,ui:'es',drives:['onedrive'],key:kind==='hint'?'review':'pending'}
    const {request}=languagePreview('prepare',input)
    const res=languagePreview('render',{...input,id:request.id,strings:fake(request)})
    assert.equal(res.source,'agent',kind)
    if(kind==='storage')assert.deepEqual(res.view.options.map(o=>o.key),['onedrive','other','local','skip'])
  }
  const event={work:true,delivered:true,point:'pause',project:'private',locale:'es',translate:fake}
  guide(env,'s',{...event,resultId:'1'})
  assert.match(guide(env,'s',{...event,resultId:'2',stage:true}).text,/^訳/)
})
test('Chinese and English intent recognition remains separate from UI language',()=>{
  for(const prompt of ['请帮我写一份需求文档','Write a PRD for a shopping app','请帮我绘制一个手机设置页的 UI 设计稿','Design a new settings screen']){
    assert(naturalRequest(prompt),prompt)
  }
})
