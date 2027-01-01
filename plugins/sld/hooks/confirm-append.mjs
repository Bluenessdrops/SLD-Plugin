// User-owned review. Only a fixed native program receives the proposal, as
// data on stdin. No daemons, environment grants, shell interpolation or files.
import {spawnSync} from 'node:child_process'
import path from 'node:path'

const unavailable=()=>{throw Error('系统确认窗口不可用，请保留独立补充稿。')}

export function reviewText({scope,additions}){
 const {root,session,version,task,project,files,destination,main,materials}=scope
 const target=destination.type==='local'?'本机 '+destination.path:
   destination.type+' · '+destination.path+'（明文同步）'
 const text=[
   '新增待办（置于原列表之前）',...additions,'',
   '工作目录　'+root,'会话　'+session,'项目　'+(project||'未编组，按任务号核对'),
   '任务　'+task,'父版本　'+version,'保存到　'+target,
   ...(main?['主文版本　'+main]:[]),'',
   '引用清单 · '+files.length+' 项',...files.map(f=>f.path+' → '+f.local+' · '+f.role+' · '+f.sha256),
   '',...materials.map((m,i)=>'── 核对资料 '+(i+1)+' / '+materials.length+' ──\n'+m)
 ].join('\n').replaceAll('\r\n','\n')
 // Never truncate the approval surface or let controls conceal the change.
 if(text.length>250000||/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))
   throw Error('材料过长或含不可显示的控制字符，无法完整核对。')
 return text
}

const mac=String.raw`
ObjC.import('Cocoa')
function run(){
  var data=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  var packet=JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,$.NSUTF8StringEncoding)))
  var app=$.NSApplication.sharedApplication
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory)
  var alert=$.NSAlert.alloc.init
  alert.messageText=packet.title
  alert.informativeText=packet.hint
  var area=$.NSScrollView.alloc.initWithFrame($.NSMakeRect(0,0,590,310))
  area.hasVerticalScroller=true
  area.borderType=$.NSBezelBorder
  var view=$.NSTextView.alloc.initWithFrame($.NSMakeRect(0,0,area.contentSize.width,310))
  view.editable=false
  view.verticallyResizable=true
  view.textContainer.widthTracksTextView=true
  view.font=$.NSFont.systemFontOfSize(14)
  view.string=packet.text
  if(ObjC.unwrap(view.string)!==packet.text)throw Error('incomplete')
  area.documentView=view
  alert.accessoryView=area
  alert.showsSuppressionButton=true
  alert.suppressionButton.title=packet.verify
  alert.suppressionButton.state=0
  alert.addButtonWithTitle('取消')
  alert.addButtonWithTitle('确认追加')
  app.activateIgnoringOtherApps(true)
  var result=alert.runModal
  if(result===1001 && alert.suppressionButton.state===1 && ObjC.unwrap(view.string)===packet.text)
    return packet.challenge
  return 'cancel'
}`

const windows=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$packet=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
$form=New-Object Windows.Forms.Form
try {
 $form.Text=$packet.title
 $form.StartPosition='CenterScreen'
 $form.ClientSize=New-Object Drawing.Size(680,520)
 $form.MinimumSize=$form.Size
 $form.AutoScaleMode='Dpi'
 $form.TopMost=$true
 $hint=New-Object Windows.Forms.Label
 $hint.SetBounds(16,12,648,40)
 $hint.Text=$packet.hint
 $box=New-Object Windows.Forms.TextBox
 $box.SetBounds(16,52,648,366)
 $box.Anchor='Top,Bottom,Left,Right'
 $box.Multiline=$true
 $box.ReadOnly=$true
 $box.ScrollBars='Vertical'
 $box.MaxLength=500000
 $box.Text=$packet.text.Replace([string][char]10,[Environment]::NewLine)
 $box.Select(0,0)
 $check=New-Object Windows.Forms.CheckBox
 $check.SetBounds(16,428,648,32)
 $check.Anchor='Bottom,Left,Right'
 $check.Text=$packet.verify
 $cancel=New-Object Windows.Forms.Button
 $cancel.Text='取消'
 $cancel.SetBounds(440,470,104,34)
 $cancel.Anchor='Bottom,Right'
 $cancel.DialogResult='Cancel'
 $ok=New-Object Windows.Forms.Button
 $ok.Text='确认追加'
 $ok.SetBounds(560,470,104,34)
 $ok.Anchor='Bottom,Right'
 $ok.DialogResult='OK'
 $ok.Enabled=$false
 $check.Add_CheckedChanged({$ok.Enabled=$check.Checked})
 $form.Controls.AddRange(@($hint,$box,$check,$cancel,$ok))
 $form.CancelButton=$cancel
 $form.AcceptButton=$cancel
 if($form.ShowDialog() -eq 'OK' -and $check.Checked -and
    [string]::Equals($box.Text.Replace([Environment]::NewLine,[string][char]10),$packet.text,[StringComparison]::Ordinal)){
    [Console]::WriteLine($packet.challenge)
 } else { [Console]::WriteLine('cancel') }
} finally { $form.Dispose() }`

export function confirmAppend(request){
 const packet=JSON.stringify({title:'SLD · 仅追加 '+request.additions.length+' 项待办',
   hint:'请核对项目、原文、约束、全部引用和新增事项。若遗漏必读材料，请取消。原正文和旧待办会保留。此操作不会授权修改工程文件。',
   verify:'我已核对材料和范围，仅同意本次追加',text:reviewText(request),challenge:request.challenge})
 const settings={encoding:'utf8',timeout:175000,windowsHide:true,maxBuffer:8192}
 let result
 if(process.platform==='darwin'){
   result=spawnSync('/usr/bin/osascript',['-l','JavaScript','-e',mac],{...settings,input:packet})
 }else if(process.platform==='win32'){
   const system=process.env.SystemRoot
   if(!system||!path.isAbsolute(system))unavailable()
   const exe=path.join(system,'System32','WindowsPowerShell','v1.0','powershell.exe')
   result=spawnSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(windows,'utf16le').toString('base64')],
     {...settings,input:Buffer.from(packet).toString('base64')})
 }else unavailable()
 if(result.error?.code==='ETIMEDOUT')throw Error('系统确认窗口超时，原断点不变。')
 if(result.error||result.status!==0)unavailable()
 if(result.stdout.trim()!==request.challenge)return null
 return {challenge:request.challenge,digest:request.digest}
}
