// The clip engine: plays a clue through whatever music app is on the phone,
// timed from the phone's real output. Measured and hardened with the probe.
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "com.isstiaung.intros.engine"
    // Today's AndroidX needs API 37 to compile against; targetSdk stays 36.
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    defaultConfig {
        minSdk = 26
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
