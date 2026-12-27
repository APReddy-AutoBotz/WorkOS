# PowerShell 7. Builds a private app package from buyer-owned metadata and icons.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid] $PackageId,
    [Parameter(Mandatory)][guid] $BotAppId,
    [Parameter(Mandatory)][ValidateLength(1,30)][string] $Name,
    [Parameter(Mandatory)][ValidateLength(1,32)][string] $Publisher,
    [Parameter(Mandatory)][uri] $Website,
    [Parameter(Mandatory)][uri] $Privacy,
    [Parameter(Mandatory)][uri] $Terms,
    [Parameter(Mandatory)][string] $ColorIcon,
    [Parameter(Mandatory)][string] $OutlineIcon,
    [Parameter(Mandatory)][string] $OutputFile,
    [ValidatePattern('^\d+\.\d+\.\d+$')][string] $Version = '1.0.0'
)
$ErrorActionPreference = 'Stop'
foreach ($url in @($Website,$Privacy,$Terms)) {
    if (-not $url.IsAbsoluteUri -or $url.Scheme -ne 'https' -or $url.UserInfo) {
        throw 'Use public HTTPS metadata URLs without credentials.'
    }
}
if ($PackageId -eq [guid]::Empty -or $BotAppId -eq [guid]::Empty) { throw 'Two valid IDs are required.' }
function Get-TeamsIconBytes([string] $Path, [int] $Size) {
    $file = Get-Item -LiteralPath $Path
    if ($file.Length -gt 1048576) { throw 'Reduce the PNG size before packaging.' }
    $bytes = [IO.File]::ReadAllBytes($file.FullName)
    if ($bytes.Length -lt 33 -or [Convert]::ToHexString($bytes,0,8) -ne '89504E470D0A1A0A' -or
        [Convert]::ToHexString($bytes,12,4) -ne '49484452' -or
        [Convert]::ToHexString($bytes,16,8) -ne ('{0:X8}{0:X8}' -f $Size)) {
        throw "Use a $Size by $Size pixel PNG."
    }
    return ,$bytes
}
$commands = @(
    @{ title='Explain my utilization'; description='See which approved hours count and how eligible capacity affects the percentage.' }
    @{ title='my plan today'; description='See your planned hours and remaining capacity.' }
    @{ title='Can I take on 2 hours tomorrow?'; description='Check whether extra hours fit without changing your plan.' }
    @{ title='When can I fit 6h this week?'; description='Find a day or a possible split through Friday without booking time.' }
    @{ title='my week'; description='Check the current week and outstanding corrections.' }
    @{ title='Log 90 minutes on AT1 today'; description='Replace AT1 with your code and review the unsaved entry.' }
    @{ title='my daily check'; description='Preview reminders and capacity alerts without changing your settings.' }
    @{ title='help'; description='Prepare work entries and manage personal checks.' }
    @{ title='stop'; description='Turn off optional follow-ups and utilization alerts.' }
)
$manifest = @{
    '$schema' = 'https://developer.microsoft.com/json-schemas/teams/v1.20/MicrosoftTeams.schema.json'
    manifestVersion = '1.20'
    version = $Version
    id = $PackageId.ToString()
    developer = @{name=$Publisher; websiteUrl=$Website.AbsoluteUri; privacyUrl=$Privacy.AbsoluteUri; termsOfUseUrl=$Terms.AbsoluteUri}
    name = @{short=$Name}
    description = @{short='Check your week and review work entries.'; full='Ask about your own plan and approved utilization. Review work entries in the application and choose whether to receive personal follow-ups and capacity alerts.'}
    icons = @{color='color.png'; outline='outline.png'}
    accentColor = '#FFFFFF'
    bots = @(@{botId=$BotAppId.ToString(); scopes=@('personal'); isNotificationOnly=$false; supportsFiles=$false
        commandLists=@(@{scopes=@('personal');commands=$commands})})
    validDomains = @($Website.Host)
}
$parts = @{
    'manifest.json' = [Text.Encoding]::UTF8.GetBytes(($manifest | ConvertTo-Json -Depth 10))
    'color.png' = Get-TeamsIconBytes $ColorIcon 192
    'outline.png' = Get-TeamsIconBytes $OutlineIcon 32
}
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputFile)
if ([IO.Path]::GetExtension($target) -ne '.zip') { throw 'Specify a new .zip file.' }
$stream = [IO.File]::Open($target,[IO.FileMode]::CreateNew)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($part in $parts.GetEnumerator()) {
            $entry = $archive.CreateEntry($part.Key).Open()
            try { $entry.Write($part.Value,0,$part.Value.Length) } finally { $entry.Dispose() }
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Write-Output $target
