import {formatVersion} from '../plugins/sld/skills/sld/scripts/releases.mjs'
import {setup,release} from '../tests/release-fixture.mjs'
import assert from 'node:assert/strict'
const clean=[]
const {live,u,cfg}=setup({after:fn=>clean.push(fn)})
const show=async (title,only=false)=>{
  const {view}=await u.check({manual:true,only})
  console.log('## '+title+'\n\n'+formatVersion(view).split('\n').map(x=>'> '+x).join('\n>\n')+'\n')
  return view.offer
}
try{
  console.log('# SLD · 更新流程演示\n\n版本、日期及发布记录均来自隔离测试。此演示不安装插件，不更改钩子信任。\n')
  const offer=await show('主动查询，尚未安装')
  live.idle=false
  assert.equal((await u.request('now',offer)).state,'queued')
  await show('选择现在更新，但仍在编辑')
  live.idle=true
  assert.equal((await u.apply()).state,'installed')
  live.loaded=live.installed.version
  assert.equal((await u.notify({delivered:true,saved:true})).state,'silent')
  console.log('## 普通修复\n\n确认新版本加载成功且无需重新授权，没有自动提醒。用户主动查询时仍能看到更新摘要。\n')
  cfg.latest=release(3,true)
  cfg.now+=3600000
  const next=await show('发现重要更新')
  assert.equal((await u.request('now',next)).state,'installed')
  live.hooks='approval-required';live.needsSession=true
  await show('新版本已安装，当前会话继续使用原版',true)
  const note=await u.notify({saved:true,delivered:true})
  console.log('## 工作已交付并保存，合并提示一次\n\n> '+note.text+'\n')
  live.hooks='trusted';live.needsSession=false
  cfg.now+=60000
  assert.equal((await u.request('rollback')).state,'rolled-back')
  await show('主动回退，暂停自动重装同一版本')
  cfg.offline=true
  await show('离线查询',true)
}finally{for(const fn of clean)fn()}
