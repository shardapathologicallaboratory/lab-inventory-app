import type { GstPercent, MasterItem } from './types';

function normalizeText(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9+\- ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreItemMatch(candidate: string, itemName: string): number {
  const a = normalizeText(candidate);
  const b = normalizeText(itemName);
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.includes(b) || b.includes(a)) return 0.88;

  const tokensA = new Set(a.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(b.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensB) {
    if (tokensA.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

export function matchMasterItem(
  productName: string,
  masterItems: MasterItem[]
): { item: MasterItem | null; confidence: number } {
  let bestItem: MasterItem | null = null;
  let bestScore = 0;

  for (const item of masterItems) {
    const score = scoreItemMatch(productName, item.name);
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore >= 0.45 ? { item: bestItem, confidence: bestScore } : { item: null, confidence: 0 };
}

export function normalizeGstSlab(raw: number, fallback: GstPercent = 5): GstPercent {
  const allowed: GstPercent[] = [0, 5, 12, 18];
  let best: GstPercent = fallback;
  let minDiff = Infinity;
  for (const slab of allowed) {
    const diff = Math.abs(raw - slab);
    if (diff < minDiff) {
      minDiff = diff;
      best = slab;
    }
  }
  return minDiff <= 2 ? best : fallback;
}
