pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "intros"

// The host app, the clip engine it plays through, and the game's rules.
// probe/ builds on its own with the bare SDK tools (probe/build.sh).
include(":app", ":engine", ":room")
