import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';

window.isNativeApp = Capacitor.isNativePlatform();
window.openAuthInBrowser = async (url) => {
  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url, presentationStyle: 'fullscreen' });
    return;
  }
  const popup = window.open(url, '_blank', 'noopener,noreferrer');
  if (!popup) window.location.href = url;
};

window.closeAuthBrowser = async () => {
  if (Capacitor.isNativePlatform()) await Browser.close();
};
