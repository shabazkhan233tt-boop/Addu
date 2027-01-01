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
  computeHistoricalFollowUp,
  dedupeScannedStrip,
  DEFAULT_SCAN_REGION,
  getMultiplierTier,
  type ObservedMultiplierEntry,
  type ScanRegion,
} from '../lib/ocrAnalyzer';

const OCR_HISTORY_KEY = 'aviator_ai_lab_ocr_history_v1';
const SCAN_REGION_KEY = 'yono_panel_scan_region_v1';
const LAST_STRIP_KEY = 'yono_panel_last_strip_v1';

interface ColourChip {
  id: string;
  colourName: 'LIGHT BLUE' | 'PURPLE' | 'PINK';
  colorClass: string;
  borderClass: string;
  bgClass: string;
}

type ReadStatus = 'SCANNING' | 'RESULT READ' | 'NO RESULT' | 'UNREADABLE';

interface ColourOverlaySnapshot {
  scannerActive: boolean;
  readStatus: ReadStatus;
  ocrError: string;
  lastColour: ColourChip | null;
  followUpColour: ColourChip | null;
  followUpIsTie: boolean;
  recentColours: ColourChip[];
  region: ScanRegion;
}

function tierToChip(id: string, tierLabel: string): ColourChip {
  if (tierLabel === 'PINK') {
    return {
      id,
      colourName: 'PINK',
      colorClass: 'text-[#f472b6]',
      borderClass: 'border-[#ec4899]/80',
      bgClass: 'bg-[#340f24]',
    };
  }
  if (tierLabel === 'PURPLE') {
    return {
      id,
      colourName: 'PURPLE',
      colorClass: 'text-[#c084fc]',
      borderClass: 'border-[#a855f7]/80',
      bgClass: 'bg-[#241138]',
    };
  }
  return {
    id,
    colourName: 'LIGHT BLUE',
    colorClass: 'text-[#38bdf8]',
    borderClass: 'border-[#38bdf8]/80',
    bgClass: 'bg-[#0b2433]',
  };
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

function readColourSnapshot(
  fallbackActive: boolean,
  fallbackReadStatus: ReadStatus,
  fallbackError: string,
  fallbackRegion: ScanRegion
): ColourOverlaySnapshot {
  if (
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.getScannerDashboardJson === 'function'
  ) {
    try {
      const parsed = JSON.parse(
        window.AviatorAndroidBridge.getScannerDashboardJson()
      );
      if (parsed && typeof parsed.readStatus === 'string') {
        const chips: ColourChip[] = Array.isArray(parsed.recentColours)
          ? parsed.recentColours
              .filter(
                (c: {colourName?: unknown}) =>
                  c?.colourName === 'LIGHT BLUE' ||
                  c?.colourName === 'PURPLE' ||
                  c?.colourName === 'PINK'
              )
              .slice(0, 6)
              .map((c: {id?: string; colourName: string}, idx: number) =>
                tierToChip(c.id ?? `chip-${idx}`, c.colourName)
              )
          : [];
        const last =
          parsed.lastColourName === 'LIGHT BLUE' ||
          parsed.lastColourName === 'PURPLE' ||
          parsed.lastColourName === 'PINK'
            ? tierToChip('latest', parsed.lastColourName)
            : null;
        const followUp =
          parsed.followUpColourName === 'LIGHT BLUE' ||
          parsed.followUpColourName === 'PURPLE' ||
          parsed.followUpColourName === 'PINK'
            ? tierToChip('followup', parsed.followUpColourName)
            : null;
        return {
          scannerActive: Boolean(parsed.scannerActive),
          readStatus: parsed.readStatus as ReadStatus,
          ocrError: typeof parsed.ocrError === 'string' ? parsed.ocrError : '',
          lastColour: last,
          followUpColour: followUp,
          followUpIsTie: Boolean(parsed.followUpIsTie),
          recentColours: chips,
          region: parsed.region
            ? clampScanRegion(parsed.region)
            : fallbackRegion,
        };
      }
    } catch {
      // fallback below
    }
  }

  const list = readLocalHistory();
  const chips: ColourChip[] = list.slice(0, 6).map((entry) => {
    const tier = getMultiplierTier(entry.value);
    return tierToChip(entry.id, tier.label);
  });
  const followUpStats = computeHistoricalFollowUp(list);
  return {
    scannerActive: fallbackActive,
    readStatus:
      fallbackReadStatus === 'NO RESULT' && chips.length > 0
        ? 'RESULT READ'
        : fallbackReadStatus,
    ocrError: fallbackError,
    lastColour: chips.length > 0 ? chips[0] : null,
    followUpColour: followUpStats.topFollowUpColour
      ? tierToChip('followup', followUpStats.topFollowUpColour)
      : null,
    followUpIsTie: followUpStats.isTie,
    recentColours: chips,
    region: fallbackRegion,
  };
}

interface FloatingOverlayPanelProps {
  onOpenAndroidPackage: () => void;
  onOpenAnalyzer: () => void;
  compactSinglePage?: boolean;
  onLock?: () => void;
}

export function FloatingOverlayPanel({
  onOpenAndroidPackage,
  onOpenAnalyzer,
  compactSinglePage = false,
  onLock,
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
  const [readStatus, setReadStatus] = useState<ReadStatus>('NO RESULT');
  const [ocrError, setOcrError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const [snapshot, setSnapshot] = useState<ColourOverlaySnapshot>(() =>
    readColourSnapshot(false, 'NO RESULT', '', loadSavedRegion())
  );

  // In-app draggable floating overlay mirroring native overlay_floating_card.xml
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
      readColourSnapshot(
        scannerActive,
        readStatus,
        ocrError,
        regionRef.current
      )
    );
  }, [ocrError, readStatus, scannerActive]);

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
        if (parsed && typeof parsed.readStatus === 'string') {
          const active = Boolean(parsed.scannerActive);
          const rs = parsed.readStatus as ReadStatus;
          const err = typeof parsed.ocrError === 'string' ? parsed.ocrError : '';
          setScannerActive(active);
          setReadStatus(rs);
          setOcrError(err);
          const nextRegion = parsed.region
            ? clampScanRegion(parsed.region)
            : regionRef.current;
          if (parsed.region) {
            setRegion(nextRegion);
          }
          setSnapshot(readColourSnapshot(active, rs, err, nextRegion));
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
        const cardW = cardRef.current?.offsetWidth ?? 248;
        const cardH = cardRef.current?.offsetHeight ?? 260;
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
    setStatusMessage('Scan area reset to top history strip.');
  };

  const openRegionPicker = () => {
    if (
      isNativeAndroid &&
      typeof window.AviatorAndroidBridge?.openRegionSelector === 'function'
    ) {
      window.AviatorAndroidBridge.openRegionSelector();
      setStatusMessage(
        'Native scan area frame opened. Use TOP/MID presets or drag/resize, then tap SAVE.'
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

      if (detectedVals.length === 0) {
        setReadStatus('NO RESULT');
        setOcrError('No clearly visible completed results in scan area.');
        setSnapshot(
          readColourSnapshot(
            true,
            'NO RESULT',
            'No clearly visible completed results in scan area.',
            regionRef.current
          )
        );
        return;
      }

      setOcrError('');
      setReadStatus('RESULT READ');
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
        setStatusMessage('New result read and classified by colour.');
      } else {
        setStatusMessage('Result read (unchanged — duplicate skipped).');
      }
      setSnapshot(
        readColourSnapshot(true, 'RESULT READ', '', regionRef.current)
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'OCR could not read scan area.';
      setReadStatus('UNREADABLE');
      setOcrError(msg);
      setSnapshot(
        readColourSnapshot(true, 'UNREADABLE', msg, regionRef.current)
      );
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
        'Starting native Colour Analysis scanner on recent multiplier strip...'
      );
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      const msg =
        'Live screen capture is unavailable in this browser. Install the native Android Kotlin APK for system-wide overlay scanning.';
      setReadStatus('UNREADABLE');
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
          setStatusMessage('Screen sharing ended — scanner stopped.');
        });
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setScannerActive(true);
      setReadStatus('SCANNING');
      setPreviewClosing(false);
      setPreviewVisible(true);
      setOverlayRunning(true);
      setWasEverOpened(true);
      setStatusMessage(
        'SCANNING — cropping only the configured recent multiplier area.'
      );

      void runSingleBrowserRoiTick();
      scanTimerRef.current = window.setInterval(() => {
        void runSingleBrowserRoiTick();
      }, 2200);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Screen capture permission denied. No colour generated.'
          : 'Could not start screen capture stream.';
      setReadStatus('NO RESULT');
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
      setStatusMessage('Scanner stopped.');
      return;
    }
    stopBrowserScanner();
    setStatusMessage('Scanner stopped.');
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
            ? 'Starting native Colour Analysis Overlay over other apps...'
            : 'Opening Android Display Over Other Apps permission screen...'
        );
        return;
      }

      const cardW = 248;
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
        'Overlay displays ONLY colour names (LIGHT BLUE, PURPLE, PINK) — never multiplier numbers.'
      );
    },
    [hasPermission, isNativeAndroid, refreshSnapshot]
  );

  const closeOverlay = useCallback(() => {
    handleStopScanning();
    if (isNativeAndroid && window.AviatorAndroidBridge?.stopOverlay) {
      window.AviatorAndroidBridge.stopOverlay();
      setOverlayRunning(false);
      setStatusMessage('Overlay & scanner stopped.');
      return;
    }

    setPreviewClosing(true);
    window.setTimeout(() => {
      setPreviewVisible(false);
      setPreviewClosing(false);
      setOverlayRunning(false);
      setStatusMessage('Overlay closed. Tap Reopen to restore it.');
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
    const cardW = cardRef.current?.offsetWidth ?? 248;
    const cardH = cardRef.current?.offsetHeight ?? 260;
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

  return (
    <>
      {compactSinglePage ? (
        <section className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center px-4 py-10 text-center">
          <div className="w-full max-w-sm rounded-3xl border border-[#441d26] bg-[#0e080b]/95 p-8 shadow-2xl">
            <div className="mx-auto flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-[#ff2244]/50 bg-[#140a0e]">
              <img
                src="/pwa-192x192.png"
                alt="YONO PANEL"
                className="h-full w-full object-cover"
              />
            </div>

            <h1 className="font-display mt-4 text-2xl font-bold tracking-[0.08em] text-[#ff3b52]">
              YONO PANEL
            </h1>

            <button
              type="button"
              onClick={() => openOverlay(false)}
              className="neon-red-btn mt-7 inline-flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#e11d38] px-6 text-base font-extrabold tracking-[0.08em] text-white transition-colors hover:bg-[#ff2244] active:scale-[0.98]"
            >
              <Layers className="h-5 w-5 shrink-0" />
              <span>START FLOATING</span>
            </button>

            {overlayRunning && (
              <button
                type="button"
                onClick={closeOverlay}
                className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#5a2531] bg-[#1c0f13] px-4 text-xs font-semibold text-[#f4f5f7] transition-colors hover:border-[#ff2244]"
              >
                <Square className="h-3.5 w-3.5 shrink-0" />
                <span>STOP FLOATING</span>
              </button>
            )}

            <video ref={videoRef} muted playsInline className="hidden" />

            {onLock && (
              <button
                type="button"
                onClick={onLock}
                className="mt-5 text-[11px] font-medium text-[#8a767e] transition-colors hover:text-[#f4f5f7]"
              >
                Lock
              </button>
            )}
          </div>
        </section>
      ) : (
      <section className="mb-6 rounded-2xl border border-[#3f1c25] bg-[#100a0d] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-base font-semibold text-[#f4f5f7] sm:text-lg">
                Colour Analysis Overlay
              </h2>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${
                  snapshot.scannerActive
                    ? 'border-[#22c55e]/70 bg-[#0b2a17] text-[#4ade80]'
                    : 'border-[#4d2731] bg-[#211216] text-[#d4c2c8]'
                }`}
              >
                {snapshot.scannerActive ? 'SCANNING' : 'STOPPED'}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${
                  snapshot.readStatus === 'RESULT READ'
                    ? 'border-[#38bdf8]/70 bg-[#182132] text-[#f4f5f7]'
                    : snapshot.readStatus === 'UNREADABLE' ||
                        snapshot.readStatus === 'NO RESULT'
                      ? 'border-[#7f1d2e] bg-[#261015] text-[#fda4af]'
                      : 'border-[#3d2129] bg-[#1b1216] text-[#b8a3aa]'
                }`}
              >
                {snapshot.readStatus}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#a698a0]">
              Shows <strong className="text-[#f4f5f7]">ONLY</strong> colour
              names on the floating overlay (never multiplier numbers). Tapping{' '}
              <strong className="text-[#f4f5f7]">START</strong> on the Android
              overlay never opens{' '}
              <span className="font-mono-num text-[#d8c4cb]">MainActivity</span>
              .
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
              <span>START</span>
            </button>

            <button
              type="button"
              onClick={handleStopScanning}
              disabled={!snapshot.scannerActive}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#7f1d2e] bg-[#231015] px-3.5 text-xs font-bold text-[#fda4af] transition-colors hover:bg-[#3a1620] disabled:opacity-45"
            >
              <StopCircle className="h-4 w-4 shrink-0" />
              <span>STOP</span>
            </button>

            <button
              type="button"
              onClick={openRegionPicker}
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

        {/* Colour tier key */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-md border border-[#38bdf8]/70 bg-[#0b2433] px-2.5 py-0.5 font-semibold text-[#38bdf8]">
            LIGHT BLUE (&lt; 2.00x)
          </span>
          <span className="rounded-md border border-[#a855f7]/70 bg-[#241138] px-2.5 py-0.5 font-semibold text-[#c084fc]">
            PURPLE (2.00x – 9.99x)
          </span>
          <span className="rounded-md border border-[#ec4899]/70 bg-[#340f24] px-2.5 py-0.5 font-semibold text-[#f472b6]">
            PINK (10.00x+)
          </span>
        </div>

        {showRegionControls && (
          <div className="mt-4 rounded-xl border border-[#381c24] bg-[#0a0709] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#f4f5f7]">
                Recent Multiplier History Scan Area
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetRegion}
                  className="rounded-lg border border-[#3d2128] px-2.5 py-1 text-[11px] text-[#d6c2c8] hover:border-[#ff2244] hover:text-white"
                >
                  Reset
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
              />
            </div>
          </div>
        )}

        {!showRegionControls && (
          <video ref={videoRef} muted playsInline className="hidden" />
        )}

        {statusMessage && (
          <p className="mt-3 text-xs text-[#cfb9c0]">{statusMessage}</p>
        )}
      </section>
      )}

      {/* Draggable Colour Analysis Overlay (displays ONLY colour names — NEVER numbers) */}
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
          aria-label="Colour Analysis floating overlay"
          className="neon-red-ring fixed left-0 top-0 z-50 w-[248px] cursor-grab select-none touch-none rounded-[18px] border-[1.5px] border-[#ff2244] bg-gradient-to-br from-[#180a0f] via-[#0b0709] to-[#12080c] p-3 shadow-2xl transition-[opacity,transform] duration-150 ease-out active:cursor-grabbing"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[11px] font-bold tracking-[0.1em] text-[#ff465b]">
              YONO PANEL
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={openRegionPicker}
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

          {/* SCANNING | RESULT READ status pills */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded-full border px-2 py-0.5 text-[8px] font-bold tracking-wider ${
                snapshot.scannerActive
                  ? 'border-[#22c55e] bg-[#0b2a17] text-[#4ade80]'
                  : 'border-[#4d2731] bg-[#211216] text-[#d4c2c8]'
              }`}
            >
              {snapshot.scannerActive ? '● SCANNING' : '○ STOPPED'}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[8px] font-bold tracking-wider ${
                snapshot.readStatus === 'RESULT READ'
                  ? 'border-[#38bdf8] bg-[#182132] text-[#f4f5f7]'
                  : snapshot.readStatus === 'UNREADABLE' ||
                      snapshot.readStatus === 'NO RESULT'
                    ? 'border-[#7f1d2e] bg-[#261015] text-[#fda4af]'
                    : 'border-[#3d2129] bg-[#1b1216] text-[#b8a3aa]'
              }`}
            >
              {snapshot.readStatus}
            </span>
          </div>

          {/* Large Premium Colour Name (ONLY colour name — NEVER multiplier numbers) */}
          <div
            className={`mt-2.5 flex min-h-[68px] items-center justify-center rounded-xl border-[1.5px] px-2 py-3 ${
              snapshot.lastColour
                ? `${snapshot.lastColour.bgClass} ${snapshot.lastColour.borderClass}`
                : 'border-[#3d2129] bg-[#140d11]'
            }`}
          >
            <span
              className={`font-display text-center text-[26px] font-extrabold leading-none tracking-[0.06em] ${
                snapshot.lastColour
                  ? snapshot.lastColour.colorClass
                  : 'text-[#9a888f]'
              }`}
            >
              {snapshot.lastColour ? snapshot.lastColour.colourName : '—'}
            </span>
          </div>

          {/* Factual Historical Follow-Up Colour (oldest -> newest analysis, NEVER a prediction) */}
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[8px] font-bold tracking-[0.04em] text-[#9a888f]">
              MOST SEEN AFTER (HISTORY)
            </span>
            {snapshot.followUpColour ? (
              <span
                className={`rounded-md border px-2 py-0.5 text-[9px] font-bold tracking-wider ${snapshot.followUpColour.bgClass} ${snapshot.followUpColour.borderClass} ${snapshot.followUpColour.colorClass}`}
              >
                {snapshot.followUpColour.colourName}
              </span>
            ) : (
              <span className="rounded-md border border-[#3d2129] bg-[#140d11] px-2 py-0.5 text-[9px] font-bold tracking-wider text-[#9a888f]">
                {snapshot.followUpIsTie ? 'TIED' : 'NO DATA'}
              </span>
            )}
          </div>

          {/* Recent Colour History Chips (ONLY colour names) */}
          {snapshot.recentColours.length === 0 ? (
            <p className="mt-2 text-center text-[9px] text-[#8a767e]">
              Awaiting verified OCR result
            </p>
          ) : (
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {snapshot.recentColours.map((chip) => (
                <span
                  key={chip.id}
                  className={`shrink-0 rounded-md border px-2 py-1 text-[9px] font-bold tracking-wide ${chip.bgClass} ${chip.borderClass} ${chip.colorClass}`}
                >
                  {chip.colourName}
                </span>
              ))}
            </div>
          )}

          {snapshot.ocrError && (
            <p className="mt-1.5 line-clamp-2 text-center text-[9px] text-[#fda4af]">
              {snapshot.ocrError}
            </p>
          )}

          {/* START / STOP real actions */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => void handleStartScanning()}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-[10px] bg-[#e11d38] px-2 text-[11px] font-bold text-white transition-colors hover:bg-[#ff2244]"
            >
              <ScanLine className="h-3 w-3 shrink-0" />
              <span>START</span>
            </button>
            <button
              type="button"
              onClick={handleStopScanning}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-[10px] border border-[#7f1d2e] bg-[#231015] px-2 text-[11px] font-bold text-[#ffd1d8] transition-colors hover:bg-[#3a1620]"
            >
              <Square className="h-2.5 w-2.5 shrink-0" />
              <span>STOP</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenAnalyzer}
            className="mt-1.5 w-full text-center text-[8px] text-[#7d6a71] hover:text-[#f4f5f7]"
          >
            Historical colour only · Not a prediction
          </button>
        </div>
      )}
    </>
  );
}
