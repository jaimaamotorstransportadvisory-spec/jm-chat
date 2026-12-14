# SEAT WORK release steps (for Claude / maintainer)
1. Change code in `android-seatwork/`, bump `versionCode` and `versionName` in `app/build.gradle`, push. CI builds an unsigned APK as a GitHub release.
2. Sign it with the SAME key (owner's Drive folder "SEAT WORK App Signing Key (private)"; copy also in the project files). Never use a new key: phones then refuse the update.
3. Put the signed APK in `download/SEAT-WORK-<version>.apk` and `download/SEAT-WORK-latest.apk`.
4. Update `download/seatwork-version.json` (versionCode, versionName, url, notes). Phones see the update next time SEAT WORK opens.
