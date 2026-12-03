/* global process -- read at autolinking time by the React Native CLI. */
// Fonts are linked natively (Info.plist UIAppFonts, android assets); `npx react-native-asset` re-links them.
module.exports = {
  assets: ['./src/assets/fonts'],
  // Simulator-only: ML Kit has no arm64 simulator slice. Never set in CI or release builds.
  dependencies: process.env.ADENA_SKIP_MLKIT
    ? { 'react-native-vision-camera-barcode-scanner': { platforms: { ios: null } } }
    : {},
};
