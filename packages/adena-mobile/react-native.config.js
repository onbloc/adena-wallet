// Fonts are linked natively (Info.plist UIAppFonts, android assets); `npx react-native-asset` re-links them.
module.exports = {
  assets: ['./src/assets/fonts'],
  dependencies: {
    // MLKit (its only iOS dependency) has no arm64 simulator build; iOS scans QR codes with the system frameworks.
    'react-native-vision-camera-barcode-scanner': { platforms: { ios: null } },
  },
};
