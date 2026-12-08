import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sameer.streambert',
  appName: 'Streambert',
  webDir: 'dist',
  backgroundColor: '#0a0a0a',
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    scrollEnabled: true,
    backgroundColor: '#0a0a0a',
  },
  plugins: {
    CapacitorHttp: {
      // Kept false globally so HLS/media requests use native WKWebView/AVFoundation.
      // Services that need CORS bypass or custom Referer headers invoke CapacitorHttp explicitly.
      enabled: false,
    },
    StatusBar: {
      style: 'DARK',
      overlaysWebView: true,
      backgroundColor: '#0a0a0a',
    },
    LocalNotifications: {
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
};

export default config;
