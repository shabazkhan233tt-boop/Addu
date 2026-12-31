interface AviatorAndroidBridgeApi {
  requestScreenCapture?: () => void;
  scanGalleryScreenshot?: () => void;
  startOverlay?: () => void;
  reopenOverlay?: () => void;
  stopOverlay?: () => void;
  hasOverlayPermission?: () => boolean;
  isOverlayRunning?: () => boolean;
  getObservedHistoryJson?: () => string;
  getObservedStatsJson?: () => string;
  getLastScanStatusJson?: () => string;
  clearObservedHistory?: () => void;
  saveVerifiedMultipliersJson?: (jsonArrayStr: string) => number;
}

declare global {
  interface Window {
    AviatorAndroidBridge?: AviatorAndroidBridgeApi;
    __onAndroidScreenCaptureFrame?: (dataUrl: string) => void;
    __onAndroidScreenCaptureStatus?: (status: string, message?: string) => void;
    __onAndroidOverlayState?: (
      hasPermission: boolean,
      isRunning: boolean,
      latestVerified?: string
    ) => void;
  }
}

export {};
