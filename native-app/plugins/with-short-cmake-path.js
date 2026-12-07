// Windows only: native (CMake/ninja) builds break when a path passes 260 characters, and the app's
// .cxx folder nests node_modules paths several levels deep. Building it in a short folder fixes that.
// Set ANDROID_CMAKE_DIR to choose the folder (default C:/cx). No effect on macOS or Linux.
const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = function withShortCmakePath(config) {
  if (process.platform !== "win32") return config;
  const dir = (process.env.ANDROID_CMAKE_DIR || "C:/cx").replace(/\\/g, "/");
  return withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes("buildStagingDirectory")) {
      c.modResults.contents = c.modResults.contents.replace(
        /^android \{\n/m,
        `android {\n    externalNativeBuild { cmake { buildStagingDirectory = file("${dir}") } }\n`,
      );
    }
    return c;
  });
};
