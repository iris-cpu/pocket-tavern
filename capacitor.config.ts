// Capacitor configuration for packaging apps/mobile-web into a native Android/iOS APK/IPA
// Install @capacitor/core @capacitor/cli @capacitor/android to generate the native Android project.
const config = {
  appId: 'app.pockettavern.sync',
  appName: 'PocketTavern 同步版',
  webDir: 'apps/mobile-web/dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
