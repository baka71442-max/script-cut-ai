import type { EditingSettings, TranscriptSegment } from '../types/project';
import { formatTimecode, generateId } from '../utils/formatters';

const FILLER_ONLY_PATTERN =
  /^(um+|uh+|ah+|er+|hmm+|like|okay|ok|wait|sorry|actually|hold on|let me try again|take two|take three|let me redo that|one more time|scratch that)[.,!? ]*$/i;

const FALSE_START_PHRASES = [
  'let me try again',
  'let me redo that',
  'hold on',
  'wait a second',
  'sorry',
  'start over',
  'one more time',
  'take two',
  'take three',
  'scratch that',
  'my bad',
];

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  const norm = normalizeText(text);
  return norm ? norm.split(' ') : [];
}

/**
 * Standard Levenshtein edit distance optimized with 2-row DP.
 */
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let shorter = a;
  let longer = b;
  if (a.length > b.length) {
    shorter = b;
    longer = a;
  }

  let prev = new Uint16Array(shorter.length + 1);
  let curr = new Uint16Array(shorter.length + 1);

  for (let i = 0; i <= shorter.length; i++) {
    prev[i] = i;
  }

  for (let j = 1; j <= longer.length; j++) {
    curr[0] = j;
    const chB = longer.charCodeAt(j - 1);
    for (let i = 1; i <= shorter.length; i++) {
      const cost = shorter.charCodeAt(i - 1) === chB ? 0 : 1;
      const del = prev[i] + 1;
      const ins = curr[i - 1] + 1;
      const sub = prev[i - 1] + cost;
      curr[i] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[shorter.length];
}

export function fuzzRatio(a: string, b: string): number {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 100;
  const dist = levenshteinDistance(a, b);
  return Math.max(0, Math.min(100, ((maxLen - dist) / maxLen) * 100));
}

export function fuzzPartialRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;

  if (longer.includes(shorter)) return 100;
  if (shorter.length === longer.length) return fuzzRatio(shorter, longer);

  const winLen = shorter.length;
  const step = Math.max(1, Math.floor((longer.length - winLen) / 48));
  let best = 0;

  for (let start = 0; start <= longer.length - winLen; start += step) {
    const windowStr = longer.slice(start, start + winLen);
    const score = fuzzRatio(shorter, windowStr);
    if (score > best) {
      best = score;
      if (best >= 98) return best;
    }
  }

  const tailScore = fuzzRatio(shorter, longer.slice(longer.length - winLen));
  return Math.max(best, tailScore);
}

/**
 * Symmetric Sorensen-Dice token similarity on a 0..100 scale.
 * Unlike subset-only tokenSetRatio, this will NOT falsely score 100% when a short
 * consecutive clause happens to share vocabulary with a longer preceding clause.
 */
export function tokenDiceSimilarity(a: string, b: string): number {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const countsB = new Map<string, number>();
  for (const t of tokensB) {
    countsB.set(t, (countsB.get(t) ?? 0) + 1);
  }

  let overlap = 0;
  for (const t of tokensA) {
    const remaining = countsB.get(t) ?? 0;
    if (remaining > 0) {
      overlap += 1;
      countsB.set(t, remaining - 1);
    }
  }

  return (2 * overlap * 100) / (tokensA.length + tokensB.length);
}

/**
 * Coverage of spoken words that appear in the reference script text (0..100).
 */
function spokenWordCoverage(spoken: string, reference: string): number {
  const spokenTokens = tokenize(spoken);
  const refSet = new Set(tokenize(reference));
  if (spokenTokens.length === 0 || refSet.size === 0) return 0;

  let hits = 0;
  for (const t of spokenTokens) {
    if (refSet.has(t)) hits += 1;
  }
  return (hits / spokenTokens.length) * 100;
}

interface ScriptUnit {
  paragraphIndex: number;
  unitIndex: number;
  text: string;
  normalized: string;
}

/**
 * Splits a pasted script into paragraph beats and finer sentence/clause units
 * so Whisper segments align accurately without colliding on distinct clauses.
 */
function parseScriptUnits(scriptText: string): {
  paragraphs: string[];
  units: ScriptUnit[];
  fullNormalized: string;
} {
  const stripped = scriptText.trim();
  if (!stripped) {
    return { paragraphs: [], units: [], fullNormalized: '' };
  }

  const paragraphs = stripped
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const units: ScriptUnit[] = [];
  let unitIndex = 0;

  paragraphs.forEach((paragraph, paragraphIndex) => {
    // Split on sentence boundaries and strong clause boundaries (; : —)
    const rawClauses = paragraph
      .split(/(?<=[.!?])\s+|(?<=[:;—])\s+/)
      .map((s) => s.trim())
      .filter((s) => normalizeText(s).length >= 4);

    if (rawClauses.length === 0) {
      const norm = normalizeText(paragraph);
      if (norm) {
        units.push({ paragraphIndex, unitIndex: unitIndex++, text: paragraph, normalized: norm });
      }
    } else {
      for (const clause of rawClauses) {
        const norm = normalizeText(clause);
        if (norm) {
          units.push({ paragraphIndex, unitIndex: unitIndex++, text: clause, normalized: norm });
        }
      }
    }
  });

  return {
    paragraphs,
    units,
    fullNormalized: normalizeText(stripped),
  };
}

interface ScriptMatchResult {
  paragraphIndex: number | null;
  unitIndex: number | null;
  score: number;
  startCharInScript: number;
}

function bestScriptMatch(
  spokenText: string,
  parsedScript: ReturnType<typeof parseScriptUnits>,
  mode: EditingSettings['scriptMatchMode']
): ScriptMatchResult {
  const normSpoken = normalizeText(spokenText);
  if (!normSpoken || parsedScript.units.length === 0) {
    return { paragraphIndex: null, unitIndex: null, score: 0, startCharInScript: -1 };
  }

  let bestParagraphIdx: number | null = null;
  let bestUnitIdx: number | null = null;
  let bestScore = 0;

  for (const unit of parsedScript.units) {
    let score: number;
    if (mode === 'exact-phrases') {
      const ratio = fuzzRatio(normSpoken, unit.normalized);
      const partial = fuzzPartialRatio(normSpoken, unit.normalized);
      score = 0.55 * ratio + 0.45 * partial;
    } else {
      const coverage = spokenWordCoverage(normSpoken, unit.normalized);
      const partial = fuzzPartialRatio(normSpoken, unit.normalized);
      const dice = tokenDiceSimilarity(normSpoken, unit.normalized);
      // Spoken segment may be either a full unit or a clean clause inside a longer sentence
      score = Math.max(0.55 * coverage + 0.45 * partial, 0.5 * dice + 0.5 * partial);
    }

    if (score > bestScore) {
      bestScore = score;
      bestParagraphIdx = unit.paragraphIndex;
      bestUnitIdx = unit.unitIndex;
    }
  }

  // Also check against full paragraphs in case Whisper merged two consecutive sentences
  for (let pIdx = 0; pIdx < parsedScript.paragraphs.length; pIdx++) {
    const normPara = normalizeText(parsedScript.paragraphs[pIdx]);
    if (!normPara) continue;
    const partial = fuzzPartialRatio(normSpoken, normPara);
    const coverage = spokenWordCoverage(normSpoken, normPara);
    const combined = mode === 'exact-phrases' ? partial * 0.92 : 0.55 * coverage + 0.45 * partial;
    if (combined > bestScore) {
      bestScore = combined;
      bestParagraphIdx = pIdx;
    }
  }

  // Locate approximate anchor position inside the normalized script for sequential-clause checking
  const anchorWords = tokenize(normSpoken).slice(0, 4).join(' ');
  const startCharInScript =
    anchorWords.length >= 6 ? parsedScript.fullNormalized.indexOf(anchorWords) : -1;

  return {
    paragraphIndex: bestParagraphIdx,
    unitIndex: bestUnitIdx,
    score: Math.round(Math.min(100, bestScore) * 10) / 10,
    startCharInScript,
  };
}

/**
 * Measures how likely `earlier` is a repeated take or false-start restart of `later`.
 * Returns a 0..100 score and a boolean indicating whether `earlier` is a restart prefix.
 */
function measureRepeatLikelihood(
  earlierText: string,
  laterText: string
): { similarity: number; isRestartPrefix: boolean } {
  const wordsA = tokenize(earlierText);
  const wordsB = tokenize(laterText);
  if (wordsA.length < 3 || wordsB.length < 3) {
    return { similarity: 0, isRestartPrefix: false };
  }

  const normA = wordsA.join(' ');
  const normB = wordsB.join(' ');

  // 1. Classic creator false start: earlier starts with the exact same 3+ opening words as later
  //    (e.g. "In this video I want to" -> "In this video I want to show you how to edit faster")
  let sharedPrefixWords = 0;
  const maxPrefix = Math.min(wordsA.length, wordsB.length);
  for (let k = 0; k < maxPrefix; k++) {
    if (wordsA[k] === wordsB[k]) {
      sharedPrefixWords += 1;
    } else {
      break;
    }
  }
  const isRestartPrefix =
    sharedPrefixWords >= 3 &&
    wordsA.length <= wordsB.length + 2 &&
    sharedPrefixWords / wordsA.length >= 0.5;

  // 2. Symmetric similarity (prevents short sequential clauses from falsely scoring 100%)
  const dice = tokenDiceSimilarity(normA, normB);
  const seqRatio = fuzzRatio(normA, normB);
  const lengthRatio =
    Math.min(wordsA.length, wordsB.length) / Math.max(wordsA.length, wordsB.length);

  // Penalize heavily when one segment is much shorter unless it's a true opening restart
  const symmetricScore = (0.6 * dice + 0.4 * seqRatio) * (0.65 + 0.35 * lengthRatio);

  if (isRestartPrefix) {
    return {
      similarity: Math.max(Math.round(symmetricScore), Math.round((sharedPrefixWords / wordsA.length) * 92)),
      isRestartPrefix: true,
    };
  }

  return {
    similarity: Math.round(symmetricScore),
    isRestartPrefix: false,
  };
}

function repeatSimilarityThreshold(
  sensitivity: EditingSettings['repeatedDialogueSensitivity']
): number {
  if (sensitivity === 'conservative') return 78;
  if (sensitivity === 'aggressive') return 58;
  return 68;
}

function scriptThresholds(
  strictness: EditingSettings['incorrectTakeStrictness']
): { keepThreshold: number; reviewThreshold: number } {
  if (strictness === 'relaxed') return { keepThreshold: 58, reviewThreshold: 34 };
  if (strictness === 'strict') return { keepThreshold: 78, reviewThreshold: 54 };
  return { keepThreshold: 66, reviewThreshold: 42 };
}

function isPausePlaceholder(text: string): boolean {
  return /^\[(opening |long )?pause\b/i.test(text.trim());
}

/**
 * Compares spoken transcript segments against the pasted script in-browser
 * and returns Keep / Review / Remove suggestions without deleting video content.
 */
export function analyzeSegmentsAgainstScriptInBrowser(
  inputSegments: TranscriptSegment[],
  scriptText: string,
  settings: EditingSettings,
  totalAudioDuration?: number
): TranscriptSegment[] {
  const spokenSegments = inputSegments
    .filter((seg) => !isPausePlaceholder(seg.text) && seg.endTime > seg.startTime)
    .map((seg) => ({ ...seg }))
    .sort((a, b) => a.startTime - b.startTime);

  if (spokenSegments.length === 0) {
    return [];
  }

  const parsedScript = parseScriptUnits(scriptText);
  const hasScript = parsedScript.units.length > 0 && settings.matchSpokenWordsWithScript;
  const { keepThreshold, reviewThreshold } = scriptThresholds(settings.incorrectTakeStrictness);
  const repeatThreshold = repeatSimilarityThreshold(settings.repeatedDialogueSensitivity);

  const matchMeta: ScriptMatchResult[] = [];

  // Pass 1: Script matching + filler / false-start detection
  for (const seg of spokenSegments) {
    const norm = normalizeText(seg.text);
    const words = norm ? norm.split(' ') : [];
    const wordCount = words.length;

    if (settings.detectIncorrectTakes) {
      const trimmed = seg.text.trim();
      const hasFalseStartCue = FALSE_START_PHRASES.some((cue) => norm.includes(cue));
      if (FILLER_ONLY_PATTERN.test(trimmed) || (hasFalseStartCue && wordCount <= 10)) {
        seg.status = 'remove';
        seg.reason = 'Suggested remove: filler words or false start take';
        seg.scriptLineIndex = null;
        matchMeta.push({ paragraphIndex: null, unitIndex: null, score: 0, startCharInScript: -1 });
        continue;
      }
    }

    if (hasScript) {
      const match = bestScriptMatch(seg.text, parsedScript, settings.scriptMatchMode);
      matchMeta.push(match);
      seg.scriptLineIndex = match.paragraphIndex;

      if (match.score >= keepThreshold) {
        seg.status = 'keep';
        seg.reason = `Matches script beat ${(match.paragraphIndex ?? 0) + 1} (${Math.round(match.score)}% match)`;
      } else if (match.score >= reviewThreshold) {
        seg.status = 'review';
        seg.reason = `Partial script match (${Math.round(match.score)}% vs beat ${(match.paragraphIndex ?? 0) + 1}) — review take`;
      } else if (settings.detectIncorrectTakes && wordCount <= 8) {
        seg.status = 'remove';
        seg.reason = `Suggested remove: short off-script phrase (${Math.round(match.score)}% match)`;
      } else {
        seg.status = 'review';
        seg.reason = `Off-script or ad-lib dialogue (${Math.round(match.score)}% script match) — review`;
      }
    } else {
      matchMeta.push({ paragraphIndex: null, unitIndex: null, score: 0, startCharInScript: -1 });
      seg.status = 'keep';
      seg.reason = 'Spoken dialogue (paste a script to enable automatic script matching)';
      seg.scriptLineIndex = null;
    }
  }

  // Pass 2: Detect actual repeated takes / false-start restarts (look ahead up to 4 segments)
  if (settings.detectRepeatedDialogues && spokenSegments.length > 1) {
    for (let i = 0; i < spokenSegments.length - 1; i++) {
      const current = spokenSegments[i];
      if (current.status === 'remove') continue;

      const metaCurr = matchMeta[i];
      const lookaheadEnd = Math.min(spokenSegments.length, i + 5);

      for (let j = i + 1; j < lookaheadEnd; j++) {
        const later = spokenSegments[j];
        if (later.status === 'remove') continue;

        const metaLater = matchMeta[j];

        // Guard: If the pasted script contains BOTH clauses consecutively (e.g. two halves of one
        // sentence like "ask not what your country can do for you" + "ask what you can do for your country"),
        // treat them as sequential script delivery — NOT a repeated take!
        if (hasScript) {
          const combinedNorm = normalizeText(`${current.text} ${later.text}`);
          if (
            combinedNorm.length >= 16 &&
            fuzzPartialRatio(combinedNorm, parsedScript.fullNormalized) >= 88
          ) {
            continue;
          }
          if (
            metaCurr.startCharInScript >= 0 &&
            metaLater.startCharInScript > metaCurr.startCharInScript + 10
          ) {
            continue;
          }
        }

        const { similarity, isRestartPrefix } = measureRepeatLikelihood(current.text, later.text);

        const sameScriptUnit =
          hasScript &&
          metaCurr.unitIndex !== null &&
          metaCurr.unitIndex === metaLater.unitIndex &&
          similarity >= Math.max(52, repeatThreshold - 10);

        if (isRestartPrefix || similarity >= repeatThreshold || sameScriptUnit) {
          const isExactRepeat = similarity >= 86;
          current.status =
            isRestartPrefix && !settings.allowReviewBeforeExport
              ? 'remove'
              : isExactRepeat && !settings.allowReviewBeforeExport
              ? 'remove'
              : 'review';

          current.reason = isRestartPrefix
            ? `False start / restarted at ${formatTimecode(later.startTime)} (${similarity}% overlap) — ${
                current.status === 'remove' ? 'suggested remove' : 'review'
              }`
            : `Repeated take (${similarity}% similar to later take at ${formatTimecode(later.startTime)}) — ${
                current.status === 'remove' ? 'suggested remove' : 'review'
              }`;
          break;
        }
      }
    }
  }

  // Pass 3: Detect long pauses between spoken segments (and opening/trailing silence)
  const result: TranscriptSegment[] = [];
  const pauseThreshold = Math.max(0.5, Number(settings.longPauseThresholdSeconds) || 1.5);

  for (let idx = 0; idx < spokenSegments.length; idx++) {
    const seg = spokenSegments[idx];

    if (idx === 0 && settings.detectLongPauses && seg.startTime >= pauseThreshold) {
      const gap = Math.round(seg.startTime * 100) / 100;
      result.push({
        id: generateId('pause'),
        startTime: 0,
        endTime: seg.startTime,
        text: `[Opening pause — ${gap.toFixed(1)}s silence]`,
        status: 'remove',
        reason: `Long opening pause (${gap.toFixed(1)}s > ${pauseThreshold.toFixed(1)}s threshold)`,
        scriptLineIndex: null,
        source: seg.source,
      });
    } else if (idx > 0 && settings.detectLongPauses) {
      const prevSeg = spokenSegments[idx - 1];
      const gap = Math.round((seg.startTime - prevSeg.endTime) * 100) / 100;
      if (gap >= pauseThreshold) {
        result.push({
          id: generateId('pause'),
          startTime: prevSeg.endTime,
          endTime: seg.startTime,
          text: `[Long pause — ${gap.toFixed(1)}s silence]`,
          status: 'remove',
          reason: `Long pause detected (${gap.toFixed(1)}s > ${pauseThreshold.toFixed(1)}s threshold)`,
          scriptLineIndex: null,
          source: seg.source,
        });
      }
    }

    result.push(seg);
  }

  if (
    settings.detectLongPauses &&
    typeof totalAudioDuration === 'number' &&
    totalAudioDuration > 0 &&
    spokenSegments.length > 0
  ) {
    const lastSeg = spokenSegments[spokenSegments.length - 1];
    const trailingGap = Math.round((totalAudioDuration - lastSeg.endTime) * 100) / 100;
    if (trailingGap >= pauseThreshold) {
      result.push({
        id: generateId('pause'),
        startTime: lastSeg.endTime,
        endTime: Math.round(totalAudioDuration * 100) / 100,
        text: `[Long pause — ${trailingGap.toFixed(1)}s trailing silence]`,
        status: 'remove',
        reason: `Trailing silence (${trailingGap.toFixed(1)}s > ${pauseThreshold.toFixed(1)}s threshold)`,
        scriptLineIndex: null,
        source: lastSeg.source,
      });
    }
  }

  result.sort((a, b) => a.startTime - b.startTime);
  return result;
}
