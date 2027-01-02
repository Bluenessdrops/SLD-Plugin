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

// JXA may expose both NSInteger values as strings. Only the second button,
// a checked box and an unchanged view describe an affirmative choice.
export function macChoice(button,state,intact){
  if(String(button)==='1000')return 'cancel'
  if(String(button)!=='1001')return 'unknown'
  if(String(state)!=='1')return 'unchecked'
  return intact===true?'confirmed':'changed'
}

const mac=macChoice.toString()+'\n'+String.raw`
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
  var check=alert.suppressionButton
  check.title=packet.verify
  check.state=0
  alert.addButtonWithTitle('取消')
  var submit=alert.addButtonWithTitle(packet.submit||'确认追加')
  submit.enabled=false
  ObjC.registerSubclass({
    name:'SLDReviewToggle',
    methods:{'toggle:':{types:['void',['id']],implementation:function(sender){
      submit.enabled=String(sender.state)==='1'
    }}}
  })
  var controller=$.SLDReviewToggle.alloc.init
  check.target=controller
  check.action='toggle:'
  app.activateIgnoringOtherApps(true)
  var result=alert.runModal
  var decision=macChoice(result,check.state,ObjC.unwrap(view.string)===packet.text)
  return decision==='confirmed'?packet.challenge:decision
}`

const windows=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
function Write-ReviewStage([string]$stage) {
 [Console]::Error.WriteLine('SLD '+$stage)
}
Write-ReviewStage '1/4 PowerShell'
$line=[Console]::In.ReadLine()
if([string]::IsNullOrWhiteSpace($line)){throw 'missing input'}
$packet=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
Write-ReviewStage '2/4 Input'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if(-not [System.Windows.Forms.SystemInformation]::UserInteractive){
 [Console]::WriteLine('no-desktop')
 exit 0
}
[System.Windows.Forms.Application]::EnableVisualStyles()
$form=New-Object Windows.Forms.Form
try {
 $form.Text=$packet.title
 $form.StartPosition='Manual'
 $form.ShowInTaskbar=$true
 $form.WindowState='Normal'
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
 $ok.Text=if($packet.submit){$packet.submit}else{'确认追加'}
 $ok.SetBounds(560,470,104,34)
 $ok.Anchor='Bottom,Right'
 $ok.DialogResult='OK'
 $ok.Enabled=$false
 $check.Add_CheckedChanged({$ok.Enabled=$check.Checked})
 $form.Controls.AddRange(@($hint,$box,$check,$cancel,$ok))
 $form.CancelButton=$cancel
 $form.AcceptButton=$cancel
 $form.Add_Load({
   $screen=[System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position).WorkingArea
   $form.Left=$screen.Left+[Math]::Max(0,[int](($screen.Width-$form.Width)/2))
   $form.Top=$screen.Top+[Math]::Max(0,[int](($screen.Height-$form.Height)/2))
 })
 $form.Add_Shown({
   $form.BringToFront()
   [void]$form.Activate()
   Write-ReviewStage '4/4 Shown'
 })
 Write-ReviewStage '3/4 ShowDialog'
 $result=$form.ShowDialog()
 if($result -eq 'Cancel'){ [Console]::WriteLine('cancel') }
 elseif($result -ne 'OK'){ [Console]::WriteLine('unknown') }
 elseif(-not $check.Checked){ [Console]::WriteLine('unchecked') }
 elseif([string]::Equals($box.Text.Replace([Environment]::NewLine,[string][char]10),$packet.text,[StringComparison]::Ordinal)){
   [Console]::WriteLine($packet.challenge)
 } else { [Console]::WriteLine('changed') }
} finally { $form.Dispose() }`

// One line terminates the input even when the parent keeps its pipe open.
// Keep the first WinForms window visible. Do not pass SW_HIDE to the launcher.
export function windowsLaunch(system,packet){
 if(!system||!path.win32.isAbsolute(system))unavailable()
 const exe=path.win32.join(system,'System32','WindowsPowerShell','v1.0','powershell.exe')
 const args=['-NoLogo','-NoProfile','-NonInteractive','-STA','-WindowStyle','Normal','-EncodedCommand',Buffer.from(windows,'utf16le').toString('base64')]
 return {exe,args,windowsHide:false,input:Buffer.from(packet).toString('base64')+'\n'}
}

export function confirmAppend(request){
 const packet=JSON.stringify({title:'SLD · 仅追加 '+request.additions.length+' 项待办',
   hint:'请核对项目、原文、约束、全部引用和新增事项。若遗漏必读材料，请取消。原正文和旧待办会保留。此操作不会授权修改工程文件。',
   verify:'我已核对材料和范围，仅同意本次追加',text:reviewText(request),challenge:request.challenge})
 return showReview(packet,request)
}

export function confirmProduction(request){
 const {challenge,action,...details}=request
 const text=JSON.stringify(details,null,2)
 if(text.length>250000||/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))unavailable()
 const packet=JSON.stringify({title:'SLD · '+action,submit:'确认本次范围',
   hint:'只确认下面的产品、版本及提案。请对照原始要求逐项核实。此操作不能签发验收通过。',
   verify:'我已核对提案，同意本次变更',text,challenge})
 return showReview(packet,request)
}

export function confirmProject(request){
 const {challenge,digest,...details}=request
 const text=JSON.stringify(details,null,2)
 if(text.length>250000||/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))unavailable()
 const packet=JSON.stringify({title:'SLD · 确认项目归属变更',submit:'确认本次变更',
   hint:'请核对主存储、项目名称、任务、分支和变更前后内容。共享目录的其他设备会看到本次变更。原断点文件保留。',
   verify:'我已核对受影响的项目和版本，同意修改这份索引',text,challenge})
 return showReview(packet,{challenge,digest})
}

function showReview(packet,request){
 const settings={encoding:'utf8',timeout:175000,maxBuffer:8192}
 let result
 if(process.platform==='darwin'){
   result=spawnSync('/usr/bin/osascript',['-l','JavaScript','-e',mac],{...settings,input:packet})
 }else if(process.platform==='win32'){
   const {exe,args,...options}=windowsLaunch(process.env.SystemRoot,packet)
   const stdio=['pipe','pipe',process.stderr.isTTY?'inherit':'pipe']
   result=spawnSync(exe,args,{...settings,...options,stdio})
 }else unavailable()
 if(result.error?.code==='ETIMEDOUT')throw Error('系统确认窗口超时，原断点不变。')
 if(result.error||result.status!==0)unavailable()
 const reply=result.stdout.trim()
 if(reply==='no-desktop')throw Error('当前 Windows 会话没有可用的交互桌面，未追加。')
 if(reply==='cancel')return null
 if(reply==='unchecked')throw Error('未勾选核对框，未追加。')
 if(reply==='changed')throw Error('窗口中的材料显示不完整或已变化，未追加。')
 if(!reply||reply!==request.challenge)throw Error('未识别系统窗口的确认结果，未追加。')
 return {challenge:request.challenge,digest:request.digest}
}
