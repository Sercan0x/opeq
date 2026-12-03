$ErrorActionPreference = "Stop"
$src = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "usb\opeq.ps1"))
$a = $src.IndexOf("function Wallet-Seq"); $b = $src.IndexOf("function Disk-Facts")
. ([scriptblock]::Create($src.Substring($a, $b - $a)))
$Prefix = '{"kind":"opeq-usb-wallet"'
$base = Join-Path $env:TEMP ("opeq-restore-" + [guid]::NewGuid().ToString("N"))
$pass = 0; $fail = 0
function Case($name, $cur, $tmp, $want) {
  if (Test-Path $base) { Remove-Item -Recurse -Force $base }
  New-Item -ItemType Directory -Path $base | Out-Null
  $script:Wallet = Join-Path $base "opeq-wallet.json"; $script:WalletTmp = "$script:Wallet.tmp"
  if ($cur -ne $null) { [IO.File]::WriteAllText($script:Wallet, $cur) }
  if ($tmp -ne $null) { [IO.File]::WriteAllText($script:WalletTmp, $tmp) }
  Restore-Wallet
  $got = if (Test-Path $script:Wallet) { [IO.File]::ReadAllText($script:Wallet) } else { "" }
  if ($got -eq $want) { $script:pass++; "ok   $name" } else { $script:fail++; "FAIL $name -> $got" }
}
$old = '{"kind":"opeq-usb-wallet","v":1,"records":{"w":{"next_leaf":5}},"local":{},"seq":7}'
$new = '{"kind":"opeq-usb-wallet","v":1,"records":{"w":{"next_leaf":6,"inflight":{"leaf":5}}},"local":{},"seq":8}'
$legacy = '{"kind":"opeq-usb-wallet","v":1,"records":{"w":{"next_leaf":4}},"local":{}}'
Case "newer temp file wins over an older wallet file" $old $new $new
Case "older temp file never replaces a newer wallet file" $new $old $new
Case "a file without seq (older OPEQ) loses to one with seq" $legacy $new $new
Case "damaged wallet file is replaced by a valid temp file" '{"kind":"opeq-usb-wallet",' $new $new
Case "damaged temp file is ignored" $old '{"kind":"opeq-usb-wallet",' $old
Case "missing wallet file is restored from the temp file" $null $new $new
Case "same seq keeps the wallet file" $new $new.Replace('"next_leaf":6', '"next_leaf":9') $new
Remove-Item -Recurse -Force $base
"$pass passed, $fail failed"
if ($fail) { exit 1 }
