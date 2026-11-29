plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.beaconlaserapp.beacon"
    compileSdk = 36             // Android 16 Live Updates (still runs on 8.0+)

    defaultConfig {
        applicationId = "com.beaconlaserapp.beacon"
        minSdk = 26                 // Android 8.0
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    // The release key stays outside the repository; build_apk.bat passes it in.
    signingConfigs {
        create("release") {
            val store = System.getenv("BEACON_KEYSTORE")
            if (store != null) {
                storeFile = file(store)
                storePassword = System.getenv("BEACON_KEYSTORE_PASSWORD")
                keyAlias = "beacon"
                keyPassword = System.getenv("BEACON_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        // Test builds install next to the real app instead of replacing it
        debug {
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.17.0")      // Live Updates (ProgressStyle)
    implementation("androidx.activity:activity-ktx:1.9.3")
    // QR codes: ZXing, open source, no Google services
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
