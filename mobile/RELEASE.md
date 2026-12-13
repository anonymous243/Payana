# Payana Android release (Play Store)

## 1. Create the upload key (once, on the owner's PC)

Run in PowerShell. `keytool` asks for the passwords itself; never paste them into chat or files you commit.

```powershell
New-Item -ItemType Directory -Force D:\payana-keys | Out-Null
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkey -v `
  -keystore D:\payana-keys\payana-upload.jks -storetype JKS `
  -keyalg RSA -keysize 2048 -validity 10000 -alias payana-upload
```

(If `keytool` is elsewhere: `flutter doctor -v` shows the Java path.)

**Back up `D:\payana-keys\payana-upload.jks` and both passwords somewhere safe** (password manager + offline copy). With Play App Signing a lost upload key can be reset through Google support, but it takes days.

## 2. Point the build at the key

Create `mobile/android/key.properties` (git-ignored; never commit it):

```
storePassword=<the keystore password>
keyPassword=<the key password>
keyAlias=payana-upload
storeFile=D:/payana-keys/payana-upload.jks
```

Without this file, release builds are signed with the debug key (OK for testing on phones, rejected by Play).

## 3. Build

C: is nearly full, so build from the copy on D: (sync first):

```powershell
robocopy C:\Users\sanju\Desktop\payana\mobile D:\payana-build\mobile /E /XD build .dart_tool .idea
Copy-Item C:\Users\sanju\Desktop\payana\mobile\android\key.properties D:\payana-build\mobile\android\
$env:GRADLE_USER_HOME="D:\gradle-home"; $env:TEMP="D:\tmp"; $env:TMP="D:\tmp"
Set-Location D:\payana-build\mobile
flutter build appbundle --release
```

Output: `build\app\outputs\bundle\release\app-release.aab` → upload in Play Console (start with **Internal testing**).

Before each new upload, raise `version:` in `pubspec.yaml` (e.g. `1.0.0+1` → `1.0.1+2`; the number after `+` must always go up).

## Decide before the first upload

- **Application ID** is `in.payana.payana_app`. It can never change after publishing. Change it now if you want e.g. `in.payana.app`.
- Play Console needs: privacy policy URL (`https://payana.in/privacy`), data-safety form, screenshots, app icon 512×512, feature graphic 1024×500.
