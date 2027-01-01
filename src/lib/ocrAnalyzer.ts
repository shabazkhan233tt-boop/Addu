import {createWorker, PSM, type Block, type Word} from 'tesseract.js';

export type ScanPreprocessMode = 'auto' | 'high-contrast' | 'original';

export interface NormalizedBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DetectedMultiplier {
  id: string;
  value: number;
  rawText: string;
  confidence: number;
  bbox: NormalizedBox;
}

export interface OcrScanResult {
  detections: DetectedMultiplier[];
  rawText: string;
  imageWidth: number;
  imageHeight: number;
  scannedAt: number;
  modeUsed: ScanPreprocessMode;
}

export interface ObservedMultiplierEntry {
  id: string;
  value: number;
  confidence: number | null;
  source: 'screenshot' | 'screen-capture';
  observedAt: number;
}

export interface ScanProgress {
  stage: string;
  progress: number;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Could not decode the selected image.'));
    img.src = src;
  });
}

function prepareCanvas(
  img: HTMLImageElement,
  variant: 'dark-invert' | 'binary-invert' | 'original'
): {canvas: HTMLCanvasElement; width: number; height: number} {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;

  // Upscale small screenshots for noticeably cleaner OCR on multiplier badges
  const maxDim = 2200;
  const minWidth = 1100;
  let scale = 1;
  if (naturalW < minWidth) {
    scale = Math.min(2.5, minWidth / Math.max(1, naturalW));
  }
  if (Math.max(naturalW * scale, naturalH * scale) > maxDim) {
    scale = maxDim / Math.max(naturalW, naturalH);
  }

  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    return {canvas, width, height};
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  if (variant === 'original') {
    return {canvas, width, height};
  }

  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;

  // Sample average luminance to detect whether screenshot is predominantly dark
  let lumSum = 0;
  let sampleCount = 0;
  const step = Math.max(4, Math.floor(d.length / 40000) * 4);
  for (let i = 0; i < d.length; i += step) {
    lumSum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    sampleCount += 1;
  }
  const avgLum = sampleCount > 0 ? lumSum / sampleCount : 128;
  const isDarkBg = avgLum < 128;

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    // Preserve bright colored multipliers (cyan, violet, crimson, white) by taking max(lum, boosted channel)
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chromaMax = Math.max(r, g, b);
    const boosted = isDarkBg ? lum * 0.45 + chromaMax * 0.55 : lum;

    let out = boosted;
    if (isDarkBg) {
      // Invert so Tesseract reads dark glyphs on a clean white background
      out = 255 - out;
    }

    if (variant === 'binary-invert') {
      out = out > 158 ? 255 : 0;
    } else {
      // Gentle S-curve contrast stretch for crisp edges without destroying anti-aliasing
      const centered = (out - 128) * 1.48 + 128;
      out = Math.max(0, Math.min(255, centered));
    }

    d[i] = out;
    d[i + 1] = out;
    d[i + 2] = out;
    d[i + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  return {canvas, width, height};
}

function flattenWords(blocks: Block[] | null): Word[] {
  if (!blocks) return [];
  const words: Word[] = [];
  for (const block of blocks) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        for (const word of line.words) {
          words.push(word);
        }
      }
    }
  }
  return words;
}

function parseMultiplierNumber(token: string): number | null {
  const normalized = token.replace(',', '.').replace(/[^0-9.]/g, '');
  if (!normalized || !/^\d{1,4}(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 1.0 || num > 10000.0) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

function extractFromWords(
  words: Word[],
  canvasW: number,
  canvasH: number
): DetectedMultiplier[] {
  const found: DetectedMultiplier[] = [];

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const clean = word.text.trim();
    if (!clean) continue;

    // Case 1: Single word containing explicit multiplier suffix (e.g. "2.45x", "12.8X", "1,75×")
    const attachedMatch = clean.match(/^(\d{1,4}(?:[.,]\d{1,2})?)[x×X]$/);
    if (attachedMatch) {
      const value = parseMultiplierNumber(attachedMatch[1]);
      if (value !== null) {
        found.push({
          id: `det-${i}-${Math.round(value * 100)}`,
          value,
          rawText: clean,
          confidence: Math.max(0, Math.min(100, Math.round(word.confidence))),
          bbox: {
            x0: word.bbox.x0 / canvasW,
            y0: word.bbox.y0 / canvasH,
            x1: word.bbox.x1 / canvasW,
            y1: word.bbox.y1 / canvasH,
          },
        });
      }
      continue;
    }

    // Case 2: Embedded inside a compound token (e.g. "(2.45x)" or "CRASH2.45x")
    const embeddedMatch = clean.match(/(\d{1,4}[.,]\d{1,2})[x×X]/);
    if (embeddedMatch) {
      const value = parseMultiplierNumber(embeddedMatch[1]);
      if (value !== null) {
        found.push({
          id: `det-${i}-${Math.round(value * 100)}`,
          value,
          rawText: `${value.toFixed(2)}x`,
          confidence: Math.max(0, Math.min(100, Math.round(word.confidence))),
          bbox: {
            x0: word.bbox.x0 / canvasW,
            y0: word.bbox.y0 / canvasH,
            x1: word.bbox.x1 / canvasW,
            y1: word.bbox.y1 / canvasH,
          },
        });
      }
      continue;
    }

    // Case 3: Split across two adjacent OCR words (e.g. "2.45" followed by "x")
    const next = words[i + 1];
    if (next && /^[x×X]$/.test(next.text.trim())) {
      const sameRow =
        Math.abs(
          (word.bbox.y0 + word.bbox.y1) / 2 -
            (next.bbox.y0 + next.bbox.y1) / 2
        ) < Math.max(word.bbox.y1 - word.bbox.y0, 14);
      const horizontalGap = next.bbox.x0 - word.bbox.x1;
      if (sameRow && horizontalGap < 60 && horizontalGap > -20) {
        const value = parseMultiplierNumber(clean);
        if (value !== null) {
          found.push({
            id: `det-${i}-${Math.round(value * 100)}`,
            value,
            rawText: `${clean}${next.text.trim()}`,
            confidence: Math.max(
              0,
              Math.min(
                100,
                Math.round((word.confidence + next.confidence) / 2)
              )
            ),
            bbox: {
              x0: Math.min(word.bbox.x0, next.bbox.x0) / canvasW,
              y0: Math.min(word.bbox.y0, next.bbox.y0) / canvasH,
              x1: Math.max(word.bbox.x1, next.bbox.x1) / canvasW,
              y1: Math.max(word.bbox.y1, next.bbox.y1) / canvasH,
            },
          });
          i += 1;
        }
      }
    }
  }

  return found;
}

function boxesOverlap(a: NormalizedBox, b: NormalizedBox): boolean {
  const overlapX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const overlapY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = overlapX * overlapY;
  const areaA = Math.max(0.00001, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(0.00001, (b.x1 - b.x0) * (b.y1 - b.y0));
  return inter / Math.min(areaA, areaB) > 0.35;
}

function mergeDetections(
  primary: DetectedMultiplier[],
  secondary: DetectedMultiplier[]
): DetectedMultiplier[] {
  const merged = [...primary];
  for (const cand of secondary) {
    const dupIdx = merged.findIndex((item) => boxesOverlap(item.bbox, cand.bbox));
    if (dupIdx === -1) {
      merged.push(cand);
    } else if (cand.confidence > merged[dupIdx].confidence) {
      merged[dupIdx] = cand;
    }
  }

  // Sort top-to-bottom, left-to-right to mirror how multiplier history strips appear on screen
  merged.sort((a, b) => {
    const rowDiff = a.bbox.y0 - b.bbox.y0;
    if (Math.abs(rowDiff) > 0.035) return rowDiff;
    return a.bbox.x0 - b.bbox.x0;
  });

  return merged.map((item, idx) => ({
    ...item,
    id: `m-${idx}-${Math.round(item.value * 100)}`,
  }));
}

export async function analyzeImageForMultipliers(
  imageDataUrl: string,
  mode: ScanPreprocessMode,
  onProgress?: (update: ScanProgress) => void
): Promise<OcrScanResult> {
  onProgress?.({stage: 'Preparing image for OCR', progress: 0.08});
  const img = await loadImageElement(imageDataUrl);

  const worker = await createWorker('eng', undefined, {
    logger: (msg) => {
      if (msg.status === 'recognizing text') {
        onProgress?.({
          stage: 'Scanning visible multiplier text',
          progress: 0.25 + msg.progress * 0.65,
        });
      } else if (
        msg.status === 'loading language traineddata' ||
        msg.status === 'initializing tesseract'
      ) {
        onProgress?.({
          stage: 'Loading OCR engine',
          progress: 0.12 + msg.progress * 0.12,
        });
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      tessedit_char_whitelist: '0123456789.,xX× ',
      preserve_interword_spaces: '1',
    });

    const primaryVariant =
      mode === 'original'
        ? 'original'
        : mode === 'high-contrast'
          ? 'binary-invert'
          : 'dark-invert';

    const pass1 = prepareCanvas(img, primaryVariant);
    const res1 = await worker.recognize(
      pass1.canvas,
      {},
      {text: true, blocks: true}
    );

    const words1 = flattenWords(res1.data.blocks);
    let detections = extractFromWords(words1, pass1.width, pass1.height);
    let rawText = (res1.data.text || '').trim();

    // In auto mode, run a lightweight secondary high-contrast pass to catch colored neon badges
    if (mode === 'auto') {
      onProgress?.({stage: 'Verifying high-contrast regions', progress: 0.9});
      const pass2 = prepareCanvas(img, 'binary-invert');
      const res2 = await worker.recognize(
        pass2.canvas,
        {},
        {text: true, blocks: true}
      );
      const words2 = flattenWords(res2.data.blocks);
      const det2 = extractFromWords(words2, pass2.width, pass2.height);
      detections = mergeDetections(detections, det2);
      if (!rawText && res2.data.text) {
        rawText = res2.data.text.trim();
      } else if (res2.data.text && res2.data.text.trim() !== rawText) {
        rawText = `${rawText}\n${res2.data.text.trim()}`.trim();
      }
    } else {
      detections = mergeDetections(detections, []);
    }

    onProgress?.({stage: 'Complete', progress: 1});
    return {
      detections,
      rawText,
      imageWidth: img.naturalWidth || img.width,
      imageHeight: img.naturalHeight || img.height,
      scannedAt: Date.now(),
      modeUsed: mode,
    };
  } finally {
    await worker.terminate();
  }
}

export interface ScanRegion {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export const DEFAULT_SCAN_REGION: ScanRegion = {
  leftPct: 0.04,
  topPct: 0.14,
  widthPct: 0.92,
  heightPct: 0.09,
};

export function clampScanRegion(region: ScanRegion): ScanRegion {
  const widthPct = Math.min(1, Math.max(0.16, Number(region.widthPct) || 0.92));
  const heightPct = Math.min(
    0.5,
    Math.max(0.04, Number(region.heightPct) || 0.09)
  );
  const leftPct = Math.min(
    Math.max(0, 1 - widthPct),
    Math.max(0, Number(region.leftPct) || 0)
  );
  const topPct = Math.min(
    Math.max(0, 1 - heightPct),
    Math.max(0, Number(region.topPct) || 0)
  );
  return {leftPct, topPct, widthPct, heightPct};
}

/**
 * Deduplicates consecutive OCR reads of a scrolling newest-first multiplier strip.
 * Matches suffix of `current` against prefix of `previous` so unchanged frames add 0 duplicates
 * and only newly completed rounds are returned.
 */
export function dedupeScannedStrip(
  previous: number[],
  current: number[]
): number[] {
  if (current.length === 0) return [];
  if (previous.length === 0) return current;

  const approxEq = (a: number, b: number) => Math.abs(a - b) <= 0.01;

  if (
    previous.length === current.length &&
    previous.every((v, idx) => approxEq(v, current[idx]))
  ) {
    return [];
  }

  // Ignore single-slot OCR flicker at the exact same position without horizontal shift
  if (previous.length >= 3 && current.length === previous.length) {
    let mismatches = 0;
    for (let i = 0; i < previous.length; i++) {
      if (!approxEq(previous[i], current[i])) mismatches++;
    }
    if (mismatches === 1 && !approxEq(current[1], previous[0])) {
      return [];
    }
  }

  const maxOverlap = Math.min(previous.length, current.length);
  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    let matches = true;
    for (let i = 0; i < overlap; i++) {
      if (!approxEq(current[current.length - overlap + i], previous[i])) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return current.slice(0, current.length - overlap);
    }
  }

  if (current.length >= 2 && previous.length >= 2) {
    for (let shift = 1; shift < current.length; shift++) {
      const len = Math.min(current.length - shift, previous.length);
      if (len < 2) break;
      let matches = true;
      for (let i = 0; i < len; i++) {
        if (!approxEq(current[shift + i], previous[i])) {
          matches = false;
          break;
        }
      }
      if (matches) {
        return current.slice(0, shift);
      }
    }
  }

  return current;
}

export async function analyzeVideoFrameRegion(
  video: HTMLVideoElement,
  region: ScanRegion
): Promise<OcrScanResult> {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  if (vw < 16 || vh < 16) {
    throw new Error('Screen capture video frame is not ready yet.');
  }

  const safe = clampScanRegion(region);
  const sx = Math.floor(safe.leftPct * vw);
  const sy = Math.floor(safe.topPct * vh);
  const sw = Math.max(1, Math.min(vw - sx, Math.floor(safe.widthPct * vw)));
  const sh = Math.max(1, Math.min(vh - sy, Math.floor(safe.heightPct * vh)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize ROI crop canvas.');
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
  const dataUrl = canvas.toDataURL('image/png');
  return analyzeImageForMultipliers(dataUrl, 'auto');
}

export function getMultiplierTier(value: number): {
  label: string;
  colorClass: string;
  borderClass: string;
  bgClass: string;
  hex: string;
} {
  if (value >= 10) {
    return {
      label: 'PINK',
      colorClass: 'text-[#f472b6]',
      borderClass: 'border-[#ec4899]/80',
      bgClass: 'bg-[#340f24]',
      hex: '#EC4899',
    };
  }
  if (value >= 2) {
    return {
      label: 'PURPLE',
      colorClass: 'text-[#c084fc]',
      borderClass: 'border-[#a855f7]/80',
      bgClass: 'bg-[#241138]',
      hex: '#A855F7',
    };
  }
  return {
    label: 'LIGHT BLUE',
    colorClass: 'text-[#38bdf8]',
    borderClass: 'border-[#38bdf8]/80',
    bgClass: 'bg-[#0b2433]',
    hex: '#38BDF8',
  };
}

export type ColourTierName = 'LIGHT BLUE' | 'PURPLE' | 'PINK';

export interface HistoricalFollowUp {
  baseColour: ColourTierName | null;
  topFollowUpColour: ColourTierName | null;
  matchCount: number;
  lightBlueCount: number;
  purpleCount: number;
  pinkCount: number;
  isTie: boolean;
}

/**
 * Analyzes saved OCR history from oldest (bottom) to newest (top).
 * Counts which colour actually appeared right after previous occurrences of the
 * latest observed colour. Past historical frequency ONLY — never a prediction.
 */
export function computeHistoricalFollowUp(
  entriesNewestFirst: Array<{value: number}>
): HistoricalFollowUp {
  if (entriesNewestFirst.length < 2) {
    const base =
      entriesNewestFirst.length === 1
        ? (getMultiplierTier(entriesNewestFirst[0].value).label as ColourTierName)
        : null;
    return {
      baseColour: base,
      topFollowUpColour: null,
      matchCount: 0,
      lightBlueCount: 0,
      purpleCount: 0,
      pinkCount: 0,
      isTie: false,
    };
  }

  const chronological = [...entriesNewestFirst].reverse();
  const latestColour = getMultiplierTier(
    chronological[chronological.length - 1].value
  ).label as ColourTierName;

  let lightBlueCount = 0;
  let purpleCount = 0;
  let pinkCount = 0;

  for (let i = 0; i < chronological.length - 1; i++) {
    const cur = getMultiplierTier(chronological[i].value).label;
    if (cur === latestColour) {
      const next = getMultiplierTier(chronological[i + 1].value).label;
      if (next === 'LIGHT BLUE') lightBlueCount++;
      else if (next === 'PURPLE') purpleCount++;
      else if (next === 'PINK') pinkCount++;
    }
  }

  const matchCount = lightBlueCount + purpleCount + pinkCount;
  if (matchCount === 0) {
    return {
      baseColour: latestColour,
      topFollowUpColour: null,
      matchCount: 0,
      lightBlueCount: 0,
      purpleCount: 0,
      pinkCount: 0,
      isTie: false,
    };
  }

  const counts: Array<[ColourTierName, number]> = [
    ['LIGHT BLUE', lightBlueCount],
    ['PURPLE', purpleCount],
    ['PINK', pinkCount],
  ];
  const maxCount = Math.max(lightBlueCount, purpleCount, pinkCount);
  const leaders = counts.filter(([, count]) => count === maxCount);
  const isTie = leaders.length > 1;

  return {
    baseColour: latestColour,
    topFollowUpColour: isTie ? null : leaders[0][0],
    matchCount,
    lightBlueCount,
    purpleCount,
    pinkCount,
    isTie,
  };
}


