# HexaBill apps (Windows and Android)

Both apps open your company's live HexaBill site (`https://<company>.hexabill.company`).
Every change you deploy to the web app shows up in the apps straight away, with no new app version.
A new app version is only needed when the app itself changes (this folder).

| | Windows | Android (phone and tablet) |
|---|---|---|
| Built with | Electron + electron-builder (NSIS installer) | Trusted Web Activity (full-screen Chrome) |
| File | `HexaBill-Setup-<version>.exe` | `HexaBill-<version>.apk` (and `.aab` for Play Store) |
| First start | Asks for the company address, remembers it | Same |
| Change company | File > Change company | Long-press the app icon > Change company |
| Updates | Checks GitHub releases at start and every 4 hours, downloads quietly, asks to restart | Checks the newest GitHub release every 6 hours, downloads quietly, offers to install next time the app opens (or from the notification) |
| Manual check | Help > Check for updates | Long-press the app icon > Check for updates |

## Install

**Windows:** download `HexaBill-Setup-<version>.exe` from the newest release on the
[Releases page](https://github.com/ANANDU-2000/HexaBillAd/releases/latest) and run it.
The installer is not code-signed yet, so Windows SmartScreen shows "Windows protected your PC":
choose **More info > Run anyway**. Updates after that install without the warning.

**Android:** open the Releases page on the phone or tablet, download `HexaBill-<version>.apk` and open it.
Android asks you to allow installs from your browser once. When an update is ready, HexaBill asks
to install it; Android asks once more to allow HexaBill itself to install updates.
Chrome (or another browser that supports Trusted Web Activities, like Edge or Samsung Internet) must be installed.

## How a release happens

1. Change `apps/VERSION` (for example `1.0.0` to `1.0.1`). Every release needs a higher number.
2. Push to `main`. The **Apps (Windows + Android)** workflow builds both apps and publishes the
   GitHub release `v<version>` with the installer, the APK, the AAB, `latest.yml` and `android-latest.json`.
3. Installed apps find it on their next check and update themselves.

You can also publish by hand: Actions > Apps (Windows + Android) > Run workflow, tick **Publish a release**.
Pushes to other branches and pull requests only build the files (download them from the workflow run, under Artifacts).
Keep `v*` tags for app releases only, because the Windows updater reads the newest release.

## One-time setup (owner)

### 1. Android signing key (needed before Android can be released)

On Windows, `apps/android/setup-signing.ps1` does all of this for you: it asks for a password, makes the key
and saves the four secrets. To do it by hand instead:

Android only installs an update if it is signed with the same key as the installed app, so the key must
never change. Create it once on your own computer (needs Java's `keytool`) and keep a backup somewhere safe:

```bash
keytool -genkeypair -v -keystore hexabill-release.jks -alias hexabill \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=HexaStack Solutions, O=HexaStack Solutions, C=IN"
```

Then add four repository secrets in GitHub (Settings > Secrets and variables > Actions > New repository secret):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the file as base64: `base64 -w0 hexabill-release.jks` (macOS: `base64 -i hexabill-release.jks`, Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("hexabill-release.jks"))`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password you chose |
| `ANDROID_KEY_ALIAS` | `hexabill` |
| `ANDROID_KEY_PASSWORD` | the key password you chose (same as the keystore password if you pressed Enter) |

With GitHub CLI: `gh secret set ANDROID_KEYSTORE_BASE64 < <(base64 -w0 hexabill-release.jks)` and so on.
Until these exist, Android builds are marked `-test`, are signed with a throwaway key, and are left out of releases.

### 2. Full-screen Android (no address bar)

Chrome hides its address bar only when the website confirms it trusts the app.
After the first signed build, open the workflow run summary and copy the **Signing certificate SHA-256** line.
Put it into `apps/android/assetlinks.template.json`, save that as
`frontend/hexabill-ui/public/.well-known/assetlinks.json`, and deploy the web app.
Every company address serves the same file, so one file covers all companies.
Until then the app still works, with a thin address bar at the top.

### 3. Optional: Windows code signing

To remove the SmartScreen warning, buy a code-signing certificate and add it to electron-builder
(`CSC_LINK` / `CSC_KEY_PASSWORD` secrets). Not needed for updates to work.

## Develop

```bash
# Windows app (works on Linux/macOS too for testing)
cd apps/desktop && npm install && npm start
npm test                # address rules
npm run dist:win        # installer into apps/desktop/dist (on Windows)

# Android app (needs Android Studio or the Android SDK, JDK 17)
cd apps/android && ./gradlew assembleDebug
```

Shared files: `apps/launcher/` is the company picker page used by both apps, `apps/app-config.json`
holds the base domain and the GitHub repository the updates come from, `apps/VERSION` is the version.

## Limits

- Camera barcode scanning, maps and location work in both apps (the user is asked for permission).
  On Windows, location depends on the PC and may not be available; maps still work.
- The apps need the internet. Without it they show a "Can't reach HexaBill" screen with Try again.
- SuperAdmin works too: enter `admin` as the company.
