param(
  [ValidateSet('offline','connection','media','p1','p2','dual','cycle','pads','sticks')][string]$Mode='offline',
  [ValidateSet('11.18','12','13','14')][string]$Version='12',
  [string]$ConsoleAddress,
  [ValidateRange(2,60)][int]$Duration=10,
  [ValidateSet(720,1080)][int]$Resolution=720,
  [ValidateSet(30,60)][int]$FPS=30,
  [ValidateRange(1000,30000)][int]$Bitrate=6000
)
$ErrorActionPreference='Stop'
$arguments=@($Version,$Mode.ToLowerInvariant())
if ($Mode -notin 'offline','pads') {
  if ($ConsoleAddress -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$') { throw 'Supply -ConsoleAddress with your PS4 IP or DDNS hostname.' }
  $arguments+=$ConsoleAddress
}
if ($Version -ne '11.18' -and $Mode -notin 'offline','pads') {
  if ($Mode -eq 'connection' -and !$PSBoundParameters.ContainsKey('Duration')) { $Duration=2 }
  $arguments+=@($Duration,$Resolution,$FPS,$Bitrate)
} elseif ($PSBoundParameters.Keys | Where-Object { $_ -in 'Duration','Resolution','FPS','Bitrate' }) {
  throw 'Profile options require a V12, V13 or V14 live mode.'
}
& wsl.exe --cd /home/asik-surface/projects/PeaSyo4Desk --exec node scripts/coop-v12.cjs @arguments
if ($LASTEXITCODE -ne 0) { throw 'Probe failed. Review the filtered output above.' }
