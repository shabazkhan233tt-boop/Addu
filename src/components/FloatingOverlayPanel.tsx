import {
  Crop,
  Layers,
  RotateCcw,
  ScanLine,
  Square,
  StopCircle,
  X,
} from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  analyzeVideoFrameRegion,
  clampScanRegion,
  dedupeScannedStrip,
  DEFAULT_SCAN_REGION,
  getMultiplierTier,
  type ObservedMultiplierEntry,
  type ScanRegion,
} from '../lib/ocrAnalyzer';

const OCR_HISTORY_KEY = 'aviator_ai_lab_ocr_history_v1';
const SCAN_REGION_KEY = 'yono_panel_scan_region_v1';
const LAST_STRIP_KEY = 'yono_panel_last_strip_v1';

interface RecentCard {
  id: string;
  value: number;
  label: string;
}

interface ScannerSnapshot {
  scannerActive: boolean;
  resultsDetected: number;
  totalResultsRead: number;
  ocrError: string;
  lastCompletedMultiplier: number | null;
  recentCards: RecentCard[];
  region: ScanRegion;
}

function loadSavedRegion(): ScanRegion {
  if (
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.getScanRegionJson === 'function'
  ) {
    try {
      const raw = window.AviatorAndroidBridge.getScanRegionJson();
      const parsed = JSON.parse(raw);
      return clampScanRegion(parsed);
    } catch {
      // fallback below
    }
  }
  try {
    const raw = window.localStorage.getItem(SCAN_REGION_KEY);
    if (!raw) return DEFAULT_SCAN_REGION;
    return clampScanRegion(JSON.parse(raw));
  } catch {
    return DEFAULT_SCAN_REGION;
  }
}

function saveRegionLocally(region: ScanRegion): ScanRegion {
  const safe = clampScanRegion(region);
  try {
    window.localStorage.setItem(SCAN_REGION_KEY, JSON.stringify(safe));
  } catch {
    // ignore storage errors
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.setScanRegionJson === 'function'
  ) {
    try {
      window.AviatorAndroidBridge.setScanRegionJson(JSON.stringify(safe));
    } catch {
      // ignore bridge errors
    }
  }
  return safe;
}

function readLocalHistory(): ObservedMultiplierEntry[] {
  try {
    const raw = window.localStorage.getItem(OCR_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ObservedMultiplierEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.value === 'number' &&
        Number.isFinite(item.value) &&
        item.value >= 1 &&
        item.value <= 10000
    );
  } catch {
    return [];
  }
}

function readSnapshotFromBridgeOrLocal(
  fallbackActive: boolean,
  fallbackDetected: number,
  fallbackError: string,
  fallbackRegion: ScanRegion
): ScannerSnapshot {
  if (
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.getScannerDashboardJson === 'function'
  ) {
    try {
      const parsed = JSON.parse(
        window.AviatorAndroidBridge.getScannerDashboardJson()
      );
      if (parsed && typeof parsed.totalResultsRead === 'number') {
        const cards: RecentCard[] = Array.isArray(parsed.recentCards)
          ? parsed.recentCards
              .filter(
                (c: {value?: unknown}) =>
                  typeof c?.value === 'number' && Number.isFinite(c.value)
              )
              .slice(0, 10)
              .map((c: {id?: string; value: number; label?: string}) => ({
                id: c.id ?? `${c.value}-${Math.random()}`,
                value: c.value,
                label: c.label ?? `${c.value.toFixed(2)}x`,
              }))
          : [];
        return {
          scannerActive: Boolean(parsed.scannerActive),
          resultsDetected: Number(parsed.resultsDetected) || 0,
          totalResultsRead: Number(parsed.totalResultsRead) || 0,
          ocrError: typeof parsed.ocrError === 'string' ? parsed.ocrError : '',
          lastCompletedMultiplier:
            typeof parsed.lastCompletedMultiplier === 'number'
              ? parsed.lastCompletedMultiplier
              : null,
          recentCards: cards,
          region: parsed.region
            ? clampScanRegion(parsed.region)
            : fallbackRegion,
        };
      }
    } catch {
      // fallback to localStorage below
    }
  }

  const list = readLocalHistory();
  return {
    scannerActive: fallbackActive,
    resultsDetected: fallbackDetected,
    totalResultsRead: list.length,
    ocrError: fallbackError,
    lastCompletedMultiplier: list.length > 0 ? list[0].value : null,
    recentCards: list.slice(0, 10).map((entry) => ({
      id: entry.id,
      value: entry.value,
      label: `${entry.value.toFixed(2)}x`,
    })),
    region: fallbackRegion,
  };
}

interface FloatingOverlayPanelProps {
  onOpenAndroidPackage: () => void;
  onOpenAnalyzer: () => void;
}

export function FloatingOverlayPanel({
  onOpenAndroidPackage,
  onOpenAnalyzer,
}: FloatingOverlayPanelProps) {
  const isNativeAndroid =
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.startOverlay === 'function';

  const [hasPermission, setHasPermission] = useState<boolean>(() => {
    if (
      typeof window !== 'undefined' &&
      typeof window.AviatorAndroidBridge?.hasOverlayPermission === 'function'
    ) {
      return window.AviatorAndroidBridge.hasOverlayPermission();
    }
    return false;
  });

  const [overlayRunning, setOverlayRunning] = useState<boolean>(() => {
    if (
      typeof window !== 'undefined' &&
      typeof window.AviatorAndroidBridge?.isOverlayRunning === 'function'
    ) {
      return window.AviatorAndroidBridge.isOverlayRunning();
    }
    return false;
  });

  const [wasEverOpened, setWasEverOpened] = useState(false);
  const [region, setRegion] = useState<ScanRegion>(() => loadSavedRegion());
  const [showRegionControls, setShowRegionControls] = useState(false);
  const [scannerActive, setScannerActive] = useState(false);
  const [resultsDetected, setResultsDetected] = useState(0);
  const [ocrError, setOcrError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const [snapshot, setSnapshot] = useState<ScannerSnapshot>(() =>
    readSnapshotFromBridgeOrLocal(false, 0, '', loadSavedRegion())
  );

  // In-app draggable floating window preview when running in a standard web browser
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewClosing, setPreviewClosing] = useState(false);
  const [position, setPosition] = useState<{x: number; y: number}>({
    x: 20,
    y: 88,
  });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({active: false, startX: 0, startY: 0, originX: 0, originY: 0});

  // Real browser ROI screen-capture refs (mirrors native ScreenCaptureOcrService)
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const ocrBusyRef = useRef(false);
  const regionRef = useRef<ScanRegion>(region);
  const lastStripRef = useRef<number[]>([]);

  useEffect(() => {
    regionRef.current = region;
  }, [region]);

  useEffect(() => {
    try {
      const savedStrip = window.localStorage.getItem(LAST_STRIP_KEY);
      if (savedStrip) {
        const arr = JSON.parse(savedStrip);
        if (Array.isArray(arr)) {
          lastStripRef.current = arr.filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v)
          );
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshSnapshot = useCallback(() => {
    setSnapshot(
      readSnapshotFromBridgeOrLocal(
        scannerActive,
        resultsDetected,
        ocrError,
        regionRef.current
      )
    );
  }, [ocrError, resultsDetected, scannerActive]);

  const stopBrowserScanner = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    ocrBusyRef.current = false;
    setScannerActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopBrowserScanner();
    };
  }, [stopBrowserScanner]);

  // Keep overlay synced with native Android Kotlin lifecycle & live ROI scanner broadcasts
  useEffect(() => {
    window.__onAndroidOverlayState = (granted: boolean, running: boolean) => {
      setHasPermission(Boolean(granted));
      setOverlayRunning(Boolean(running));
      if (running) setWasEverOpened(true);
      refreshSnapshot();
    };
    window.__onAndroidScannerState = (jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed.totalResultsRead === 'number') {
          setScannerActive(Boolean(parsed.scannerActive));
          setResultsDetected(Number(parsed.resultsDetected) || 0);
          setOcrError(typeof parsed.ocrError === 'string' ? parsed.ocrError : '');
          if (parsed.region) {
            setRegion(clampScanRegion(parsed.region));
          }
          setSnapshot(
            readSnapshotFromBridgeOrLocal(
              Boolean(parsed.scannerActive),
              Number(parsed.resultsDetected) || 0,
              typeof parsed.ocrError === 'string' ? parsed.ocrError : '',
              parsed.region
                ? clampScanRegion(parsed.region)
                : regionRef.current
            )
          );
        }
      } catch {
        refreshSnapshot();
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === OCR_HISTORY_KEY) {
        refreshSnapshot();
      }
    };
    window.addEventListener('storage', handleStorage);
    const poll = window.setInterval(refreshSnapshot, 1800);
    return () => {
      delete window.__onAndroidOverlayState;
      delete window.__onAndroidScannerState;
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(poll);
    };
  }, [refreshSnapshot]);

  useEffect(() => {
    const updateBounds = () => {
      setPosition((prev) => {
        const cardW = cardRef.current?.offsetWidth ?? 272;
        const cardH = cardRef.current?.offsetHeight ?? 320;
        const maxX = Math.max(10, window.innerWidth - cardW - 10);
        const maxY = Math.max(10, window.innerHeight - cardH - 10);
        return {
          x: Math.min(Math.max(10, prev.x), maxX),
          y: Math.min(Math.max(10, prev.y), maxY),
        };
      });
    };
    window.addEventListener('resize', updateBounds);
    return () => window.removeEventListener('resize', updateBounds);
  }, []);

  const updateRegionField = (key: keyof ScanRegion, percentValue: number) => {
    setRegion((prev) => {
      const next = saveRegionLocally({...prev, [key]: percentValue / 100});
      regionRef.current = next;
      return next;
    });
  };

  const resetRegion = () => {
    const saved = saveRegionLocally(DEFAULT_SCAN_REGION);
    setRegion(saved);
    regionRef.current = saved;
    setStatusMessage('Scan area reset to default top history strip.');
  };

  const openNativeRegionPicker = () => {
    if (
      isNativeAndroid &&
      typeof window.AviatorAndroidBridge?.openRegionSelector === 'function'
    ) {
      window.AviatorAndroidBridge.openRegionSelector();
      setStatusMessage(
        'Native scan area frame opened. Drag to position, resize bottom-right handle, and tap SAVE.'
      );
      return;
    }
    setShowRegionControls((prev) => !prev);
  };

  const runSingleBrowserRoiTick = useCallback(async () => {
    const video = videoRef.current;
    if (!video || ocrBusyRef.current || video.readyState < 2) return;
    ocrBusyRef.current = true;
    try {
      const result = await analyzeVideoFrameRegion(video, regionRef.current);
      const detectedVals = result.detections.map((d) => d.value);
      setResultsDetected(detectedVals.length);

      if (detectedVals.length === 0) {
        setOcrError(
          'No completed multipliers ending in "x" detected in scan area.'
        );
        return;
      }

      setOcrError('');
      const newValues = dedupeScannedStrip(lastStripRef.current, detectedVals);
      lastStripRef.current = detectedVals;
      try {
        window.localStorage.setItem(
          LAST_STRIP_KEY,
          JSON.stringify(detectedVals.slice(0, 24))
        );
      } catch {
        // ignore
      }

      if (newValues.length > 0) {
        const existing = readLocalHistory();
        const now = Date.now();
        const additions: ObservedMultiplierEntry[] = newValues.map(
          (val, idx) => ({
            id: `roi-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            value: val,
            confidence: null,
            source: 'screen-capture',
            observedAt: now,
          })
        );
        const merged = [...additions, ...existing].slice(0, 1000);
        window.localStorage.setItem(OCR_HISTORY_KEY, JSON.stringify(merged));
        setStatusMessage(
          `Detected ${detectedVals.length} · Added ${newValues.length} new completed multiplier${newValues.length === 1 ? '' : 's'}.`
        );
      } else {
        setStatusMessage(
          `Detected ${detectedVals.length} (no new rounds — duplicates skipped).`
        );
      }
      setSnapshot(
        readSnapshotFromBridgeOrLocal(
          true,
          detectedVals.length,
          '',
          regionRef.current
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'ROI OCR extraction failed.';
      setOcrError(msg);
      setResultsDetected(0);
    } finally {
      ocrBusyRef.current = false;
    }
  }, []);

  const handleStartScanning = useCallback(async () => {
    setOcrError('');
    if (
      isNativeAndroid &&
      typeof window.AviatorAndroidBridge?.startAreaScanner === 'function'
    ) {
      window.AviatorAndroidBridge.startAreaScanner();
      setStatusMessage(
        'Requesting Android MediaProjection permission for recent multiplier area scanning...'
      );
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      const msg =
        'Live screen capture is unavailable in this browser. Install the native Android Kotlin APK for system-wide MediaProjection scanning, or use the Screenshot Gallery OCR below.';
      setOcrError(msg);
      setStatusMessage(msg);
      return;
    }

    try {
      stopBrowserScanner();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => {
          stopBrowserScanner();
          setStatusMessage('Screen sharing ended — area scanner stopped.');
        });
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setScannerActive(true);
      setPreviewClosing(false);
      setPreviewVisible(true);
      setOverlayRunning(true);
      setWasEverOpened(true);
      setStatusMessage(
        'Area scanner active — cropping only the configured recent multiplier region every 2.4s.'
      );

      void runSingleBrowserRoiTick();
      scanTimerRef.current = window.setInterval(() => {
        void runSingleBrowserRoiTick();
      }, 2400);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Screen capture permission denied. No values were captured or fabricated.'
          : 'Could not start screen capture stream.';
      setOcrError(msg);
      setStatusMessage(msg);
      stopBrowserScanner();
    }
  }, [isNativeAndroid, runSingleBrowserRoiTick, stopBrowserScanner]);

  const handleStopScanning = useCallback(() => {
    if (
      isNativeAndroid &&
      typeof window.AviatorAndroidBridge?.stopAreaScanner === 'function'
    ) {
      window.AviatorAndroidBridge.stopAreaScanner();
      setScannerActive(false);
      setStatusMessage('Area scanner stopped.');
      return;
    }
    stopBrowserScanner();
    setStatusMessage('Area scanner stopped.');
  }, [isNativeAndroid, stopBrowserScanner]);

  const openOverlay = useCallback(
    (isReopen: boolean) => {
      refreshSnapshot();
      setWasEverOpened(true);

      if (isNativeAndroid && window.AviatorAndroidBridge) {
        if (isReopen && window.AviatorAndroidBridge.reopenOverlay) {
          window.AviatorAndroidBridge.reopenOverlay();
        } else {
          window.AviatorAndroidBridge.startOverlay?.();
        }
        setStatusMessage(
          hasPermission
            ? 'Starting native Kotlin FloatingOverlayService over other apps...'
            : 'Opening Android Display Over Other Apps permission screen...'
        );
        return;
      }

      const cardW = 276;
      if (!isReopen) {
        setPosition({
          x: Math.max(12, window.innerWidth - cardW - 20),
          y: 88,
        });
      }
      setPreviewClosing(false);
      setPreviewVisible(true);
      setOverlayRunning(true);
      setStatusMessage(
        'In-app overlay preview mirrors the native Kotlin overlay. Install the APK for system-wide MediaProjection scanning over other apps.'
      );
    },
    [hasPermission, isNativeAndroid, refreshSnapshot]
  );

  const closeOverlay = useCallback(() => {
    handleStopScanning();
    if (isNativeAndroid && window.AviatorAndroidBridge?.stopOverlay) {
      window.AviatorAndroidBridge.stopOverlay();
      setOverlayRunning(false);
      setStatusMessage('Overlay & scanner services stopped.');
      return;
    }

    setPreviewClosing(true);
    window.setTimeout(() => {
      setPreviewVisible(false);
      setPreviewClosing(false);
      setOverlayRunning(false);
      setStatusMessage('Overlay closed. Tap Reopen Overlay to restore it.');
    }, 140);
  }, [handleStopScanning, isNativeAndroid]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: position.x,
      originY: position.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const cardW = cardRef.current?.offsetWidth ?? 276;
    const cardH = cardRef.current?.offsetHeight ?? 320;
    const maxX = Math.max(8, window.innerWidth - cardW - 8);
    const maxY = Math.max(8, window.innerHeight - cardH - 8);
    setPosition({
      x: Math.min(Math.max(8, dragRef.current.originX + dx), maxX),
      y: Math.min(Math.max(8, dragRef.current.originY + dy), maxY),
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const lastTier =
    snapshot.lastCompletedMultiplier !== null
      ? getMultiplierTier(snapshot.lastCompletedMultiplier)
      : null;

  return (
    <>
      <section className="mb-6 rounded-2xl border border-[#3f1c25] bg-[#100a0d] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-base font-semibold text-[#f4f5f7] sm:text-lg">
                Recent Multiplier Area Scanner &amp; Overlay
              </h2>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${
                  snapshot.scannerActive
                    ? 'border-[#22c55e]/70 bg-[#0b2a17] text-[#4ade80]'
                    : 'border-[#4d2731] bg-[#211216] text-[#d4c2c8]'
                }`}
              >
                {snapshot.scannerActive ? 'SCANNER ACTIVE' : 'SCANNER STOPPED'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#a698a0]">
              Crops <strong className="text-[#f4f5f7]">only</strong> the recent
              multiplier history strip via{' '}
              <span className="font-mono-num text-[#d8c4cb]">
                MediaProjection
              </span>{' '}
              + on-device OCR with duplicate prevention. Historical results
              only — never fabricated or predictive.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openOverlay(false)}
              className="neon-red-btn inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#e11d38] px-4 text-xs font-bold tracking-wide text-white transition-colors hover:bg-[#ff2244] active:scale-[0.99]"
            >
              <Layers className="h-4 w-4 shrink-0" />
              <span>START OVERLAY</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStartScanning()}
              disabled={snapshot.scannerActive}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#22c55e]/60 bg-[#0d2918] px-3.5 text-xs font-bold text-[#86efac] transition-colors hover:bg-[#144026] disabled:opacity-50"
            >
              <ScanLine className="h-4 w-4 shrink-0" />
              <span>START SCANNING</span>
            </button>

            <button
              type="button"
              onClick={handleStopScanning}
              disabled={!snapshot.scannerActive}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#7f1d2e] bg-[#231015] px-3.5 text-xs font-bold text-[#fda4af] transition-colors hover:bg-[#3a1620] disabled:opacity-45"
            >
              <StopCircle className="h-4 w-4 shrink-0" />
              <span>STOP SCANNING</span>
            </button>

            <button
              type="button"
              onClick={openNativeRegionPicker}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#4a262f] bg-[#1a1014] px-3.5 text-xs font-semibold text-[#f4f5f7] transition-colors hover:border-[#ff2244]"
            >
              <Crop className="h-4 w-4 shrink-0 text-[#ff465b]" />
              <span>Adjust Area</span>
            </button>

            {wasEverOpened && !overlayRunning && (
              <button
                type="button"
                onClick={() => openOverlay(true)}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#ff2244]/70 bg-[#230e14] px-3.5 text-xs font-semibold text-[#ffe4e8] transition-colors hover:bg-[#ff2244] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>Reopen</span>
              </button>
            )}

            {!isNativeAndroid && (
              <button
                type="button"
                onClick={onOpenAndroidPackage}
                className="inline-flex min-h-[42px] items-center justify-center whitespace-nowrap rounded-xl border border-[#3d2128] bg-[#160e12] px-3 text-xs font-medium text-[#d6c2c8] transition-colors hover:border-[#ff2244] hover:text-white"
              >
                Kotlin Source
              </button>
            )}
          </div>
        </div>

        {/* Colour tier legend */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-[#98a1b2]">Classification:</span>
          <span className="rounded-md border border-[#38bdf8]/70 bg-[#0b2433] px-2 py-0.5 font-mono-num font-semibold text-[#38bdf8]">
            &lt; 2.00x · LIGHT BLUE
          </span>
          <span className="rounded-md border border-[#a855f7]/70 bg-[#241138] px-2 py-0.5 font-mono-num font-semibold text-[#c084fc]">
            2.00x – 9.99x · PURPLE
          </span>
          <span className="rounded-md border border-[#ec4899]/70 bg-[#340f24] px-2 py-0.5 font-mono-num font-semibold text-[#f472b6]">
            10.00x+ · PINK
          </span>
        </div>

        {/* Configurable Scan Region Controls */}
        {showRegionControls && (
          <div className="mt-4 rounded-xl border border-[#381c24] bg-[#0a0709] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#f4f5f7]">
                Configurable Recent Multiplier Scan Region
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetRegion}
                  className="rounded-lg border border-[#3d2128] px-2.5 py-1 text-[11px] text-[#d6c2c8] hover:border-[#ff2244] hover:text-white"
                >
                  Reset Default
                </button>
                <button
                  type="button"
                  onClick={() => setShowRegionControls(false)}
                  className="rounded-lg border border-[#3d2128] px-2.5 py-1 text-[11px] text-[#d6c2c8] hover:border-[#ff2244] hover:text-white"
                >
                  Done
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  {key: 'leftPct', label: 'Left %', min: 0, max: 80},
                  {key: 'topPct', label: 'Top %', min: 0, max: 90},
                  {key: 'widthPct', label: 'Width %', min: 16, max: 100},
                  {key: 'heightPct', label: 'Height %', min: 4, max: 50},
                ] as const
              ).map((item) => {
                const pct = Math.round(region[item.key] * 100);
                return (
                  <label
                    key={item.key}
                    className="flex flex-col gap-1 text-[11px] text-[#b8a3aa]"
                  >
                    <span className="flex justify-between">
                      <span>{item.label}</span>
                      <span className="font-mono-num text-[#f4f5f7]">
                        {pct}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={pct}
                      onChange={(e) =>
                        updateRegionField(item.key, Number(e.target.value))
                      }
                      className="accent-[#e11d38]"
                    />
                  </label>
                );
              })}
            </div>

            <div className="relative mt-4 aspect-[16/7] w-full overflow-hidden rounded-xl border border-[#2c1920] bg-[#050508]">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`h-full w-full object-contain ${
                  scannerActive ? 'opacity-100' : 'opacity-20'
                }`}
              />
              {!scannerActive && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#8f7b82]">
                  Screen preview appears here when scanning · Red box marks OCR
                  crop region
                </div>
              )}
              <div
                style={{
                  left: `${region.leftPct * 100}%`,
                  top: `${region.topPct * 100}%`,
                  width: `${region.widthPct * 100}%`,
                  height: `${region.heightPct * 100}%`,
                }}
                className="pointer-events-none absolute rounded-md border-2 border-dashed border-[#ff2244] bg-[#ff2244]/15"
              >
                <span className="absolute -top-5 left-0 rounded bg-[#e11d38] px-1.5 py-0.5 font-mono-num text-[9px] font-bold text-white">
                  ROI {Math.round(region.widthPct * 100)}%×
                  {Math.round(region.heightPct * 100)}%
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Hidden video element when region drawer is collapsed so browser scanner stays alive */}
        {!showRegionControls && (
          <video ref={videoRef} muted playsInline className="hidden" />
        )}

        {statusMessage && (
          <p className="mt-3 text-xs text-[#cfb9c0]">{statusMessage}</p>
        )}
      </section>

      {/* Draggable Floating Overlay Card (mirrors native overlay_floating_card.xml) */}
      {previewVisible && (
        <div
          ref={cardRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate3d(${position.x}px, ${position.y}px, 0) scale(${
              previewClosing ? 0.88 : 1
            })`,
            opacity: previewClosing ? 0 : 1,
          }}
          role="dialog"
          aria-label="Draggable floating overlay recent multiplier area scanner"
          className="neon-red-ring fixed left-0 top-0 z-50 w-[276px] cursor-grab select-none touch-none rounded-[18px] border-[1.5px] border-[#ff2244] bg-gradient-to-br from-[#180a0f] via-[#0b0709] to-[#12080c] p-3.5 shadow-2xl transition-[opacity,transform] duration-150 ease-out active:cursor-grabbing"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[11px] font-bold tracking-[0.1em] text-[#ff465b]">
              YONO PANEL
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={openNativeRegionPicker}
                aria-label="Adjust scan area"
                title="Adjust scan area"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#4d2731] bg-[#1c1014] text-[#f4f5f7] transition-colors hover:border-[#ff2244]"
              >
                <Crop className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={closeOverlay}
                aria-label="Close floating overlay"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#52202a] bg-[#241016] text-[#f4f5f7] transition-colors hover:border-[#ff2244] hover:bg-[#ff2244]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 1. SCANNER ACTIVE badge */}
          <div className="mt-2">
            <span
              className={`inline-block rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-wider ${
                snapshot.scannerActive
                  ? 'border-[#22c55e] bg-[#0b2a17] text-[#4ade80]'
                  : 'border-[#4d2731] bg-[#211216] text-[#d4c2c8]'
              }`}
            >
              {snapshot.scannerActive
                ? '● SCANNER ACTIVE'
                : '○ SCANNER STOPPED'}
            </span>
          </div>

          {/* 2. LAST COMPLETED MULTIPLIER */}
          <div className="mt-2.5 text-[9px] font-medium tracking-[0.06em] text-[#bfa8af]">
            LAST COMPLETED MULTIPLIER
          </div>
          <div
            className={`font-mono-num text-[28px] font-bold leading-tight ${
              lastTier ? lastTier.colorClass : 'text-[#e5d8dc]'
            }`}
          >
            {snapshot.lastCompletedMultiplier === null
              ? '—'
              : `${snapshot.lastCompletedMultiplier.toFixed(2)}x`}
          </div>

          {/* 3. RESULTS DETECTED & 4. TOTAL RESULTS READ */}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div>
              <div className="text-[8px] tracking-[0.05em] text-[#9a888f]">
                RESULTS DETECTED
              </div>
              <div className="font-mono-num text-sm font-bold text-[#f4f5f7]">
                {snapshot.resultsDetected}
              </div>
            </div>
            <div>
              <div className="text-[8px] tracking-[0.05em] text-[#9a888f]">
                TOTAL RESULTS READ
              </div>
              <div className="font-mono-num text-sm font-bold text-[#f4f5f7]">
                {snapshot.totalResultsRead}
              </div>
            </div>
          </div>

          {/* Coloured Multiplier Cards Strip */}
          <div className="mt-2.5 text-[8px] tracking-[0.05em] text-[#9a888f]">
            RECENT MULTIPLIERS (COLOURED)
          </div>
          {snapshot.recentCards.length === 0 ? (
            <p className="mt-1 text-[10px] text-[#8a767e]">
              Awaiting verified ROI OCR scan
            </p>
          ) : (
            <div className="mt-1 flex gap-1.5 overflow-x-auto pb-1">
              {snapshot.recentCards.slice(0, 8).map((card) => {
                const tier = getMultiplierTier(card.value);
                return (
                  <span
                    key={card.id}
                    className={`font-mono-num shrink-0 rounded-lg border px-2 py-1 text-[11px] font-bold ${tier.bgClass} ${tier.borderClass} ${tier.colorClass}`}
                  >
                    {card.label}
                  </span>
                );
              })}
            </div>
          )}

          {/* 5. OCR ERROR */}
          <div className="mt-2">
            <div className="text-[8px] tracking-[0.05em] text-[#9a888f]">
              OCR ERROR
            </div>
            <div
              className={`line-clamp-2 text-[10px] ${
                snapshot.ocrError ? 'text-[#fda4af]' : 'text-[#9a888f]'
              }`}
            >
              {snapshot.ocrError || 'None'}
            </div>
          </div>

          {/* Real START SCANNING / STOP SCANNING buttons */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => void handleStartScanning()}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-[10px] bg-[#e11d38] px-2 text-[10px] font-bold text-white transition-colors hover:bg-[#ff2244]"
            >
              <ScanLine className="h-3 w-3 shrink-0" />
              <span>START SCANNING</span>
            </button>
            <button
              type="button"
              onClick={handleStopScanning}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-[10px] border border-[#7f1d2e] bg-[#231015] px-2 text-[10px] font-bold text-[#ffd1d8] transition-colors hover:bg-[#3a1620]"
            >
              <Square className="h-2.5 w-2.5 shrink-0" />
              <span>STOP SCANNING</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenAnalyzer}
            className="mt-1.5 w-full text-center text-[9px] text-[#9a888f] hover:text-[#f4f5f7]"
          >
            &lt;2x Blue · 2-9.99x Purple · 10x+ Pink · Open Full Analyzer
          </button>
        </div>
      )}
    </>
  );
}
