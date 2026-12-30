// A deterministic illustration with synthetic records, printed to stdout only.
import {resourceCard} from '../plugins/sld/skills/sld/scripts/recommend.mjs'
import {sourceLink} from '../plugins/sld/skills/sld/scripts/resources.mjs'
import {example} from '../tests/resource-fixture.mjs'
const rows=['layout','wireframes','labels'].map(k=>sourceLink('https://github.com/demo/'+k))
const batch=resourceCard(rows,false,false,'zh-CN'),one=resourceCard(rows.slice(0,1),true,true,'zh-CN')
console.log(['# SLD 外部学习与资源推荐 · 交互样例',
  '**使用虚构来源，未访问链接，未实际投稿。**',
  '## 收藏并学习',
  '用户说「收录并学习这个，重点看列表行在窄屏上的表现」。',
  '已收录 · 部分阅读。已读布局规则，入口与依赖说明待补。当前结论只用于复核。',
  '| 候选 | 内容 |\n| --- | --- |\n'+[['材料观点',example.observation],['建议',example.rule],['适用场景',example.scenario],['执行',example.execution],
    ['验收',example.acceptance],['反例',example.exception],['状态','未实测，待作者复核']].map(r=>'| '+r.join(' | ')+' |').join('\n'),
  '## 交接完成后合并询问',
  '10:00、10:15 和 10:40 收到候选。10:50 交接完成后展示一次。11:00 归档不重复询问。',
  '**'+batch.title+'**',
  batch.description,
  batch.rows.map(r=>'□ '+r.number+'　'+r.name+'　'+r.link).join('  \n'),
  '**'+batch.submit+'**　　这次跳过',
  '若回复「1 设计、3 两者」，只发送第 1 和第 3 条的公开链接与分类。第 2 条不发送。新候选最早在 11:50 后的合适节点再提示。',
  '## 关闭长期反馈后，用户主动推荐一条',
  '**'+one.title+'**',
  one.rows[0].link,
  one.description,
  '**'+one.submit+'**',
  one.choices.map((v,i)=>'○ '+String.fromCharCode(65+i)+'　'+v).join('  \n'),
  '选择 D 或关闭面板不会投稿。即使选择发送，也不会重新开启长期反馈。'
].join('\n\n'))
