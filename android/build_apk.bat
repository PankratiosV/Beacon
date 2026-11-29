@echo off
rem Builds the Beacon Android app as an APK ready to send to users:
rem   android\app\build\outputs\apk\release\app-release.apk  ->  dist\Beacon-Android-<version>.apk
rem
rem Needs (installed once, in your user folder):
rem   %LOCALAPPDATA%\Android\jdk17           Java 17 (Temurin)
rem   %LOCALAPPDATA%\Android\Sdk             Android SDK: platform 35, build-tools 35.0.0
rem   %LOCALAPPDATA%\Android\gradle-8.11.1   Gradle
rem   %USERPROFILE%\BeaconAndroidKey         the signing key (beacon-release.jks + PASSWORD.txt)
rem The signing key never goes in the repository. Back it up: every update must
rem be signed with the same key.
setlocal
cd /d "%~dp0"
set "A=%LOCALAPPDATA%\Android"
set "JAVA_HOME=%A%\jdk17"
set "ANDROID_HOME=%A%\Sdk"
rem An antivirus that checks HTTPS adds its own certificate: use Windows' list
set "GRADLE_OPTS=-Djavax.net.ssl.trustStoreType=Windows-ROOT"
set "BEACON_KEYSTORE=%USERPROFILE%\BeaconAndroidKey\beacon-release.jks"
if not exist "%BEACON_KEYSTORE%" (
    echo The signing key isn't at %BEACON_KEYSTORE%.
    exit /b 1
)
for /f "tokens=2 delims=:" %%p in ('findstr /c:"Password (store and key):" "%USERPROFILE%\BeaconAndroidKey\PASSWORD.txt"') do set "BEACON_KEYSTORE_PASSWORD=%%p"
set "BEACON_KEYSTORE_PASSWORD=%BEACON_KEYSTORE_PASSWORD: =%"
call "%A%\gradle-8.11.1\bin\gradle.bat" assembleRelease --console=plain || exit /b 1
for /f "tokens=3 delims= " %%v in ('findstr /c:"versionName = " app\build.gradle.kts') do set "VER=%%~v"
if not exist ..\dist mkdir ..\dist
copy /y app\build\outputs\apk\release\app-release.apk "..\dist\Beacon-Android-%VER%.apk" >nul
echo.
echo Built dist\Beacon-Android-%VER%.apk
