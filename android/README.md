# S$TT Android App (TWA)

A Trusted Web Activity: a thin Android shell that opens **https://www.sstt.live**
full screen with no browser UI. It contains no web code, which is why the APK
is about 2 MB and why normal site deploys reach app users with no reinstall.

Both panels work — the client portal at `/` and admin at `/admin` — because the
app's scope is the whole site.

| | |
|---|---|
| Package ID | `live.sstt.app` (permanent — never change it) |
| Host | `www.sstt.live` — the canonical host. The apex `sstt.live` 308-redirects to it, and Android does NOT follow redirects when verifying asset links, so the host must be the one that serves assetlinks.json with a 200. |
| Home screen label | S$TT |
| Minimum Android | 7.0 (API 24) |
| Output | `app/build/outputs/apk/release/app-release-unsigned.apk` |

## The keystore is NOT in this repo

It must never be committed — this repository is public, and anyone holding the
key can publish an APK that Android installs as a genuine S$TT update.

`twa-manifest.json` expects it two levels up from the repo:

    <parent of repo>/sstt-keystore/sstt-release.jks   (alias: sstt)

Ask the project owner for the keystore and its password before building.

## Rebuild only when the icon, name or version changes

Website changes need **no rebuild**.

1. Install a JDK 17 and the Android SDK (platform 36, build-tools 36.1.0).
2. Bump `appVersionCode` (integer, must increase) and `appVersionName` in
   `twa-manifest.json`. Android refuses an update whose versionCode is not higher.
3. Regenerate and build:

   ```
   npm install -g @bubblewrap/cli
   bubblewrap update --skipVersionUpgrade
   ./gradlew assembleRelease
   ```

4. Align and sign:

   ```
   zipalign -p -f 4 app/build/outputs/apk/release/app-release-unsigned.apk aligned.apk
   apksigner sign --ks <keystore> --ks-key-alias sstt --out SSTT.apk aligned.apk
   apksigner verify --print-certs SSTT.apk
   ```

5. Copy `SSTT.apk` to `frontend/public/SSTT.apk` and update the size and version
   shown in `frontend/src/components/Modals.jsx`.

## Digital Asset Links

`frontend/public/.well-known/assetlinks.json` holds the signing certificate's
SHA-256 fingerprint. It proves the app owns the domain; without it the app runs
with a Chrome address bar across the top.

If the keystore is ever replaced, that fingerprint must be updated to match, or
every installed app shows the address bar.

Current fingerprint:

    E6:65:4B:0E:F5:F2:47:38:F4:CB:CE:29:1F:0F:CD:BD:AD:D3:64:EF:ED:C4:CE:B2:1A:EF:44:BB:84:75:A4:5A
