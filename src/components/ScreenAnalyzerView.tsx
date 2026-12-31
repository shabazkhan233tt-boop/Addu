import {
  Camera,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Plus,
  RefreshCw,
  ScanLine,
  StopCircle,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  analyzeImageForMultipliers,
  type DetectedMultiplier,
  getMultiplierTier,
  type ObservedMultiplierEntry,
  type OcrScanResult,
  type ScanPreprocessMode,
  type ScanProgress,
} from '../lib/ocrAnalyzer';
import {FourMultiplierAnalysis} from './FourMultiplierAnalysis';

const HISTORY_STORAGE_KEY = 'aviator_ai_lab_ocr_history_v1';

interface SelectedInspection {
  value: number;
  label: string;
  source: 'screenshot' | 'screen-capture';
  confidence: number | null;
  observedAt: number;
  detectionId?: string;
  historyEntryId?: string;
}

function loadObservedHistory(): ObservedMultiplierEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is ObservedMultiplierEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.id === 'string' &&
        typeof entry.value === 'number' &&
        Number.isFinite(entry.value) &&
        entry.value >= 1 &&
        entry.value <= 10000
    );
  } catch {
    return [];
  }
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ScreenAnalyzerView() {
  const [history, setHistory] = useState<ObservedMultiplierEntry[]>(() =>
    loadObservedHistory()
  );
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageSourceKind, setImageSourceKind] = useState<
    'screenshot' | 'screen-capture'
  >('screenshot');
  const [imageName, setImageName] = useState<string>('');
  const [scanMode, setScanMode] = useState<ScanPreprocessMode>('auto');
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress>({
    stage: '',
    progress: 0,
  });
  const [scanResult, setScanResult] = useState<OcrScanResult | null>(null);
  const [scanError, setScanError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [showRawText, setShowRawText] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const [selected, setSelected] = useState<SelectedInspection | null>(null);

  // Screen capture stream state
  const [isCapturing, setIsCapturing] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // Ignore storage quota issues
    }
  }, [history]);

  const stopScreenCapture = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCapturing(false);
  }, []);

  useEffect(() => {
    return () => {
      stopScreenCapture();
    };
  }, [stopScreenCapture]);

  const runOcr = useCallback(
    async (
      src: string,
      sourceKind: 'screenshot' | 'screen-capture',
      mode: ScanPreprocessMode
    ) => {
      setIsScanning(true);
      setScanError('');
      setStatusNotice('');
      setScanProgress({stage: 'Preparing image for OCR', progress: 0.05});

      try {
        const result = await analyzeImageForMultipliers(
          src,
          mode,
          (update) => setScanProgress(update)
        );
        setScanResult(result);

        if (result.detections.length > 0) {
          const first = result.detections[0];
          setSelected({
            value: first.value,
            label: first.rawText,
            source: sourceKind,
            confidence: first.confidence,
            observedAt: result.scannedAt,
            detectionId: first.id,
          });
          setStatusNotice(
            `Detected ${result.detections.length} visible multiplier${
              result.detections.length === 1 ? '' : 's'
            }. Tap any card to inspect statistics or save to history.`
          );
        } else {
          setSelected(null);
          setStatusNotice(
            'No visible multipliers ending in "x" were detected. Try High Contrast mode or crop closer to the multiplier row.'
          );
        }
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'OCR analysis failed. Please try another screenshot.'
        );
      } finally {
        setIsScanning(false);
      }
    },
    []
  );

  // Register Android WebView native MediaProjection bridge callbacks
  useEffect(() => {
    window.__onAndroidScreenCaptureFrame = (dataUrl: string) => {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
      setImageSrc(dataUrl);
      setImageSourceKind('screen-capture');
      setImageName('Android captured frame');
      void runOcr(dataUrl, 'screen-capture', scanMode);
    };

    window.__onAndroidScreenCaptureStatus = (
      status: string,
      message?: string
    ) => {
      if (status === 'denied' || status === 'empty') {
        setScanError('');
        setStatusNotice(
          message ||
            'No multipliers were extracted. Never generating fake results.'
        );
      } else if (status === 'error') {
        setScanError(
          message || 'Android screen capture or OCR failed on this device.'
        );
      } else if (status === 'granted' || status === 'capturing') {
        setScanError('');
        setStatusNotice(
          message || 'Permission granted — reading visible frame with ML Kit OCR.'
        );
      } else if (status === 'success') {
        setScanError('');
        setStatusNotice(message || 'Verified OCR multipliers saved locally.');
        try {
          const nativeJson =
            window.AviatorAndroidBridge?.getObservedHistoryJson?.();
          if (nativeJson) {
            const parsed = JSON.parse(nativeJson);
            if (Array.isArray(parsed)) {
              const normalized: ObservedMultiplierEntry[] = parsed
                .filter(
                  (item) =>
                    typeof item?.value === 'number' &&
                    Number.isFinite(item.value) &&
                    item.value >= 1 &&
                    item.value <= 10000
                )
                .map((item) => ({
                  id: String(item.id || `obs-${Date.now()}`),
                  value: item.value,
                  confidence: null,
                  source:
                    item.source === 'media-projection'
                      ? 'screen-capture'
                      : 'screenshot',
                  observedAt: Number(item.observedAt) || Date.now(),
                }));
              setHistory(normalized);
            }
          }
        } catch {
          // Ignore malformed bridge JSON
        }
      }
    };

    return () => {
      delete window.__onAndroidScreenCaptureFrame;
      delete window.__onAndroidScreenCaptureStatus;
    };
  }, [runOcr, scanMode]);

  const handleLoadFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setScanError('Please select a valid image screenshot (PNG, JPG, WebP).');
      return;
    }
    stopScreenCapture();
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
        setImageSourceKind('screenshot');
        setImageName(file.name);
        setScanResult(null);
        setSelected(null);
        void runOcr(reader.result, 'screenshot', scanMode);
      }
    };
    reader.onerror = () => {
      setScanError('Could not read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleLoadFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleLoadFile(file);
    }
  };

  const handleStartAnalyzer = async () => {
    setScanError('');
    setStatusNotice('');

    // 1. Native Android APK MediaProjection bridge when running inside the upgraded APK
    if (typeof window.AviatorAndroidBridge?.requestScreenCapture === 'function') {
      setStatusNotice('Opening Android screen capture permission prompt...');
      window.AviatorAndroidBridge.requestScreenCapture();
      return;
    }

    // 2. Browser Screen Capture API (desktop Chrome/Edge/Firefox and supported Android browsers)
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getDisplayMedia === 'function'
    ) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {frameRate: {ideal: 10, max: 15}},
          audio: false,
        });
        streamRef.current = stream;
        setIsCapturing(true);

        const [track] = stream.getVideoTracks();
        if (track) {
          track.addEventListener('ended', () => {
            stopScreenCapture();
          });
        }

        // Bind stream on next paint once video element mounts
        window.requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
        });
        setStatusNotice(
          'Screen capture active. Press "Capture & Analyze Frame" when multipliers are visible.'
        );
        return;
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'AbortError') {
          setStatusNotice(
            'Screen capture permission was declined. Select a screenshot from your gallery to run OCR.'
          );
          return;
        }
        setStatusNotice(
          'Screen capture is unavailable in this browser. Opening gallery screenshot selector instead.'
        );
        fileInputRef.current?.click();
        return;
      }
    }

    // 3. Fallback for browsers without screen capture (e.g. mobile Safari / restricted WebView)
    setStatusNotice(
      'This browser does not support screen capture directly. Choose a screenshot from your gallery to analyze visible multipliers.'
    );
    fileInputRef.current?.click();
  };

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setScanError(
        'Screen video frame is not ready yet. Wait a second and try again.'
      );
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setScanError('Could not capture frame from screen stream.');
      return;
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    setImageSrc(dataUrl);
    setImageSourceKind('screen-capture');
    setImageName('Captured screen frame');
    setScanResult(null);
    setSelected(null);
    stopScreenCapture();
    void runOcr(dataUrl, 'screen-capture', scanMode);
  };

  const handleSelectDetection = (det: DetectedMultiplier) => {
    setSelected({
      value: det.value,
      label: det.rawText,
      source: imageSourceKind,
      confidence: det.confidence,
      observedAt: scanResult?.scannedAt ?? Date.now(),
      detectionId: det.id,
    });
  };

  const handleSaveSingle = (det: {
    value: number;
    confidence: number | null;
    source: 'screenshot' | 'screen-capture';
    observedAt: number;
  }) => {
    const entry: ObservedMultiplierEntry = {
      id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      value: det.value,
      confidence: det.confidence,
      source: det.source,
      observedAt: det.observedAt,
    };
    setHistory((prev) => [entry, ...prev]);
    window.AviatorAndroidBridge?.saveVerifiedMultipliersJson?.(
      JSON.stringify([det.value])
    );
    setStatusNotice(`Saved ${det.value.toFixed(2)}x to observed history.`);
  };

  const handleSaveAllDetected = () => {
    if (!scanResult || scanResult.detections.length === 0) return;
    const now = Date.now();
    const newEntries: ObservedMultiplierEntry[] = scanResult.detections.map(
      (det, idx) => ({
        id: `obs-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        value: det.value,
        confidence: det.confidence,
        source: imageSourceKind,
        observedAt: now,
      })
    );
    setHistory((prev) => [...newEntries, ...prev]);
    window.AviatorAndroidBridge?.saveVerifiedMultipliersJson?.(
      JSON.stringify(newEntries.map((e) => e.value))
    );
    setConfirmClear(false);
    setStatusNotice(
      `Added ${newEntries.length} observed multiplier${
        newEntries.length === 1 ? '' : 's'
      } to history dashboard.`
    );
  };

  const handleRemoveHistoryEntry = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    if (selected?.historyEntryId === id) {
      setSelected(null);
    }
  };

  const handleClearHistory = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setHistory([]);
    window.AviatorAndroidBridge?.clearObservedHistory?.();
    setConfirmClear(false);
    if (selected?.historyEntryId) {
      setSelected(null);
    }
    setStatusNotice('Observed multiplier history cleared.');
  };

  // Aggregate dashboard metrics from observed OCR history only
  const dashboardStats = useMemo(() => {
    if (history.length === 0) {
      return {
        count: 0,
        avg: null as number | null,
        high: null as number | null,
        low: null as number | null,
      };
    }
    let sum = 0;
    let high = history[0].value;
    let low = history[0].value;
    for (const item of history) {
      sum += item.value;
      if (item.value > high) high = item.value;
      if (item.value < low) low = item.value;
    }
    return {
      count: history.length,
      avg: sum / history.length,
      high,
      low,
    };
  }, [history]);

  // Historical comparison stats for the currently tapped multiplier
  const selectedStats = useMemo(() => {
    if (!selected) return null;
    const total = history.length;
    if (total === 0) {
      return {
        exactCount: 0,
        exactPct: 0,
        bandLabel: '',
        bandCount: 0,
        bandPct: 0,
        percentile: null as number | null,
        deltaFromAvg: null as number | null,
        sampleCount: 0,
      };
    }

    const v = selected.value;
    const exactCount = history.filter(
      (item) => Math.abs(item.value - v) < 0.005
    ).length;

    const bandDef =
      v < 2
        ? {label: '1.00–1.99x', match: (x: number) => x < 2}
        : v < 5
          ? {label: '2.00–4.99x', match: (x: number) => x >= 2 && x < 5}
          : v < 10
            ? {label: '5.00–9.99x', match: (x: number) => x >= 5 && x < 10}
            : {label: '10.00x+', match: (x: number) => x >= 10};

    const bandCount = history.filter((item) => bandDef.match(item.value)).length;
    const lessOrEqualCount = history.filter((item) => item.value <= v).length;
    const avg = dashboardStats.avg ?? v;

    return {
      exactCount,
      exactPct: (exactCount / total) * 100,
      bandLabel: bandDef.label,
      bandCount,
      bandPct: (bandCount / total) * 100,
      percentile: (lessOrEqualCount / total) * 100,
      deltaFromAvg: v - avg,
      sampleCount: total,
    };
  }, [selected, history, dashboardStats.avg]);

  const distributionBuckets = useMemo(() => {
    const buckets = [
      {label: '1.00–1.99x', count: 0},
      {label: '2.00–4.99x', count: 0},
      {label: '5.00–9.99x', count: 0},
      {label: '10.00x+', count: 0},
    ];
    for (const item of history) {
      if (item.value < 2) buckets[0].count += 1;
      else if (item.value < 5) buckets[1].count += 1;
      else if (item.value < 10) buckets[2].count += 1;
      else buckets[3].count += 1;
    }
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return buckets.map((b) => ({
      ...b,
      pct: history.length ? (b.count / maxCount) * 100 : 0,
      share: history.length ? (b.count / history.length) * 100 : 0,
    }));
  }, [history]);

  const historyChart = useMemo(() => {
    const chronological = [...history].slice(0, 24).reverse();
    if (chronological.length === 0) {
      return {coords: [], points: '', area: '', maxVal: 5};
    }
    const maxVal = Math.max(5, ...chronological.map((c) => c.value)) * 1.1;
    const width = 560;
    const height = 148;
    const padX = 12;
    const padY = 14;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const coords = chronological.map((item, idx) => {
      const x =
        chronological.length === 1
          ? width / 2
          : padX + (idx / (chronological.length - 1)) * usableW;
      const y =
        height - padY - ((item.value - 1) / Math.max(1, maxVal - 1)) * usableH;
      return {x, y, val: item.value};
    });

    const points = coords
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const area =
      coords.length > 1
        ? `M ${coords[0].x.toFixed(1)},${(height - padY).toFixed(1)} L ${coords
            .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
            .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},${(
            height - padY
          ).toFixed(1)} Z`
        : '';

    return {coords, points, area, maxVal};
  }, [history]);

  return (
    <div className="space-y-6">
      {/* Honest OCR Scope Banner */}
      <div className="rounded-xl border border-[#5e232d] bg-[#1a0d11] px-4 py-3 text-sm leading-relaxed text-[#f7c9d0]">
        <strong className="font-semibold text-[#ffe4e8]">
          OCR historical analysis only:
        </strong>{' '}
        This analyzer extracts only multiplier values visibly printed in your
        screenshot or captured screen frame. It never fabricates live results
        and cannot determine or predict an upcoming crash multiplier.
      </div>

      {/* Primary Action Toolbar */}
      <section className="rounded-2xl border border-[#321b22] bg-[#100b0e] p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight text-[#f4f5f7]">
              Screen Analyzer
            </h2>
            <p className="mt-1 text-sm text-[#a698a0]">
              Capture a screen frame or pick an Aviator screenshot from your
              gallery to run on-device OCR.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={handleStartAnalyzer}
              className="neon-red-btn inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#e11d38] px-5 text-sm font-bold tracking-wide text-white transition-colors hover:bg-[#ff2244] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff2a46]"
            >
              <ScanLine className="h-4 w-4 shrink-0" />
              <span>START ANALYZER</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#49252d] bg-[#1b1115] px-5 text-sm font-medium text-[#f4f5f7] transition-colors hover:border-[#ff2244] hover:text-white"
            >
              <ImagePlus className="h-4 w-4 shrink-0" />
              <span>Select Screenshot</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </div>

        {/* OCR Contrast Mode Controls */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#26161b] pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1.5 text-xs text-[#a698a0]">OCR mode:</span>
            {(
              [
                {id: 'auto', label: 'Auto Dark UI'},
                {id: 'high-contrast', label: 'High Contrast'},
                {id: 'original', label: 'Original'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScanMode(opt.id)}
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
                  scanMode === opt.id
                    ? 'bg-[#ff2244] text-white'
                    : 'bg-[#1a1115] text-[#c7b8c0] hover:bg-[#2a161c] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {imageSrc && !isScanning && (
            <button
              type="button"
              onClick={() => void runOcr(imageSrc, imageSourceKind, scanMode)}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#3f2027] bg-[#1a1115] px-3 text-xs font-medium text-[#f4f5f7] transition-colors hover:border-[#ff2244]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Re-scan</span>
            </button>
          )}
        </div>

        {/* Progress Bar */}
        {isScanning && (
          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#e3c6cc]">
              <span>{scanProgress.stage || 'Scanning screenshot...'}</span>
              <span className="font-mono-num">
                {Math.round(scanProgress.progress * 100)}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#241318]">
              <div
                className="h-full rounded-full bg-[#ff2244] transition-[width] duration-150"
                style={{
                  width: `${Math.max(4, Math.round(scanProgress.progress * 100))}%`,
                }}
              />
            </div>
          </div>
        )}

        {scanError && (
          <p className="mt-4 text-xs text-[#ff6b7c]" role="alert">
            {scanError}
          </p>
        )}

        {statusNotice && !scanError && (
          <p className="mt-4 text-xs text-[#d6c2c8]">{statusNotice}</p>
        )}
      </section>

      {/* Active Screen Capture Feed */}
      {isCapturing && (
        <section className="rounded-2xl border border-[#ff2244]/60 bg-[#100a0d] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Screen Capture Active
              </h3>
              <p className="text-xs text-[#c7b8c0]">
                Position the multiplier view on screen, then capture a frame for
                OCR.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCaptureFrame}
                className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#ff2244] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#ff3b52]"
              >
                <Camera className="h-4 w-4" />
                <span>Capture &amp; Analyze Frame</span>
              </button>
              <button
                type="button"
                onClick={stopScreenCapture}
                className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-[#4a262f] bg-[#1a1014] px-4 text-xs font-medium text-[#e6d6da] hover:border-[#ff2244]"
              >
                <StopCircle className="h-4 w-4" />
                <span>Stop</span>
              </button>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border border-[#341c23] bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="max-h-[380px] w-full object-contain"
            />
          </div>
        </section>
      )}

      {/* Main Split: Screenshot Preview + Detected Multipliers / Inspector */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Screenshot & Bounding-Box Stage */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-2xl border bg-[#0f0a0d] p-5 transition-colors lg:col-span-7 ${
            isDragging ? 'border-[#ff2244]' : 'border-[#2f1a20]'
          }`}
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
              Screenshot Preview
            </h3>
            <span className="truncate text-xs text-[#a698a0]">
              {imageName
                ? `${imageName} · ${imageSourceKind === 'screen-capture' ? 'Screen frame' : 'Gallery'}`
                : 'No image loaded'}
            </span>
          </div>

          {!imageSrc ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[260px] w-full flex-col items-center justify-center rounded-xl border border-dashed border-[#49252d] bg-[#140d10] px-6 text-center transition-colors hover:border-[#ff2244]"
            >
              <ImagePlus className="h-9 w-9 text-[#ff3b52]" />
              <span className="mt-3 text-sm font-medium text-[#f4f5f7]">
                Select or drop an Aviator screenshot
              </span>
              <span className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#a698a0]">
                PNG, JPG, or WebP screenshots are scanned locally in your
                browser. Images are never uploaded to external servers.
              </span>
            </button>
          ) : (
            <div className="space-y-3">
              <div className="relative overflow-hidden rounded-xl border border-[#2d1a20] bg-[#070608]">
                <img
                  src={imageSrc}
                  alt="Uploaded screenshot for OCR multiplier detection"
                  className="block max-h-[460px] w-full object-contain"
                />
                {scanResult && scanResult.detections.length > 0 && (
                  <div className="pointer-events-none absolute inset-0">
                    {scanResult.detections.map((det) => {
                      const isActive = selected?.detectionId === det.id;
                      const left = `${Math.max(0, det.bbox.x0 * 100)}%`;
                      const top = `${Math.max(0, det.bbox.y0 * 100)}%`;
                      const width = `${Math.max(2, (det.bbox.x1 - det.bbox.x0) * 100)}%`;
                      const height = `${Math.max(2, (det.bbox.y1 - det.bbox.y0) * 100)}%`;
                      return (
                        <button
                          key={det.id}
                          type="button"
                          onClick={() => handleSelectDetection(det)}
                          aria-label={`Inspect detected multiplier ${det.value.toFixed(2)}x`}
                          style={{left, top, width, height}}
                          className={`pointer-events-auto absolute rounded border transition-all ${
                            isActive
                              ? 'neon-red-ring border-[#ff2244] bg-[#ff2244]/25'
                              : 'border-[#ff3b52]/70 bg-[#ff3b52]/10 hover:bg-[#ff2244]/25'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {scanResult && (
                <div className="border-t border-[#24151a] pt-3">
                  <button
                    type="button"
                    onClick={() => setShowRawText((v) => !v)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-medium text-[#c9b7be] hover:text-white"
                  >
                    {showRawText ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    <span>View raw OCR text</span>
                  </button>
                  {showRawText && (
                    <pre className="font-mono-num mt-2 max-h-36 overflow-auto rounded-lg border border-[#2a181e] bg-[#0a0709] p-3 text-xs leading-relaxed text-[#cbbcc2]">
                      {scanResult.rawText || '(No text recognized)'}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Detected Multipliers Cards + Tapped Multiplier Inspector */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-2xl border border-[#2f1a20] bg-[#100b0e] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                  Detected Multipliers
                </h3>
                <p className="text-xs text-[#a698a0]">
                  {scanResult
                    ? `${scanResult.detections.length} visible value${
                        scanResult.detections.length === 1 ? '' : 's'
                      } · Tap to inspect`
                    : 'Run OCR on a screenshot to populate'}
                </p>
              </div>
              {scanResult && scanResult.detections.length > 0 && (
                <button
                  type="button"
                  onClick={handleSaveAllDetected}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e11d38] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#ff2244]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add All</span>
                </button>
              )}
            </div>

            {!scanResult ? (
              <p className="mt-4 text-sm text-[#8e8087]">
                No scan completed yet.
              </p>
            ) : scanResult.detections.length === 0 ? (
              <p className="mt-4 text-sm leading-relaxed text-[#b9a7af]">
                No multiplier values matching the format &ldquo;1.75x&rdquo;
                were detected in this image. Try switching OCR mode to High
                Contrast or selecting a sharper screenshot.
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2">
                {scanResult.detections.map((det) => {
                  const tier = getMultiplierTier(det.value);
                  const isActive = selected?.detectionId === det.id;
                  return (
                    <button
                      key={det.id}
                      type="button"
                      onClick={() => handleSelectDetection(det)}
                      className={`flex min-h-[68px] flex-col items-start justify-between rounded-xl border p-3 text-left transition-all ${
                        isActive
                          ? 'neon-red-ring border-[#ff2244] bg-[#2a0c13]'
                          : `${tier.borderClass} ${tier.bgClass} hover:border-[#ff3b52]`
                      }`}
                    >
                      <span
                        className={`font-mono-num text-lg font-bold ${tier.colorClass}`}
                      >
                        {det.value.toFixed(2)}x
                      </span>
                      <span className="mt-1 text-[11px] text-[#baaab1]">
                        {tier.label} · {det.confidence}% OCR
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Selected Multiplier Value & Historical Statistics Card */}
          <section className="rounded-2xl border border-[#3b1b24] bg-[#130a0e] p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                Selected Multiplier Details
              </h3>
              <span className="text-xs text-[#a698a0]">Historical only</span>
            </div>

            {!selected || !selectedStats ? (
              <p className="mt-4 text-sm text-[#8e8087]">
                Tap any detected multiplier card or history entry to compare its
                value against your saved observed history.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#2a151c] pb-4">
                  <div>
                    <div className="font-mono-num text-4xl font-bold text-[#ff3b52]">
                      {selected.value.toFixed(2)}x
                    </div>
                    <p className="mt-1 text-xs text-[#b5a3aa]">
                      {selected.source === 'screen-capture'
                        ? 'Screen frame'
                        : 'Screenshot OCR'}
                      {selected.confidence !== null
                        ? ` · ${selected.confidence}% confidence`
                        : ''}
                      {' · '}
                      {formatTime(selected.observedAt)}
                    </p>
                  </div>
                  {selected.detectionId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSaveSingle({
                          value: selected.value,
                          confidence: selected.confidence,
                          source: selected.source,
                          observedAt: selected.observedAt,
                        })
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#ff2244]/60 bg-[#250e15] px-3 text-xs font-medium text-[#ffdee3] transition-colors hover:bg-[#ff2244] hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Save</span>
                    </button>
                  )}
                </div>

                {selectedStats.sampleCount === 0 ? (
                  <p className="text-xs leading-relaxed text-[#b9a7af]">
                    Your observed history dashboard is empty. Save detected
                    multipliers to see exact frequency, percentile rank, and
                    comparison to the observed average.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                    <div>
                      <span className="text-[#a698a0]">Exact occurrences</span>
                      <div className="font-mono-num mt-0.5 text-base font-semibold text-white">
                        {selectedStats.exactCount}{' '}
                        <span className="text-xs font-normal text-[#a698a0]">
                          ({selectedStats.exactPct.toFixed(0)}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="text-[#a698a0]">
                        {selectedStats.bandLabel} band
                      </span>
                      <div className="font-mono-num mt-0.5 text-base font-semibold text-white">
                        {selectedStats.bandCount}{' '}
                        <span className="text-xs font-normal text-[#a698a0]">
                          ({selectedStats.bandPct.toFixed(0)}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="text-[#a698a0]">
                        Observed percentile
                      </span>
                      <div className="font-mono-num mt-0.5 text-base font-semibold text-white">
                        {selectedStats.percentile?.toFixed(0)}th
                      </div>
                    </div>
                    <div>
                      <span className="text-[#a698a0]">Vs observed avg</span>
                      <div className="font-mono-num mt-0.5 text-base font-semibold text-white">
                        {(selectedStats.deltaFromAvg ?? 0) >= 0 ? '+' : ''}
                        {(selectedStats.deltaFromAvg ?? 0).toFixed(2)}x
                      </div>
                    </div>
                  </div>
                )}

                <p className="text-xs leading-relaxed text-[#a698a0]">
                  These figures summarize past values saved locally only and
                  cannot predict the next multiplier.
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Four Multiplier Analysis */}
      <FourMultiplierAnalysis
        selectedValue={selected?.value ?? null}
        sourceLabel={
          selected
            ? selected.label
              ? `${selected.source === 'screen-capture' ? 'Screen frame' : 'Screenshot OCR'} (${selected.label})`
              : selected.source === 'screen-capture'
                ? 'Screen frame'
                : 'Screenshot OCR'
            : 'No multiplier selected'
        }
        observedHistory={history}
        screenshotSequence={scanResult?.detections.map((d) => d.value) ?? []}
        onSelectCustomValue={(value, label) => {
          setSelected({
            value,
            label,
            source: 'screenshot',
            confidence: null,
            observedAt: Date.now(),
          });
        }}
      />

      {/* Multiplier History Dashboard */}
      <section className="rounded-2xl border border-[#321b22] bg-[#100b0e] p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight text-[#f4f5f7]">
              Multiplier History Dashboard
            </h2>
            <p className="mt-1 text-xs text-[#a698a0]">
              Observed OCR multipliers saved on this device · Independent from
              the random simulator
            </p>
          </div>
          {history.length > 0 && (
            <div className="flex items-center gap-2">
              {confirmClear && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[40px] rounded-lg px-3 text-xs font-medium text-[#b9a7af] hover:text-white"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={handleClearHistory}
                className={`inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 text-xs font-semibold transition-colors ${
                  confirmClear
                    ? 'border-[#ff2244] bg-[#ff2244] text-white'
                    : 'border-[#4a262f] bg-[#1b1014] text-[#e8cfd5] hover:border-[#ff2244] hover:text-white'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {confirmClear ? 'Confirm Clear History' : 'Clear History'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Summary Stats Row */}
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-[#2a171d] bg-[#150e11] p-4">
            <div className="text-xs text-[#a698a0]">Observed</div>
            <div className="font-mono-num mt-1 text-2xl font-bold text-[#f4f5f7]">
              {dashboardStats.count}
            </div>
          </div>
          <div className="rounded-xl border border-[#2a171d] bg-[#150e11] p-4">
            <div className="text-xs text-[#a698a0]">Average</div>
            <div className="font-mono-num mt-1 text-2xl font-bold text-[#f4f5f7]">
              {dashboardStats.avg === null
                ? '—'
                : `${dashboardStats.avg.toFixed(2)}x`}
            </div>
          </div>
          <div className="rounded-xl border border-[#4c1d26] bg-[#1b0c11] p-4">
            <div className="text-xs text-[#cbaeb5]">Highest Observed</div>
            <div className="font-mono-num mt-1 text-2xl font-bold text-[#ff3b52]">
              {dashboardStats.high === null
                ? '—'
                : `${dashboardStats.high.toFixed(2)}x`}
            </div>
          </div>
          <div className="rounded-xl border border-[#2a171d] bg-[#150e11] p-4">
            <div className="text-xs text-[#a698a0]">Lowest Observed</div>
            <div className="font-mono-num mt-1 text-2xl font-bold text-[#f4f5f7]">
              {dashboardStats.low === null
                ? '—'
                : `${dashboardStats.low.toFixed(2)}x`}
            </div>
          </div>
        </div>

        {/* Chart & Band Distribution */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <div className="mb-2 flex items-center justify-between text-xs text-[#a698a0]">
              <span>Observed sequence (latest 24)</span>
              <span className="font-mono-num">
                Scale max {historyChart.maxVal.toFixed(1)}x
              </span>
            </div>
            <div className="h-[148px] w-full overflow-hidden rounded-xl border border-[#26161b] bg-[#0a0709]">
              {history.length === 0 ? (
                <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[#84757c]">
                  Save OCR-detected multipliers from screenshots to visualize
                  historical observations
                </div>
              ) : (
                <svg
                  viewBox="0 0 560 148"
                  className="h-full w-full"
                  preserveAspectRatio="none"
                  aria-label="Observed multiplier history chart"
                >
                  <defs>
                    <linearGradient
                      id="ocrAreaGrad"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#ff2244" stopOpacity="0.34" />
                      <stop
                        offset="100%"
                        stopColor="#ff2244"
                        stopOpacity="0.02"
                      />
                    </linearGradient>
                  </defs>
                  {[0.25, 0.5, 0.75].map((r) => (
                    <line
                      key={r}
                      x1="12"
                      x2="548"
                      y1={14 + r * 120}
                      y2={14 + r * 120}
                      stroke="#24161b"
                      strokeWidth="1"
                    />
                  ))}
                  {historyChart.area && (
                    <path d={historyChart.area} fill="url(#ocrAreaGrad)" />
                  )}
                  {historyChart.coords.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#ff2244"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={historyChart.points}
                    />
                  )}
                  {historyChart.coords.map((pt, i) => (
                    <circle
                      key={i}
                      cx={pt.x}
                      cy={pt.y}
                      r={i === historyChart.coords.length - 1 ? 4.5 : 3}
                      fill={
                        i === historyChart.coords.length - 1
                          ? '#fff1f2'
                          : '#ff2244'
                      }
                    />
                  ))}
                </svg>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="mb-3 text-xs text-[#a698a0]">
              Historical range breakdown
            </div>
            <div className="space-y-3">
              {distributionBuckets.map((bucket) => (
                <div
                  key={bucket.label}
                  className="grid grid-cols-[88px_1fr_64px] items-center gap-3 text-xs"
                >
                  <span className="font-mono-num text-[#d5c5cb]">
                    {bucket.label}
                  </span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-[#211317]">
                    <div
                      className="h-full rounded-full bg-[#ff2244] transition-[width] duration-200"
                      style={{width: `${bucket.pct}%`}}
                    />
                  </div>
                  <span className="font-mono-num text-right text-[#a698a0]">
                    {bucket.count} ({bucket.share.toFixed(0)}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Saved Observed Multiplier Entries */}
        <div className="mt-6 border-t border-[#26161b] pt-5">
          <div className="mb-3 text-xs text-[#a698a0]">
            Observed entries ({history.length}) · Tap any entry to inspect
          </div>
          {history.length === 0 ? (
            <p className="text-sm text-[#8a7c82]">
              No observed multipliers saved yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {history.map((entry) => {
                const isActive = selected?.historyEntryId === entry.id;
                const tier = getMultiplierTier(entry.value);
                return (
                  <div
                    key={entry.id}
                    className={`inline-flex min-h-[42px] items-center overflow-hidden rounded-lg border transition-colors ${
                      isActive
                        ? 'neon-red-ring border-[#ff2244] bg-[#2a0c13]'
                        : `${tier.borderClass} ${tier.bgClass}`
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelected({
                          value: entry.value,
                          label: `${entry.value.toFixed(2)}x`,
                          source: entry.source,
                          confidence: entry.confidence,
                          observedAt: entry.observedAt,
                          historyEntryId: entry.id,
                        })
                      }
                      className={`font-mono-num h-full px-3 text-sm font-semibold ${tier.colorClass}`}
                    >
                      {entry.value.toFixed(2)}x
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveHistoryEntry(entry.id)}
                      aria-label={`Remove ${entry.value.toFixed(2)}x from history`}
                      className="flex h-full w-8 items-center justify-center border-l border-white/10 text-[#a698a0] transition-colors hover:bg-[#3a121b] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
