import {BookmarkPlus, RefreshCw, Trash2, X} from 'lucide-react';
import {type FormEvent, useEffect, useMemo, useState} from 'react';
import {
  getMultiplierTier,
  type ObservedMultiplierEntry,
} from '../lib/ocrAnalyzer';

const ANALYSIS_HISTORY_KEY = 'aviator_ai_lab_four_analysis_v1';

export interface DemoScenarioItem {
  id: string;
  title: string;
  value: number;
  category: 'Low Band' | 'Near Selected' | 'Benchmark' | 'High Variance';
  description: string;
}

export interface SavedFourAnalysisRecord {
  id: string;
  selectedValue: number;
  sourceLabel: string;
  mode: 'reference' | 'random-demo';
  scenarios: DemoScenarioItem[];
  observedCountAtSave: number;
  observedAvgAtSave: number | null;
  savedAt: number;
}

interface FourMultiplierAnalysisProps {
  selectedValue: number | null;
  sourceLabel: string;
  observedHistory: ObservedMultiplierEntry[];
  screenshotSequence: number[];
  onSelectCustomValue: (value: number, label: string) => void;
}

function loadSavedAnalyses(): SavedFourAnalysisRecord[] {
  try {
    const raw = window.localStorage.getItem(ANALYSIS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedFourAnalysisRecord =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.selectedValue === 'number' &&
        Number.isFinite(item.selectedValue) &&
        Array.isArray(item.scenarios) &&
        item.scenarios.length === 4
    );
  } catch {
    return [];
  }
}

function buildReferenceScenarios(
  selectedValue: number,
  observedAvg: number | null
): DemoScenarioItem[] {
  const clampMult = (n: number) =>
    Math.round(Math.max(1.0, Math.min(25.0, n)) * 100) / 100;

  const lowRef = clampMult(Math.max(1.05, selectedValue * 0.42));
  const nearRef = clampMult(selectedValue * 0.94);
  const benchRef = clampMult(
    observedAvg !== null ? observedAvg : selectedValue * 1.18
  );
  const highRef = clampMult(Math.max(selectedValue * 1.75, selectedValue + 2.1));

  return [
    {
      id: 'sc-low',
      title: 'Scenario A · Lower Range',
      value: lowRef,
      category: 'Low Band',
      description:
        'Educational reference illustrating an outcome well below the selected multiplier.',
    },
    {
      id: 'sc-near',
      title: 'Scenario B · Near Selected',
      value: nearRef,
      category: 'Near Selected',
      description:
        'Educational reference illustrating a simulated round close in scale to the selected value.',
    },
    {
      id: 'sc-bench',
      title:
        observedAvg !== null
          ? 'Scenario C · Observed Mean'
          : 'Scenario C · Mid Range',
      value: benchRef,
      category: 'Benchmark',
      description:
        observedAvg !== null
          ? 'Illustrative benchmark equal to the average of your locally saved observations.'
          : 'Educational mid-range reference example (no saved observations yet).',
    },
    {
      id: 'sc-high',
      title: 'Scenario D · Upper Range',
      value: highRef,
      category: 'High Variance',
      description:
        'Educational reference illustrating a higher-variance outlier example above the selection.',
    },
  ];
}

function buildRandomDemoScenarios(): DemoScenarioItem[] {
  const randSample = () =>
    Math.round(Math.max(1, Math.min(25, Math.exp(Math.random() * 1.5))) * 100) /
    100;
  const values = [randSample(), randSample(), randSample(), randSample()].sort(
    (a, b) => a - b
  );
  const meta: Array<{
    id: string;
    title: string;
    category: DemoScenarioItem['category'];
    description: string;
  }> = [
    {
      id: 'sc-r1',
      title: 'Demo Example 1',
      category: 'Low Band',
      description:
        'Randomly generated educational sample — not a probability or forecast.',
    },
    {
      id: 'sc-r2',
      title: 'Demo Example 2',
      category: 'Near Selected',
      description:
        'Randomly generated educational sample — independent of past rounds.',
    },
    {
      id: 'sc-r3',
      title: 'Demo Example 3',
      category: 'Benchmark',
      description:
        'Randomly generated educational sample for variance comparison only.',
    },
    {
      id: 'sc-r4',
      title: 'Demo Example 4',
      category: 'High Variance',
      description:
        'Randomly generated educational sample — not derived from live game data.',
    },
  ];

  return meta.map((m, idx) => ({
    ...m,
    value: values[idx],
  }));
}

function tierName(value: number): 'Low' | 'Mid' | 'High' {
  if (value >= 10) return 'High';
  if (value >= 2) return 'Mid';
  return 'Low';
}

function formatSavedTime(ts: number): string {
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

export function FourMultiplierAnalysis({
  selectedValue,
  sourceLabel,
  observedHistory,
  screenshotSequence,
  onSelectCustomValue,
}: FourMultiplierAnalysisProps) {
  const [scenarioMode, setScenarioMode] = useState<'reference' | 'random-demo'>(
    'reference'
  );
  const [randomSeedCounter, setRandomSeedCounter] = useState(0);
  const [customInput, setCustomInput] = useState('');
  const [customError, setCustomError] = useState('');
  const [savedAnalyses, setSavedAnalyses] = useState<SavedFourAnalysisRecord[]>(
    () => loadSavedAnalyses()
  );
  const [saveNotice, setSaveNotice] = useState('');
  const [confirmClearSaved, setConfirmClearSaved] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        ANALYSIS_HISTORY_KEY,
        JSON.stringify(savedAnalyses)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [savedAnalyses]);

  // Combine saved history (oldest->newest) with screenshot sequence when history is empty
  const orderedDataset = useMemo(() => {
    if (observedHistory.length > 0) {
      return [...observedHistory].reverse().map((e) => e.value);
    }
    return screenshotSequence;
  }, [observedHistory, screenshotSequence]);

  const datasetStats = useMemo(() => {
    if (orderedDataset.length === 0) {
      return {
        count: 0,
        avg: null as number | null,
        low: null as number | null,
        high: null as number | null,
      };
    }
    const sum = orderedDataset.reduce((acc, v) => acc + v, 0);
    return {
      count: orderedDataset.length,
      avg: sum / orderedDataset.length,
      low: Math.min(...orderedDataset),
      high: Math.max(...orderedDataset),
    };
  }, [orderedDataset]);

  const scenarios = useMemo(() => {
    if (selectedValue === null) return [];
    if (scenarioMode === 'random-demo') {
      return buildRandomDemoScenarios();
    }
    return buildReferenceScenarios(selectedValue, datasetStats.avg);
    // randomSeedCounter intentionally regenerates demo samples on demand
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedValue, scenarioMode, datasetStats.avg, randomSeedCounter]);

  const selectedMetrics = useMemo(() => {
    if (selectedValue === null || orderedDataset.length === 0) {
      return null;
    }
    const total = orderedDataset.length;
    const exactCount = orderedDataset.filter(
      (v) => Math.abs(v - selectedValue) < 0.005
    ).length;
    const winLow = Math.max(1, selectedValue * 0.8);
    const winHigh = selectedValue * 1.2;
    const nearCount = orderedDataset.filter(
      (v) => v >= winLow && v <= winHigh
    ).length;
    const lessEq = orderedDataset.filter((v) => v <= selectedValue).length;
    const avg = datasetStats.avg ?? selectedValue;

    return {
      total,
      exactCount,
      exactShare: (exactCount / total) * 100,
      nearCount,
      nearShare: (nearCount / total) * 100,
      winLow,
      winHigh,
      percentile: (lessEq / total) * 100,
      deltaFromAvg: selectedValue - avg,
    };
  }, [selectedValue, orderedDataset, datasetStats.avg]);

  const frequencyBuckets = useMemo(() => {
    const defs = [
      {label: '1.00–1.49x', min: 1, max: 1.5},
      {label: '1.50–1.99x', min: 1.5, max: 2},
      {label: '2.00–2.99x', min: 2, max: 3},
      {label: '3.00–4.99x', min: 3, max: 5},
      {label: '5.00–9.99x', min: 5, max: 10},
      {label: '10.00x+', min: 10, max: Infinity},
    ];
    const counts = defs.map((d) => ({
      ...d,
      count: orderedDataset.filter((v) => v >= d.min && v < d.max).length,
    }));
    const maxCount = Math.max(1, ...counts.map((c) => c.count));
    return counts.map((c) => ({
      ...c,
      heightPct: orderedDataset.length ? (c.count / maxCount) * 100 : 0,
      sharePct: orderedDataset.length
        ? (c.count / orderedDataset.length) * 100
        : 0,
      containsSelected:
        selectedValue !== null &&
        selectedValue >= c.min &&
        selectedValue < c.max,
    }));
  }, [orderedDataset, selectedValue]);

  // Real preceding-round pattern analysis from the saved sequence / screenshot strip
  const previousPatterns = useMemo(() => {
    if (selectedValue === null || orderedDataset.length < 2) {
      return {
        tierCounts: {Low: 0, Mid: 0, High: 0},
        totalTransitions: 0,
        recentWindow: [] as number[],
        selectedTier: tierName(selectedValue ?? 1),
        matchingContext: [] as Array<{prev: number; current: number}>,
      };
    }

    const selTier = tierName(selectedValue);
    const tierCounts = {Low: 0, Mid: 0, High: 0};
    const matchingContext: Array<{prev: number; current: number}> = [];

    for (let i = 1; i < orderedDataset.length; i += 1) {
      const current = orderedDataset[i];
      const prev = orderedDataset[i - 1];
      if (tierName(current) === selTier) {
        const pt = tierName(prev);
        tierCounts[pt] += 1;
        matchingContext.push({prev, current});
      }
    }

    // Grab the last occurrence window around selectedValue if present, else last 5 rounds
    let lastIdx = -1;
    for (let i = orderedDataset.length - 1; i >= 0; i -= 1) {
      if (Math.abs(orderedDataset[i] - selectedValue) < 0.005) {
        lastIdx = i;
        break;
      }
    }
    const recentWindow =
      lastIdx >= 0
        ? orderedDataset.slice(Math.max(0, lastIdx - 4), lastIdx + 1)
        : orderedDataset.slice(-5);

    return {
      tierCounts,
      totalTransitions: matchingContext.length,
      recentWindow,
      selectedTier: selTier,
      matchingContext: matchingContext.slice(-6).reverse(),
    };
  }, [orderedDataset, selectedValue]);

  const handleCustomSubmit = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(customInput);
    if (!customInput.trim() || !Number.isFinite(num) || num < 1 || num > 10000) {
      setCustomError('Enter a multiplier between 1.00 and 10,000.00.');
      return;
    }
    setCustomError('');
    setSaveNotice('');
    onSelectCustomValue(Math.round(num * 100) / 100, 'Manual selection');
    setCustomInput('');
  };

  const handleSaveAnalysis = () => {
    if (selectedValue === null || scenarios.length !== 4) return;
    const record: SavedFourAnalysisRecord = {
      id: `fa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      selectedValue,
      sourceLabel,
      mode: scenarioMode,
      scenarios,
      observedCountAtSave: datasetStats.count,
      observedAvgAtSave: datasetStats.avg,
      savedAt: Date.now(),
    };
    setSavedAnalyses((prev) => [record, ...prev]);
    setConfirmClearSaved(false);
    setSaveNotice(
      `Saved Four Multiplier Analysis for ${selectedValue.toFixed(2)}x locally.`
    );
  };

  const handleLoadRecord = (rec: SavedFourAnalysisRecord) => {
    onSelectCustomValue(rec.selectedValue, `${rec.sourceLabel} (reloaded)`);
    setScenarioMode(rec.mode);
    setSaveNotice(`Loaded saved analysis for ${rec.selectedValue.toFixed(2)}x.`);
  };

  const handleRemoveSaved = (id: string) => {
    setSavedAnalyses((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearSaved = () => {
    if (!confirmClearSaved) {
      setConfirmClearSaved(true);
      return;
    }
    setSavedAnalyses([]);
    setConfirmClearSaved(false);
    setSaveNotice('Saved analysis history cleared.');
  };

  const comparisonBarMax = useMemo(() => {
    const vals = [
      selectedValue ?? 1,
      datasetStats.avg ?? 1,
      datasetStats.high ?? 1,
      datasetStats.low ?? 1,
    ];
    return Math.max(5, ...vals);
  }, [selectedValue, datasetStats]);

  return (
    <section
      id="four-multiplier-analysis"
      className="rounded-2xl border border-[#441d26] bg-[#100a0d] p-5 sm:p-6"
    >
      {/* Header + Quick Select */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#f4f5f7]">
            Four Multiplier Analysis
          </h2>
          <p className="mt-1 text-sm text-[#a698a0]">
            Select any detected multiplier (for example, 3.23x) to inspect four
            educational demo scenarios, historical metrics, and preceding round
            patterns.
          </p>
        </div>

        <form
          onSubmit={handleCustomSubmit}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="number"
            min="1"
            max="10000"
            step="0.01"
            value={customInput}
            onChange={(e) => {
              setCustomInput(e.target.value);
              if (customError) setCustomError('');
            }}
            placeholder="e.g. 3.23"
            aria-label="Enter a multiplier value to analyze"
            className="font-mono-num min-h-[44px] w-32 rounded-xl border border-[#3d2128] bg-[#0b0709] px-3 text-sm text-white placeholder:text-[#7c6e75] focus:border-[#ff2244] focus:outline-none"
          />
          <button
            type="submit"
            className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#52242f] bg-[#1c1015] px-4 text-xs font-semibold text-[#f4f5f7] transition-colors hover:border-[#ff2244] hover:text-white"
          >
            Analyze Value
          </button>
        </form>
      </div>

      {customError && (
        <p className="mt-2 text-xs text-[#ff6b7c]" role="alert">
          {customError}
        </p>
      )}

      {/* Prominent Educational Disclaimer */}
      <div className="mt-4 rounded-xl border border-[#5e4320] bg-[#1a130b] px-4 py-2.5 text-xs leading-relaxed text-[#f7d9a6]">
        <strong className="font-semibold text-[#ffe6b8]">
          Educational examples only:
        </strong>{' '}
        The four scenarios below are simulated reference examples,{' '}
        <strong>not</strong> the most likely next results and{' '}
        <strong>not</strong> probabilities. Past multipliers cannot predict
        future crash points.
      </div>

      {selectedValue === null ? (
        <div className="mt-6 rounded-xl border border-dashed border-[#3b2028] bg-[#140d10] px-5 py-8 text-center">
          <p className="text-sm font-medium text-[#e8dde1]">
            No multiplier selected yet
          </p>
          <p className="mt-1.5 text-xs text-[#a698a0]">
            Upload a screenshot and tap any detected multiplier card above, or
            enter a value like 3.23x to explore four demo scenarios.
          </p>
          <button
            type="button"
            onClick={() => onSelectCustomValue(3.23, 'Example lookup')}
            className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[#ff2244]/60 bg-[#230e14] px-4 text-xs font-semibold text-[#ffe1e6] transition-colors hover:bg-[#ff2244] hover:text-white"
          >
            Try Example: 3.23x
          </button>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {/* Selected Header + Scenario Mode Controls */}
          <div className="flex flex-col gap-4 border-b border-[#29161c] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-baseline gap-4">
              <div className="font-mono-num text-4xl font-bold text-[#ff2a46] sm:text-5xl">
                {selectedValue.toFixed(2)}x
              </div>
              <div className="text-xs text-[#b5a3aa]">
                <div className="font-medium text-[#f4f5f7]">
                  Selected multiplier · {tierName(selectedValue)} tier
                </div>
                <div className="mt-0.5">{sourceLabel}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-[#190f13] p-1">
                <button
                  type="button"
                  onClick={() => setScenarioMode('reference')}
                  className={`min-h-[36px] whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                    scenarioMode === 'reference'
                      ? 'bg-[#ff2244] text-white'
                      : 'text-[#c2b2b8] hover:text-white'
                  }`}
                >
                  Reference Set
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScenarioMode('random-demo');
                    setRandomSeedCounter((c) => c + 1);
                  }}
                  className={`min-h-[36px] whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                    scenarioMode === 'random-demo'
                      ? 'bg-[#ff2244] text-white'
                      : 'text-[#c2b2b8] hover:text-white'
                  }`}
                >
                  Random Demo
                </button>
              </div>

              {scenarioMode === 'random-demo' && (
                <button
                  type="button"
                  onClick={() => setRandomSeedCounter((c) => c + 1)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#3e2028] bg-[#1a1014] px-3 text-xs font-medium text-[#e8d6dc] hover:border-[#ff2244]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>New Samples</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSaveAnalysis}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e11d38] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#ff2244]"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span>Save Analysis</span>
              </button>
            </div>
          </div>

          {saveNotice && (
            <p className="text-xs text-[#e3c8cf]">{saveNotice}</p>
          )}

          {/* FOUR Statistical Demo Scenarios */}
          <div>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                Four Simulated Demo Scenarios
              </h3>
              <span className="text-xs text-[#a698a0]">
                Educational examples · No assigned probabilities
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {scenarios.map((sc) => {
                const tier = getMultiplierTier(sc.value);
                const diffFromSelected = sc.value - selectedValue;
                return (
                  <article
                    key={sc.id}
                    className={`flex flex-col justify-between rounded-xl border p-4 ${tier.borderClass} ${tier.bgClass}`}
                  >
                    <div>
                      <div className="text-[11px] font-medium text-[#bfa9b0]">
                        {sc.title}
                      </div>
                      <div
                        className={`font-mono-num mt-2 text-3xl font-bold ${tier.colorClass}`}
                      >
                        {sc.value.toFixed(2)}x
                      </div>
                      <div className="font-mono-num mt-1 text-xs text-[#a698a0]">
                        {diffFromSelected >= 0 ? '+' : ''}
                        {diffFromSelected.toFixed(2)}x vs selected
                      </div>
                    </div>
                    <p className="mt-3 border-t border-white/10 pt-2.5 text-xs leading-relaxed text-[#c9b8be]">
                      {sc.description}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>

          {/* Historical Statistics + Previous Round Patterns */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Historical Stats for Selected Multiplier */}
            <div className="rounded-xl border border-[#2c1920] bg-[#140d11] p-5 lg:col-span-6">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                  Historical Statistics for {selectedValue.toFixed(2)}x
                </h3>
                <span className="text-xs text-[#a698a0]">
                  {datasetStats.count} local sample
                  {datasetStats.count === 1 ? '' : 's'}
                </span>
              </div>

              {!selectedMetrics ? (
                <p className="mt-4 text-xs leading-relaxed text-[#a698a0]">
                  Upload a screenshot with visible multipliers or save entries
                  to the Observed History Dashboard to compute historical
                  frequency and percentile stats for {selectedValue.toFixed(2)}x.
                </p>
              ) : (
                <div className="mt-4 space-y-5">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="border-b border-[#25151a] pb-3">
                      <div className="text-xs text-[#a698a0]">
                        Exact matches
                      </div>
                      <div className="font-mono-num mt-1 text-xl font-bold text-white">
                        {selectedMetrics.exactCount}{' '}
                        <span className="text-xs font-normal text-[#a698a0]">
                          ({selectedMetrics.exactShare.toFixed(0)}%)
                        </span>
                      </div>
                    </div>
                    <div className="border-b border-[#25151a] pb-3">
                      <div className="text-xs text-[#a698a0]">
                        Near band ({selectedMetrics.winLow.toFixed(2)}–
                        {selectedMetrics.winHigh.toFixed(2)}x)
                      </div>
                      <div className="font-mono-num mt-1 text-xl font-bold text-white">
                        {selectedMetrics.nearCount}{' '}
                        <span className="text-xs font-normal text-[#a698a0]">
                          ({selectedMetrics.nearShare.toFixed(0)}%)
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[#a698a0]">
                        Observed percentile
                      </div>
                      <div className="font-mono-num mt-1 text-xl font-bold text-white">
                        {selectedMetrics.percentile.toFixed(0)}th
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[#a698a0]">
                        Vs observed average
                      </div>
                      <div className="font-mono-num mt-1 text-xl font-bold text-[#ff465b]">
                        {selectedMetrics.deltaFromAvg >= 0 ? '+' : ''}
                        {selectedMetrics.deltaFromAvg.toFixed(2)}x
                      </div>
                    </div>
                  </div>

                  {/* Value Comparison Bars */}
                  <div className="space-y-2.5 border-t border-[#241419] pt-4 text-xs">
                    {[
                      {
                        label: 'Selected',
                        val: selectedValue,
                        color: 'bg-[#ff2244]',
                      },
                      {
                        label: 'Observed avg',
                        val: datasetStats.avg ?? 0,
                        color: 'bg-[#9a3245]',
                      },
                      {
                        label: 'Observed low',
                        val: datasetStats.low ?? 0,
                        color: 'bg-[#4f3840]',
                      },
                      {
                        label: 'Observed high',
                        val: datasetStats.high ?? 0,
                        color: 'bg-[#d92642]',
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="grid grid-cols-[92px_1fr_58px] items-center gap-3"
                      >
                        <span className="text-[#c7b6bc]">{row.label}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-[#241419]">
                          <div
                            className={`h-full rounded-full ${row.color}`}
                            style={{
                              width: `${Math.min(
                                100,
                                (row.val / comparisonBarMax) * 100
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="font-mono-num text-right text-[#f4f5f7]">
                          {row.val.toFixed(2)}x
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Previous Round Patterns */}
            <div className="rounded-xl border border-[#2c1920] bg-[#140d11] p-5 lg:col-span-6">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                  Previous Round Patterns
                </h3>
                <span className="text-xs text-[#a698a0]">
                  Observed sequence only
                </span>
              </div>

              {orderedDataset.length < 2 ? (
                <p className="mt-4 text-xs leading-relaxed text-[#a698a0]">
                  At least 2 observed multipliers are required to display
                  preceding round sequences from your screenshot or saved
                  history.
                </p>
              ) : (
                <div className="mt-4 space-y-5">
                  {/* Context Sequence Strip */}
                  <div>
                    <div className="mb-2 text-xs text-[#a698a0]">
                      Rounds leading up to observed value
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {previousPatterns.recentWindow.map((val, idx, arr) => {
                        const isLast = idx === arr.length - 1;
                        return (
                          <div key={idx} className="flex items-center gap-1.5">
                            <span
                              className={`font-mono-num rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                                isLast
                                  ? 'neon-red-ring border-[#ff2244] bg-[#2a0c13] text-[#ff465b]'
                                  : 'border-[#332026] bg-[#1a1115] text-[#dfd3d8]'
                              }`}
                            >
                              {val.toFixed(2)}x
                            </span>
                            {!isLast && (
                              <span
                                aria-hidden="true"
                                className="text-xs text-[#7d6870]"
                              >
                                →
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Preceding Tier Counts for same tier as selectedValue */}
                  <div className="border-t border-[#241419] pt-4">
                    <div className="mb-3 text-xs text-[#a698a0]">
                      Tier observed immediately before{' '}
                      <strong className="text-[#f4f5f7]">
                        {previousPatterns.selectedTier}
                      </strong>{' '}
                      rounds ({previousPatterns.totalTransitions} observed
                      pair{previousPatterns.totalTransitions === 1 ? '' : 's'})
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      {(['Low', 'Mid', 'High'] as const).map((tierKey) => {
                        const count = previousPatterns.tierCounts[tierKey];
                        const rangeHint =
                          tierKey === 'Low'
                            ? '< 2x'
                            : tierKey === 'Mid'
                              ? '2–9.99x'
                              : '10x+';
                        return (
                          <div
                            key={tierKey}
                            className="rounded-lg border border-[#2a171e] bg-[#100a0d] p-3"
                          >
                            <div className="text-[11px] text-[#a698a0]">
                              {tierKey} ({rangeHint})
                            </div>
                            <div className="font-mono-num mt-1 text-lg font-bold text-[#f4f5f7]">
                              {count}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {previousPatterns.matchingContext.length > 0 && (
                    <div className="border-t border-[#241419] pt-3">
                      <div className="mb-2 text-xs text-[#a698a0]">
                        Recent observed pairs (prev → {previousPatterns.selectedTier})
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs">
                        {previousPatterns.matchingContext.map((pair, idx) => (
                          <span
                            key={idx}
                            className="font-mono-num text-[#d8c8ce]"
                          >
                            {pair.prev.toFixed(2)}x →{' '}
                            <span className="font-semibold text-[#ff4b60]">
                              {pair.current.toFixed(2)}x
                            </span>
                            {idx < previousPatterns.matchingContext.length - 1
                              ? '  ·'
                              : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Frequency Chart */}
          <div className="rounded-xl border border-[#2c1920] bg-[#140d11] p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
                Observed Multiplier Frequency Chart
              </h3>
              <span className="text-xs text-[#a698a0]">
                Highlighted column contains {selectedValue.toFixed(2)}x
              </span>
            </div>

            <div className="grid h-44 grid-cols-6 items-end gap-2 sm:gap-4">
              {frequencyBuckets.map((bucket) => (
                <div
                  key={bucket.label}
                  className="flex h-full flex-col items-center justify-end gap-2"
                >
                  <span className="font-mono-num text-[11px] text-[#c7b6bc]">
                    {bucket.count}
                    {orderedDataset.length > 0 && (
                      <span className="hidden text-[#8e7f86] sm:inline">
                        {' '}
                        ({bucket.sharePct.toFixed(0)}%)
                      </span>
                    )}
                  </span>
                  <div className="flex h-28 w-full items-end overflow-hidden rounded-t-lg bg-[#201217]">
                    <div
                      className={`w-full rounded-t-lg transition-[height] duration-200 ${
                        bucket.containsSelected
                          ? 'bg-[#ff2244]'
                          : 'bg-[#6b2030]'
                      }`}
                      style={{
                        height: `${Math.max(
                          bucket.count > 0 ? 8 : 0,
                          bucket.heightPct
                        )}%`,
                      }}
                    />
                  </div>
                  <span
                    className={`font-mono-num text-center text-[10px] leading-tight sm:text-[11px] ${
                      bucket.containsSelected
                        ? 'font-semibold text-[#ff4b60]'
                        : 'text-[#a698a0]'
                    }`}
                  >
                    {bucket.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Saved Local Analysis History */}
      <div className="mt-6 border-t border-[#2a161c] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-[#f4f5f7]">
              Saved Analysis History
            </h3>
            <p className="text-xs text-[#a698a0]">
              Stored locally on this device · {savedAnalyses.length} saved
              snapshot{savedAnalyses.length === 1 ? '' : 's'}
            </p>
          </div>
          {savedAnalyses.length > 0 && (
            <div className="flex items-center gap-2">
              {confirmClearSaved && (
                <button
                  type="button"
                  onClick={() => setConfirmClearSaved(false)}
                  className="min-h-[38px] px-2 text-xs text-[#b9a7af] hover:text-white"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={handleClearSaved}
                className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                  confirmClearSaved
                    ? 'border-[#ff2244] bg-[#ff2244] text-white'
                    : 'border-[#44212a] bg-[#1a1014] text-[#dfc7ce] hover:border-[#ff2244]'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {confirmClearSaved ? 'Confirm Clear' : 'Clear Analyses'}
                </span>
              </button>
            </div>
          )}
        </div>

        {savedAnalyses.length === 0 ? (
          <p className="mt-3 text-xs text-[#8a7c82]">
            Click &ldquo;Save Analysis&rdquo; after selecting any multiplier to
            keep snapshots locally.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {savedAnalyses.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-col gap-3 rounded-xl border border-[#2a171e] bg-[#140d11] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <button
                  type="button"
                  onClick={() => handleLoadRecord(rec)}
                  className="flex-1 text-left"
                >
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-mono-num text-lg font-bold text-[#ff465b]">
                      {rec.selectedValue.toFixed(2)}x
                    </span>
                    <span className="text-xs text-[#a698a0]">
                      {rec.mode === 'random-demo'
                        ? 'Random demo set'
                        : 'Reference set'}{' '}
                      · {rec.observedCountAtSave} observed ·{' '}
                      {formatSavedTime(rec.savedAt)}
                    </span>
                  </div>
                  <div className="font-mono-num mt-1.5 flex flex-wrap gap-3 text-xs text-[#d6c6cc]">
                    {rec.scenarios.map((s) => (
                      <span key={s.id}>{s.value.toFixed(2)}x</span>
                    ))}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleRemoveSaved(rec.id)}
                  aria-label={`Delete saved analysis for ${rec.selectedValue.toFixed(2)}x`}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-lg text-[#a698a0] transition-colors hover:bg-[#2a1219] hover:text-white sm:self-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
