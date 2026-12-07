// Signs release builds with the upload key, read at build time from environment variables
// (set by scripts/build-android.mjs from keystore.properties). A release build without them stops
// with an error instead of quietly using the debug key: a debug-signed APK must never reach the
// website or the Play Store. Local test builds can say so on purpose with ALLOW_DEBUG_SIGNED_RELEASE=1.
const { withAppBuildGradle } = require("expo/config-plugins");

const MARK = "// release-signing (plugins/with-release-signing.js)";

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (g.includes(MARK)) return cfg;
    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARK}
        release {
            if (System.getenv("ANDROID_UPLOAD_STORE_FILE")) {
                storeFile file(System.getenv("ANDROID_UPLOAD_STORE_FILE"))
                storePassword System.getenv("ANDROID_UPLOAD_STORE_PASSWORD")
                keyAlias System.getenv("ANDROID_UPLOAD_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_UPLOAD_KEY_PASSWORD")
            }
        }`,
    );
    // In buildTypes.release, use the upload key when it is configured.
    g = g.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig System.getenv("ANDROID_UPLOAD_STORE_FILE") ? signingConfigs.release : signingConfigs.debug`,
    );
    // Checked only when a release task actually runs, so debug builds are never affected.
    g += `
${MARK}: no release build with the debug key by accident.
gradle.taskGraph.whenReady { graph ->
    def release = graph.allTasks.any { it.project == project && it.name.toLowerCase().contains("release") }
    if (release && !System.getenv("ANDROID_UPLOAD_STORE_FILE") && System.getenv("ALLOW_DEBUG_SIGNED_RELEASE") != "1") {
        throw new GradleException("Release builds need the upload key: run scripts/build-android.mjs (it reads keystore.properties), or set ALLOW_DEBUG_SIGNED_RELEASE=1 for a local test build that must never be published.")
    }
}
`;
    cfg.modResults.contents = g;
    return cfg;
  });
};
