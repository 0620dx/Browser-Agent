$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$roots = @(
  "$env:ProgramFiles\Microsoft Office\root\Office16\ADDINS\Microsoft Power Query for Excel Integrated\bin"
)
$roots += @(Get-ChildItem -Path "$env:ProgramFiles\Microsoft OfficePLUS\*\addin" -Directory -ErrorAction SilentlyContinue | ForEach-Object FullName)
foreach ($root in $roots) {
  $core = Join-Path $root 'Microsoft.Web.WebView2.Core.dll'
  $forms = Join-Path $root 'Microsoft.Web.WebView2.WinForms.dll'
  if (!(Test-Path $core) -or !(Test-Path $forms)) {continue}
  $loader = $root
  if (!(Test-Path "$loader\WebView2Loader.dll")) {$loader = "$root\runtimes\win-x64\native"}
  if (Test-Path "$loader\WebView2Loader.dll") {break}
}
if (!$loader -or !(Test-Path "$loader\WebView2Loader.dll")) {throw 'Missing WebView2 WinForms SDK'}
$env:PATH = $loader+';'+$env:PATH
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Web.Extensions
Add-Type -Path $core,$forms
Add-Type -ReferencedAssemblies $core,$forms,System.Windows.Forms,System.Drawing,System.Web.Extensions -TypeDefinition ((Get-Content "$PSScriptRoot\WebViewHost.cs" -Raw -Encoding UTF8) + "`r`n" + (Get-Content "$PSScriptRoot\WebViewDiagnostics.cs" -Raw -Encoding UTF8))
[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run([AgentHost]::new($env:BA_WEBVIEW_PROFILE))
