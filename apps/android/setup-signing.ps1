# Makes the Android signing key (once) and gives it to GitHub, so releases include a signed APK.
# You type one password. It is not shown, not saved in this project, and not written to any log.
# The key file stays in your user folder: back it up together with the password.
$ErrorActionPreference = 'Stop'
$repo = 'ANANDU-2000/HexaBillAd'
$key = Join-Path $HOME 'hexabill-release.jks'

$keytool = Get-ChildItem 'C:\Program Files\Eclipse Adoptium\jdk-17*\bin\keytool.exe' -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $keytool) { throw 'Java is not installed yet (keytool not found).' }

function Read-Password([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    return [System.Net.NetworkCredential]::new('', $secure).Password
}

if (Test-Path $key) {
    Write-Host "Using the key you already have: $key"
    $password = Read-Password 'Password of that key'
} else {
    $password = Read-Password 'Choose a password (6 or more English letters, numbers or symbols)'
    if ($password -cnotmatch '^[\x20-\x7E]{6,}$') { throw 'Use 6 or more English letters, numbers or symbols. Run this again.' }
    if ((Read-Password 'Type it again') -cne $password) { throw 'The two passwords are not the same. Run this again.' }
}

$env:HEXABILL_KEY_PASSWORD = $password
try {
    if (-not (Test-Path $key)) {
        & $keytool -genkeypair -keystore $key -storetype PKCS12 -alias hexabill -keyalg RSA -keysize 4096 -validity 10000 `
            -dname 'CN=HexaStack Solutions, O=HexaStack Solutions, C=IN' `
            -storepass:env HEXABILL_KEY_PASSWORD -keypass:env HEXABILL_KEY_PASSWORD
        if ($LASTEXITCODE -ne 0) { throw 'The key could not be made.' }
    }
    & $keytool -list -keystore $key -alias hexabill -storepass:env HEXABILL_KEY_PASSWORD | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'That password does not open the key. Run this again.' }

    $secrets = [ordered]@{
        ANDROID_KEYSTORE_BASE64   = [Convert]::ToBase64String([IO.File]::ReadAllBytes($key))
        ANDROID_KEY_ALIAS         = 'hexabill'
        ANDROID_KEYSTORE_PASSWORD = $password
        ANDROID_KEY_PASSWORD      = $password
    }
    foreach ($name in $secrets.Keys) {
        $secrets[$name] | gh secret set $name -R $repo
        if ($LASTEXITCODE -ne 0) { throw "GitHub did not accept $name." }
    }
} finally {
    Remove-Item Env:HEXABILL_KEY_PASSWORD -ErrorAction SilentlyContinue
    $password = $null
    $secrets = $null
}

Write-Host ''
Write-Host "DONE. Back up this file and remember the password: $key" -ForegroundColor Green
