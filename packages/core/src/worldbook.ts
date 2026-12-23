import type { WorldBook, WorldBookEntry } from './types.ts';

export interface ActivatedWorldInfo {
  beforeChar: WorldBookEntry[];
  afterChar: WorldBookEntry[];
  atDepth: WorldBookEntry[];
  allActivated: WorldBookEntry[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(
  haystack: string,
  keyword: string,
  caseSensitive: boolean,
  matchWholeWords: boolean,
): boolean {
  const kw = keyword.trim();
  if (!kw) return false;

  // Support regex keywords wrapped like /pattern/flags
  const regexMatch = kw.match(/^\/(.+)\/([gimsuy]*)$/);
  if (regexMatch) {
    try {
      const re = new RegExp(regexMatch[1], regexMatch[2]);
      return re.test(haystack);
    } catch {
      return false;
    }
  }

  if (matchWholeWords) {
    const flags = caseSensitive ? '' : 'i';
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(kw)}(?![\\p{L}\\p{N}_])`, flags + 'u');
    return re.test(haystack);
  }

  return caseSensitive
    ? haystack.includes(kw)
    : haystack.toLowerCase().includes(kw.toLowerCase());
}

function matchesAny(
  haystack: string,
  keywords: string[],
  caseSensitive: boolean,
  matchWholeWords: boolean,
): boolean {
  return keywords.some((k) => matchesKeyword(haystack, k, caseSensitive, matchWholeWords));
}

export function scanWorldBooks(
  worldBooks: WorldBook[],
  characterId: string,
  recentMessages: string[],
  defaultScanDepth = 4,
  maxRecursionSteps = 2,
): ActivatedWorldInfo {
  // Only include worldbooks bound to this character OR explicitly marked global (boundCharacterIds.length === 0)
  const eligibleBooks = worldBooks.filter(
    (wb) => wb.boundCharacterIds.length === 0 || wb.boundCharacterIds.includes(characterId),
  );

  const allEntries: WorldBookEntry[] = eligibleBooks.flatMap((wb) =>
    wb.entries.filter((e) => e.enabled && e.content.trim().length > 0),
  );

  const activatedMap = new Map<string, WorldBookEntry>();
  const entryKey = (e: WorldBookEntry, idx: number) => `${e.uid}_${idx}`;

  const evaluatePass = (extraCorpus: string, isRecursion: boolean): boolean => {
    let added = false;
    allEntries.forEach((entry, idx) => {
      const k = entryKey(entry, idx);
      if (activatedMap.has(k)) return;
      if (isRecursion && entry.excludeRecursion) return;

      // Probability check (default 100%)
      if (typeof entry.probability === 'number' && entry.probability < 100) {
        if (Math.random() * 100 > entry.probability) return;
      }

      if (entry.constant) {
        activatedMap.set(k, entry);
        added = true;
        return;
      }

      if (entry.keys.length === 0) return;

      const depth = entry.scanDepth && entry.scanDepth > 0 ? entry.scanDepth : defaultScanDepth;
      const slice = recentMessages.slice(-depth).join('\n');
      const corpus = extraCorpus ? `${slice}\n${extraCorpus}` : slice;
      const cs = Boolean(entry.caseSensitive);
      const ww = Boolean(entry.matchWholeWords);

      const primaryHit = matchesAny(corpus, entry.keys, cs, ww);
      if (!primaryHit) return;

      if (entry.selective && entry.secondaryKeys.length > 0) {
        const secondaryHit = matchesAny(corpus, entry.secondaryKeys, cs, ww);
        if (!secondaryHit) return;
      }

      activatedMap.set(k, entry);
      added = true;
    });
    return added;
  };

  // Initial pass
  evaluatePass('', false);

  // Recursion passes (allows activated entries to trigger other entries unless preventRecursion)
  for (let step = 0; step < maxRecursionSteps; step++) {
    const recursionText = Array.from(activatedMap.values())
      .filter((e) => !e.preventRecursion)
      .map((e) => e.content)
      .join('\n');
    if (!recursionText) break;
    if (!evaluatePass(recursionText, true)) break;
  }

  const allActivated = Array.from(activatedMap.values()).sort((a, b) => a.order - b.order);

  return {
    beforeChar: allActivated.filter((e) => e.position === 0 || e.position === 2),
    afterChar: allActivated.filter((e) => e.position === 1 || e.position === 3),
    atDepth: allActivated.filter((e) => e.position === 4),
    allActivated,
  };
}
