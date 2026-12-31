import {Layers, RotateCcw, ScanLine, Square, X} from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

const OCR_HISTORY_KEY = 'aviator_ai_lab_ocr_history_v1';

interface RealOverlayStats {
  count: number;
  latest: number | null;
  avg: number | null;
  high: number | null;
  low: number | null;
}

function readLocalOcrStats(): RealOverlayStats {
  // Prefer native Android Kotlin ObservedHistoryRepository when inside APK
  if (
    typeof window !== 'undefined' &&
    typeof window.AviatorAndroidBridge?.getObservedStatsJson === 'function'
  ) {
    try {
      const parsed = JSON.parse(
        window.AviatorAndroidBridge.getObservedStatsJson()
      );
      if (parsed && typeof parsed.count === 'number') {
        return {
          count: parsed.count,
          latest:
            typeof parsed.latestValue === 'number' ? parsed.latestValue : null,
          avg: typeof parsed.average === 'number' ? parsed.average : null,
          high: typeof parsed.highest === 'number' ? parsed.highest : null,
          low: typeof parsed.lowest === 'number' ? parsed.lowest : null,
        };
      }
    } catch {
      // Fallback to localStorage below
    }
  }

  try {
    const raw = window.localStorage.getItem(OCR_HISTORY_KEY);
    if (!raw) {
      return {count: 0, latest: null, avg: null, high: null, low: null};
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return {count: 0, latest: null, avg: null, high: null, low: null};
    }
    const vals = parsed
      .map((item) => (typeof item?.value === 'number' ? item.value : NaN))
      .filter((v) => Number.isFinite(v) && v >= 1 && v <= 10000);
    if (vals.length === 0) {
      return {count: 0, latest: null, avg: null, high: null, low: null};
    }
    const sum = vals.reduce((a, b) => a + b, 0);
    return {
      count: vals.length,
      latest: vals[0],
      avg: sum / vals.length,
      high: Math.max(...vals),
      low: Math.min(...vals),
    };
  } catch {
    return {count: 0, latest: null, avg: null, high: null, low: null};
  }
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
  const [stats, setStats] = useState<RealOverlayStats>(() =>
    readLocalOcrStats()
  );
  const [statusMessage, setStatusMessage] = useState('');

  // In-app draggable floating window preview when running in a standard web browser
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewClosing, setPreviewClosing] = useState(false);
  const [position, setPosition] = useState<{x: number; y: number}>({
    x: 20,
    y: 96,
  });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({active: false, startX: 0, startY: 0, originX: 0, originY: 0});

  const refreshStats = useCallback(() => {
    setStats(readLocalOcrStats());
  }, []);

  // Keep overlay synced with native Android Kotlin lifecycle & OCR results
  useEffect(() => {
    window.__onAndroidOverlayState = (granted: boolean, running: boolean) => {
      setHasPermission(Boolean(granted));
      setOverlayRunning(Boolean(running));
      if (running) setWasEverOpened(true);
      refreshStats();
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === OCR_HISTORY_KEY) {
        refreshStats();
      }
    };
    window.addEventListener('storage', handleStorage);
    const poll = window.setInterval(refreshStats, 2000);
    return () => {
      delete window.__onAndroidOverlayState;
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(poll);
    };
  }, [refreshStats]);

  useEffect(() => {
    const updateBounds = () => {
      setPosition((prev) => {
        const cardW = cardRef.current?.offsetWidth ?? 238;
        const cardH = cardRef.current?.offsetHeight ?? 200;
        const maxX = Math.max(12, window.innerWidth - cardW - 12);
        const maxY = Math.max(12, window.innerHeight - cardH - 12);
        return {
          x: Math.min(Math.max(12, prev.x), maxX),
          y: Math.min(Math.max(12, prev.y), maxY),
        };
      });
    };
    window.addEventListener('resize', updateBounds);
    return () => window.removeEventListener('resize', updateBounds);
  }, []);

  const openOverlay = useCallback(
    (isReopen: boolean) => {
      refreshStats();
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

      const cardW = 240;
      if (!isReopen) {
        setPosition({
          x: Math.max(16, window.innerWidth - cardW - 24),
          y: 92,
        });
      }
      setPreviewClosing(false);
      setPreviewVisible(true);
      setOverlayRunning(true);
      setStatusMessage(
        'Browser preview mirrors the native Kotlin overlay. HTML alone cannot float over other Android apps—install the Kotlin APK for system-wide use.'
      );
    },
    [hasPermission, isNativeAndroid, refreshStats]
  );

  const closeOverlay = useCallback(() => {
    if (isNativeAndroid && window.AviatorAndroidBridge?.stopOverlay) {
      window.AviatorAndroidBridge.stopOverlay();
      setOverlayRunning(false);
      setStatusMessage('Overlay service stopped.');
      return;
    }

    setPreviewClosing(true);
    window.setTimeout(() => {
      setPreviewVisible(false);
      setPreviewClosing(false);
      setOverlayRunning(false);
      setStatusMessage('Overlay closed. Tap Reopen Overlay to restore it.');
    }, 150);
  }, [isNativeAndroid]);

  const handleScanFromOverlay = () => {
    if (
      isNativeAndroid &&
      typeof window.AviatorAndroidBridge?.requestScreenCapture === 'function'
    ) {
      window.AviatorAndroidBridge.requestScreenCapture();
      return;
    }
    onOpenAnalyzer();
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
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
    const cardW = cardRef.current?.offsetWidth ?? 240;
    const cardH = cardRef.current?.offsetHeight ?? 200;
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
      <section className="mb-6 rounded-2xl border border-[#3f1c25] bg-[#100a0d] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="font-display text-base font-semibold text-[#f4f5f7] sm:text-lg">
                Android Floating Overlay
              </h2>
              <span className="text-xs text-[#a698a0]">
                {isNativeAndroid
                  ? hasPermission
                    ? overlayRunning
                      ? 'Active over apps'
                      : 'Permission granted'
                    : 'Permission required'
                  : 'Native Kotlin APK · Real OCR stats only'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#a698a0]">
              Native Kotlin{' '}
              <span className="font-mono-num text-[#d8c4cb]">
                FloatingOverlayService
              </span>{' '}
              +{' '}
              <span className="font-mono-num text-[#d8c4cb]">
                ScreenCaptureOcrService
              </span>{' '}
              display only verified on-device OCR results (never fabricated
              values or predictions).
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openOverlay(false)}
              className="neon-red-btn inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#e11d38] px-4 text-xs font-bold tracking-wide text-white transition-colors hover:bg-[#ff2244] active:scale-[0.99] sm:text-sm"
            >
              <Layers className="h-4 w-4 shrink-0" />
              <span>START OVERLAY</span>
            </button>

            {wasEverOpened && !overlayRunning && (
              <button
                type="button"
                onClick={() => openOverlay(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#ff2244]/70 bg-[#230e14] px-4 text-xs font-semibold text-[#ffe4e8] transition-colors hover:bg-[#ff2244] hover:text-white"
              >
                <RotateCcw className="h-4 w-4 shrink-0" />
                <span>Reopen Overlay</span>
              </button>
            )}

            {overlayRunning && (
              <button
                type="button"
                onClick={closeOverlay}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#4a262f] bg-[#1a1014] px-4 text-xs font-medium text-[#f4f5f7] transition-colors hover:border-[#ff2244]"
              >
                <Square className="h-3.5 w-3.5 shrink-0" />
                <span>Stop</span>
              </button>
            )}

            {!isNativeAndroid && (
              <button
                type="button"
                onClick={onOpenAndroidPackage}
                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-[#3d2128] bg-[#160e12] px-3.5 text-xs font-medium text-[#d6c2c8] transition-colors hover:border-[#ff2244] hover:text-white"
              >
                Kotlin Source
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <p className="mt-3 text-xs text-[#cfb9c0]">{statusMessage}</p>
        )}
      </section>

      {/* Draggable In-App Floating Window (mirrors native overlay_floating_card.xml — real OCR stats only) */}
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
          aria-label="Draggable floating overlay preview showing verified OCR statistics"
          className="neon-red-ring fixed left-0 top-0 z-50 w-[240px] cursor-grab select-none touch-none rounded-[18px] border-[1.5px] border-[#ff2244] bg-gradient-to-br from-[#180a0f] via-[#0b0709] to-[#12080c] p-4 shadow-2xl transition-[opacity,transform] duration-150 ease-out active:cursor-grabbing"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[11px] font-bold tracking-[0.1em] text-[#ff465b]">
              AVIATOR AI LAB
            </span>
            <button
              type="button"
              onClick={closeOverlay}
              aria-label="Close floating overlay"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-[#52202a] bg-[#241016] text-[#f4f5f7] transition-colors hover:border-[#ff2244] hover:bg-[#ff2244]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 text-[10px] font-medium tracking-[0.06em] text-[#bfa8af]">
            LATEST VERIFIED OCR
          </div>
          <div className="font-mono-num mt-0.5 text-3xl font-bold text-[#ff2244]">
            {stats.latest === null ? '—' : `${stats.latest.toFixed(2)}x`}
          </div>
          <div className="font-mono-num mt-1 text-[10px] text-[#d4c2c8]">
            Observed: {stats.count} · Avg:{' '}
            {stats.avg === null ? '—' : `${stats.avg.toFixed(2)}x`} · High:{' '}
            {stats.high === null ? '—' : `${stats.high.toFixed(2)}x`}
          </div>
          <div className="mt-0.5 text-[10px] text-[#9e8c92]">
            {stats.count === 0
              ? 'Awaiting verified OCR scan'
              : 'Historical OCR only · Not a prediction'}
          </div>

          <button
            type="button"
            onClick={handleScanFromOverlay}
            className="mt-3 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#e11d38] text-xs font-semibold text-white transition-colors hover:bg-[#ff2244]"
          >
            <ScanLine className="h-3.5 w-3.5" />
            <span>Scan Screen (OCR)</span>
          </button>

          <p className="mt-2 text-center text-[10px] text-[#7c6a70]">
            Drag anywhere · In-app preview
          </p>
        </div>
      )}
    </>
  );
}
