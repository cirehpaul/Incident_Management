[CmdletBinding()]
param([string] $SiteName)

$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this command in Administrator Windows PowerShell on the IIS server.'
}

$hostname = 'sdstestwebapp.equicom.com'
$publicUrl = "https://$hostname/core"
$appRoot = Join-Path $PSScriptRoot 'site'
$indexPath = Join-Path $appRoot 'index.html'
if (!(Test-Path -LiteralPath $indexPath -PathType Leaf)) {
    throw 'The IIS folder must contain index.html.'
}
$appPackagePath = Join-Path (Split-Path $PSScriptRoot -Parent) 'package.json'
if (!(Test-Path -LiteralPath $appPackagePath -PathType Leaf)) {
    $appPackagePath = Join-Path $PSScriptRoot '..\..\package.json'
}
$appPackage = Get-Content -LiteralPath $appPackagePath -Raw | ConvertFrom-Json
$appName = $appPackage.name.ToUpperInvariant()
[xml] $config = Get-Content -LiteralPath (Join-Path $appRoot 'web.config') -Raw
$rules = $config.configuration.'system.webServer'.rewrite.rules.rule
$backend = ($rules | Where-Object name -eq 'CORE admin sign-in').action.url
$routes = ($rules | Where-Object name -eq 'CORE application routes').action.url
if ($backend -notmatch '^http://127\.0\.0\.1:\d+/core$' -or $routes -ne "$backend/{R:1}") {
    throw 'Both rewrite targets must use the same local Node port and keep the /core path.'
}
$backendSession = Invoke-RestMethod -Uri "$backend/api/auth/session" -TimeoutSec 10
if ('account' -notin $backendSession.PSObject.Properties.Name) {
    throw "Start the packaged $appName app at $backend before configuring IIS."
}

$assembly = Join-Path $env:windir 'System32\inetsrv\Microsoft.Web.Administration.dll'
if (!(Test-Path -LiteralPath $assembly -PathType Leaf)) {
    throw 'Enable IIS Management Tools on the server.'
}
Add-Type -Path $assembly
$manager = [Microsoft.Web.Administration.ServerManager]::new()
try {
    $appHost = $manager.GetApplicationHostConfiguration()
    $modules = $appHost.GetSection('system.webServer/globalModules').GetCollection()
    if (!($modules | Where-Object { $_.GetAttributeValue('name') -eq 'RewriteModule' })) {
        throw 'Install IIS URL Rewrite before configuring CORE.'
    }
    try {
        $proxy = $appHost.GetSection('system.webServer/proxy')
    } catch {
        throw 'Install IIS Application Request Routing (ARR) before configuring CORE.'
    }

    if ($SiteName) {
        $site = $manager.Sites[$SiteName]
        if ($null -eq $site) { throw "IIS site '$SiteName' does not exist." }
    } else {
        $matchingSites = @($manager.Sites | Where-Object {
            $_.Bindings | Where-Object {
                $_.Protocol -eq 'https' -and $_.BindingInformation.EndsWith(":443:$hostname", [StringComparison]::OrdinalIgnoreCase)
            }
        })
        if ($matchingSites.Count -ne 1) {
            throw "Select the existing IIS site for $hostname with -SiteName. The site needs a working HTTPS binding."
        }
        $site = $matchingSites[0]
    }

    $application = $site.Applications['/core']
    $requiresUpdate = $null -eq $application -or
        $proxy.GetAttributeValue('enabled') -ne $true -or
        $proxy.GetAttributeValue('preserveHostHeader') -ne $true
    if ($null -eq $application) {
        $application = $site.Applications.Add('/core', $appRoot)
        $application.ApplicationPoolName = $site.Applications['/'].ApplicationPoolName
    } elseif ($application.VirtualDirectories['/'].PhysicalPath -ne $appRoot) {
        throw "The IIS site '$($site.Name)' already has a /core application at another path. Update that application's CORE proxy folder in IIS Manager."
    }
    if ($requiresUpdate) {
        $appcmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
        $backupName = 'CORE-before-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
        & $appcmd add backup $backupName
        if ($LASTEXITCODE -ne 0) {
            throw 'IIS configuration backup failed. Existing IIS settings were not changed.'
        }
        $proxy.SetAttributeValue('enabled', $true)
        $proxy.SetAttributeValue('preserveHostHeader', $true)
        $manager.CommitChanges()
    }
} finally {
    $manager.Dispose()
}

try {
    $index = [IO.File]::ReadAllText($indexPath)
    $encodedName = [Net.WebUtility]::HtmlEncode($appName)
    $encodedDescription = [Net.WebUtility]::HtmlEncode($appPackage.description)
    $brandedIndex = [regex]::Replace($index, '(?<= data-app-name>)[^<]*', { $encodedName })
    $brandedIndex = [regex]::Replace($brandedIndex, '(?<= data-app-description>)[^<]*', { $encodedDescription })
    if ($brandedIndex -cne $index) { [IO.File]::WriteAllText($indexPath, $brandedIndex) }

    $home = Invoke-WebRequest -Uri $publicUrl -UseBasicParsing -TimeoutSec 20
    if ($home.Content -notmatch '/core/sign-in' -or $home.Content -notmatch '/core/public-dashboard') {
        throw 'The default IIS landing page was not served.'
    }
    $signIn = Invoke-WebRequest -Uri "$publicUrl/sign-in" -UseBasicParsing -TimeoutSec 20
    if ($signIn.Content -notmatch '/core/_next/static/') { throw 'The Next.js sign-in page was not served.' }
    $dashboard = Invoke-WebRequest -Uri "$publicUrl/public-dashboard" -UseBasicParsing -TimeoutSec 20
    if ($dashboard.Content -notmatch '/core/_next/static/') { throw 'The dashboard did not return the /core build.' }
    $session = Invoke-RestMethod -Uri "$publicUrl/api/auth/session" -TimeoutSec 10
    if ('account' -notin $session.PSObject.Properties.Name) { throw 'The CORE sign-in API was not reachable.' }
} catch {
    throw "IIS settings were saved. Verification at $publicUrl failed. Run npm run iis:diagnose and review its log."
}

Write-Host "$appName home         $publicUrl"
Write-Host "Admin sign-in     $publicUrl/sign-in"
Write-Host "Public dashboard  $publicUrl/public-dashboard"
