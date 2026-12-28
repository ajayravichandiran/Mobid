import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mobid.app',
  appName: 'MoBid',
  webDir: 'www',
  ...(process.env.CAP_LOCAL_DEV === 'true'
    ? {
        server: {
          androidScheme: 'http',
          cleartext: true,
        },
      }
    : {}),
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      style: 'LIGHT',
      hidden: false,
    },
  },
};

export default config;
