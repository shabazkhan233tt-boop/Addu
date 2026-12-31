import {Plus, RotateCcw, Trash2, X} from 'lucide-react';
import {type FormEvent, useEffect, useMemo, useState} from 'react';

const STORAGE_KEY = 'aviator_ai_lab_samples_v1';

interface SampleStats {
  count: number;
  avg: number | null;
  low: number | null;
  high: number | null;
  median: number | null;
}

function loadSavedSamples(): number[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is number =>
        typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 10000
    );
  } catch {
    return [];
  }
}

export function SimulatorView() {
  const [values, setValues] = useState<number[]>(() => loadSavedSamples());
  const [currentMult, setCurrentMult] = useState<number | null>(() => {
    const saved = loadSavedSamples();
    return saved.length > 0 ? saved[saved.length - 1] : null;
  });
  const [statusMessage, setStatusMessage] = useState(
    'Ready to generate a demo sample'
  );
  const [manualInput, setManualInput] = useState('');
  const [inputError, setInputError] = useState('');
  const [popKey, setPopKey] = useState(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }, [values]);

  const stats: SampleStats = useMemo(() => {
    if (!values.length) {
      return {count: 0, avg: null, low: null, high: null, median: null};
    }
    const sum = values.reduce((acc, v) => acc + v, 0);
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
    return {
      count: values.length,
      avg: sum / values.length,
      low: sorted[0],
      high: sorted[sorted.length - 1],
      median,
    };
  }, [values]);

  const chartData = useMemo(() => {
    const recent = values.slice(-24);
    if (recent.length === 0) return {points: '', area: '', recent: [], maxVal: 5};
    const maxVal = Math.max(5, ...recent) * 1.1;
    const width = 560;
    const height = 160;
    const padX = 12;
    const padY = 14;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const coords = recent.map((val, idx) => {
      const x =
        recent.length === 1
          ? width / 2
          : padX + (idx / (recent.length - 1)) * usableW;
      const y = height - padY - ((val - 1) / Math.max(1, maxVal - 1)) * usableH;
      return {x, y, val};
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

    return {points, area, coords, recent, maxVal};
  }, [values]);

  const distributionBuckets = useMemo(() => {
    const buckets = [
      {label: '1.00–1.49x', count: 0},
      {label: '1.50–1.99x', count: 0},
      {label: '2.00–3.99x', count: 0},
      {label: '4.00–9.99x', count: 0},
      {label: '10.00x+', count: 0},
    ];
    for (const v of values) {
      if (v < 1.5) buckets[0].count += 1;
      else if (v < 2) buckets[1].count += 1;
      else if (v < 4) buckets[2].count += 1;
      else if (v < 10) buckets[3].count += 1;
      else buckets[4].count += 1;
    }
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return buckets.map((b) => ({
      ...b,
      pct: values.length ? (b.count / maxCount) * 100 : 0,
    }));
  }, [values]);

  const handleGenerate = () => {
    // Matches original formula exactly: simulated educational sample, never connected to any live game.
    const v = Math.max(1, Math.min(25, Math.exp(Math.random() * 1.5)));
    setCurrentMult(v);
    setPopKey((k) => k + 1);
    setStatusMessage('Random demo sample · not a real prediction');
    setInputError('');
    setValues((prev) => [...prev, v]);
  };

  const handleAddManual = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number(manualInput);
    if (!manualInput.trim() || !Number.isFinite(parsed) || parsed < 1 || parsed > 10000) {
      setInputError('Enter a multiplier between 1.00 and 10,000.00.');
      return;
    }
    setInputError('');
    setValues((prev) => [...prev, parsed]);
    setCurrentMult(parsed);
    setPopKey((k) => k + 1);
    setManualInput('');
    setStatusMessage('Manual sample added to local statistics');
  };

  const handleRemoveIndex = (reversedIndex: number) => {
    const actualIndex = values.length - 1 - reversedIndex;
    setValues((prev) => {
      const next = prev.filter((_, i) => i !== actualIndex);
      if (next.length === 0) {
        setCurrentMult(null);
        setStatusMessage('History cleared');
      }
      return next;
    });
  };

  const handleClear = () => {
    setValues([]);
    setCurrentMult(null);
    setInputError('');
    setStatusMessage('History cleared');
  };

  const reversedHistory = useMemo(() => [...values].reverse(), [values]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[#5e4320] bg-[#1b140c] px-4 py-3 text-sm leading-relaxed text-[#f7d9a6]">
        <strong className="font-semibold text-[#ffe6b8]">Demo only:</strong>{' '}
        This app cannot access or predict upcoming Aviator crash results.
        Generated values are simulated examples for offline statistics learning,
        not betting signals.
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Primary Interactive Stage */}
        <section className="flex flex-col justify-between rounded-2xl border border-[#252b38] bg-[#11141b] p-6 lg:col-span-7">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold tracking-tight text-[#f4f5f7]">
                Simulated Multiplier
              </h2>
              <span className="text-xs text-[#98a1b2]">
                Random local sample · Saved offline
              </span>
            </div>

            <div className="mt-6 flex flex-col items-center justify-center py-6 text-center">
              <div
                key={popKey}
                className="font-mono-num animate-mult-pop text-6xl font-bold tracking-tight text-[#ff465b] sm:text-7xl"
              >
                {currentMult === null ? '—' : `${currentMult.toFixed(2)}x`}
              </div>
              <p className="mt-3 text-sm text-[#98a1b2]">{statusMessage}</p>
            </div>

            {/* Descriptive SVG trend plot of saved local samples */}
            <div className="mt-2 border-t border-[#1e2430] pt-5">
              <div className="mb-2 flex items-center justify-between text-xs text-[#98a1b2]">
                <span>Recent local samples (last 24)</span>
                <span className="font-mono-num">
                  Peak scale {chartData.maxVal.toFixed(1)}x
                </span>
              </div>
              <div className="h-[160px] w-full overflow-hidden rounded-xl bg-[#0c0f15]">
                {values.length === 0 ? (
                  <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[#7d8697]">
                    Generate a demo sample or add a past result to plot local
                    history
                  </div>
                ) : (
                  <svg
                    viewBox="0 0 560 160"
                    className="h-full w-full"
                    preserveAspectRatio="none"
                    aria-label="Line chart of recent simulated multipliers"
                  >
                    <defs>
                      <linearGradient id="simAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#e11d38" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#e11d38" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {[0.25, 0.5, 0.75].map((ratio) => (
                      <line
                        key={ratio}
                        x1="12"
                        x2="548"
                        y1={14 + ratio * 132}
                        y2={14 + ratio * 132}
                        stroke="#1f2633"
                        strokeWidth="1"
                      />
                    ))}
                    {chartData.area && (
                      <path d={chartData.area} fill="url(#simAreaGrad)" />
                    )}
                    {chartData.coords && chartData.coords.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#ff3b52"
                        strokeWidth="2.5"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={chartData.points}
                      />
                    )}
                    {chartData.coords?.map((pt, i) => (
                      <circle
                        key={i}
                        cx={pt.x}
                        cy={pt.y}
                        r={i === chartData.coords.length - 1 ? 4.5 : 3}
                        fill={
                          i === chartData.coords.length - 1
                            ? '#fff1f2'
                            : '#ff3b52'
                        }
                        stroke="#e11d38"
                        strokeWidth={i === chartData.coords.length - 1 ? 2 : 0}
                      />
                    ))}
                  </svg>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={handleGenerate}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-[#e11d38] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#ff344d] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff3b52]"
            >
              Generate Demo Sample
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={values.length === 0}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#2f3747] bg-[#171b24] px-5 text-sm font-medium text-[#d7dce5] transition-colors hover:border-[#4b5568] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw className="h-4 w-4 shrink-0" />
              <span>Clear</span>
            </button>
          </div>
        </section>

        {/* Right Control & Stats Deck */}
        <div className="flex flex-col gap-6 lg:col-span-5">
          <section className="rounded-2xl border border-[#252b38] bg-[#11141b] p-6">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold tracking-tight text-[#f4f5f7]">
                Sample Statistics
              </h2>
              <span className="text-xs text-[#98a1b2]">
                Local dataset only
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5">
              <div className="border-b border-[#1f2532] pb-3">
                <div className="text-xs text-[#98a1b2]">Samples</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold text-[#f4f5f7]">
                  {stats.count}
                </div>
              </div>
              <div className="border-b border-[#1f2532] pb-3">
                <div className="text-xs text-[#98a1b2]">Average</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold text-[#f4f5f7]">
                  {stats.avg === null ? '—' : `${stats.avg.toFixed(2)}x`}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#98a1b2]">Lowest</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold text-[#f4f5f7]">
                  {stats.low === null ? '—' : `${stats.low.toFixed(2)}x`}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#98a1b2]">Highest</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold text-[#ff4b60]">
                  {stats.high === null ? '—' : `${stats.high.toFixed(2)}x`}
                </div>
              </div>
            </div>

            <div className="mt-5 border-t border-[#1e2430] pt-4">
              <div className="flex items-center justify-between text-xs text-[#98a1b2]">
                <span>Distribution by range</span>
                <span className="font-mono-num">
                  Median {stats.median === null ? '—' : `${stats.median.toFixed(2)}x`}
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {distributionBuckets.map((bucket) => (
                  <div
                    key={bucket.label}
                    className="grid grid-cols-[88px_1fr_32px] items-center gap-3 text-xs"
                  >
                    <span className="font-mono-num text-[#b5bdc9]">
                      {bucket.label}
                    </span>
                    <div className="h-2 overflow-hidden rounded-full bg-[#1a202c]">
                      <div
                        className="h-full rounded-full bg-[#e11d38] transition-[width] duration-200"
                        style={{width: `${bucket.pct}%`}}
                      />
                    </div>
                    <span className="font-mono-num text-right text-[#98a1b2]">
                      {bucket.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-[#252b38] bg-[#11141b] p-6">
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#f4f5f7]">
              Add a Past Result
            </h2>
            <p className="mt-1 text-xs text-[#98a1b2]">
              Optional manual entry between 1.00 and 10,000.00
            </p>
            <form onSubmit={handleAddManual} className="mt-4 space-y-3">
              <input
                id="manual-multiplier-input"
                type="number"
                min="1"
                max="10000"
                step="0.01"
                value={manualInput}
                onChange={(e) => {
                  setManualInput(e.target.value);
                  if (inputError) setInputError('');
                }}
                placeholder="Example: 1.75"
                className="font-mono-num min-h-[48px] w-full rounded-xl border border-[#2e3545] bg-[#0b0d13] px-4 text-base text-[#f4f5f7] placeholder:text-[#656f82] focus:border-[#e11d38] focus:outline-none"
              />
              {inputError && (
                <p className="text-xs text-[#ff6b7c]" role="alert">
                  {inputError}
                </p>
              )}
              <button
                type="submit"
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#343d50] bg-[#171b24] px-4 text-sm font-medium text-[#f4f5f7] transition-colors hover:border-[#e11d38] hover:text-white"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>Add to Sample History</span>
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* Bottom Row: Local History + Educational Notes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-[#252b38] bg-[#11141b] p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#f4f5f7]">
              Local History
            </h2>
            {values.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium text-[#c2c9d6] transition-colors hover:bg-[#1a1f2b] hover:text-[#ff4b60]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear History</span>
              </button>
            )}
          </div>

          {reversedHistory.length === 0 ? (
            <p className="mt-4 text-sm text-[#8a93a5]">No samples yet</p>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              {reversedHistory.map((val, idx) => (
                <button
                  key={`${values.length - idx}-${val}`}
                  type="button"
                  onClick={() => handleRemoveIndex(idx)}
                  title="Tap to remove this sample"
                  className={`font-mono-num inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold transition-colors ${
                    val >= 4
                      ? 'border-[#7a2330] bg-[#241217] text-[#ff6b7c] hover:border-[#ff465b]'
                      : 'border-[#2c3343] bg-[#171c26] text-[#e8ecf2] hover:border-[#4b5568]'
                  }`}
                >
                  <span>{val.toFixed(2)}x</span>
                  <X className="h-3 w-3 opacity-60" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#252b38] bg-[#11141b] p-6 lg:col-span-5">
          <h2 className="font-display text-lg font-semibold tracking-tight text-[#f4f5f7]">
            How to Read This
          </h2>
          <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#c6ccd6]">
            <li>All generated values are random demo samples.</li>
            <li>Past multipliers do not reveal the next crash point.</li>
            <li>Statistics describe only the values saved in this app.</li>
            <li>No network or live game connection is used.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
