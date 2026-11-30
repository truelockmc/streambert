# Streambert for Android

The Android TV and phone app connects to a running Streambert web server. Stream resolution and ad blocking run on that server.

## Install and connect

1. Find the most recent release with a `Streambert-Android-<tag>.apk` asset on the [GitHub releases page](https://github.com/Awu05/streambert/releases).
2. Open the APK on your phone or sideload it on Android TV. On a Shield you can use a downloader app or enable network debugging and run `adb connect <shield-ip>:5555` followed by `adb install -r <path-to-apk>`.
3. Open Streambert and enter the address of your [Streambert web server](../docker/README.md), such as `http://192.168.1.5:8080`. After connecting, sign in with your server password and select a profile. Update the server to a version that includes Android support for the native Back and Settings integration.
4. On Android TV, **TV remote / keyboard navigation** is on by default; you can turn it off in Streambert’s interface settings. Press Back to close the current dialog, player, or page.

You can change the server and check for updates under **Settings → Android app**. From sign-in, press Back to reach the native dialog and choose **Change server**. The app checks GitHub automatically on startup and after returning to the foreground when the last check was over 24 hours ago. Android asks you to allow Streambert to install apps the first time you update, then shows its install confirmation.

## Build with Docker

From the repository root, run this command in PowerShell with Docker Desktop running.

```powershell
docker run --rm -v "${PWD}/android:/workspace" -v streambert-gradle:/root/.gradle -w /workspace ghcr.io/cirruslabs/android-sdk:35 bash gradlew --no-daemon testDebugUnitTest assembleDebug
```

The debug APK is at `android/app/build/outputs/apk/debug/app-debug.apk`. It installs alongside the release app.
