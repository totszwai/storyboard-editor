import type { StoryEntity } from "./types.js";

export interface FuzzyMatchResult {
  entity: StoryEntity;
  score: number;
}

export function getEntityAliases(entity: StoryEntity): string[] {
  const raw = entity.data.aliases;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function getEntitySearchStrings(entity: StoryEntity): string[] {
  const values: string[] = [entity.title];
  if (typeof entity.data.name === "string" && entity.data.name.trim()) {
    values.push(entity.data.name.trim());
  }
  if (entity.id) values.push(entity.id);
  values.push(...getEntityAliases(entity));
  values.push(entity.path);
  return values;
}

export function matchesEntityFilter(entity: StoryEntity, query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  return getEntitySearchStrings(entity).some((value) => value.toLowerCase().includes(trimmed));
}

function scoreStringMatch(haystack: string, needle: string): number {
  const lower = haystack.toLowerCase();
  if (lower === needle) return 100;
  if (lower.startsWith(needle)) return 80;
  const idx = lower.indexOf(needle);
  if (idx >= 0) return 60 - Math.min(idx, 20);

  let needleIdx = 0;
  let consecutive = 0;
  let bestConsecutive = 0;
  for (let i = 0; i < lower.length && needleIdx < needle.length; i++) {
    if (lower[i] === needle[needleIdx]) {
      needleIdx += 1;
      consecutive += 1;
      if (consecutive > bestConsecutive) bestConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (needleIdx < needle.length) return -1;
  return 20 + Math.min(bestConsecutive * 4, 20) - Math.min(lower.length - needle.length, 15);
}

export function fuzzyMatchEntity(entity: StoryEntity, query: string): FuzzyMatchResult | null {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return { entity, score: 1 };

  let best = -1;
  const candidates = getEntitySearchStrings(entity);
  for (let i = 0; i < candidates.length; i++) {
    const baseScore = scoreStringMatch(candidates[i], trimmed);
    if (baseScore < 0) continue;
    // Prefer title/name/id matches over raw file path matches
    const weight = i === candidates.length - 1 ? 0.7 : 1;
    const weighted = baseScore * weight;
    if (weighted > best) best = weighted;
  }
  return best >= 0 ? { entity, score: best } : null;
}

export function searchEntitiesFuzzy(
  entities: Iterable<StoryEntity>,
  query: string,
  limit = 50,
): FuzzyMatchResult[] {
  const results: FuzzyMatchResult[] = [];
  for (const entity of entities) {
    const match = fuzzyMatchEntity(entity, query);
    if (match) results.push(match);
  }
  results.sort((a, b) => b.score - a.score || a.entity.title.localeCompare(b.entity.title));
  return results.slice(0, limit);
}
