import type {
  OrderedBookNode,
  OrderedChapterNode,
  OrderedSeriesNode,
  StoryEntity,
  StoryIndex,
  StoryOutline,
  ValidationIssue,
  VirtualFile,
} from "@storyboard-editor/repo";

export interface FactionCharacterGroup {
  factionId: string | null;
  label: string;
  characters: StoryEntity[];
}

export interface EntityIssueSummary {
  errors: number;
  warnings: number;
  tooltip: string;
}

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

  // Fuzzy subsequence match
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

export function searchEntitiesFuzzy(entities: Iterable<StoryEntity>, query: string, limit = 50): FuzzyMatchResult[] {
  const results: FuzzyMatchResult[] = [];
  for (const entity of entities) {
    const match = fuzzyMatchEntity(entity, query);
    if (match) results.push(match);
  }
  results.sort((a, b) => b.score - a.score || a.entity.title.localeCompare(b.entity.title));
  return results.slice(0, limit);
}

export function groupCharactersByFaction(
  characters: StoryEntity[],
  index: StoryIndex,
): FactionCharacterGroup[] {
  const byFaction = new Map<string, StoryEntity[]>();
  const independent: StoryEntity[] = [];

  for (const char of characters) {
    const rawFaction = typeof char.data.faction_id === "string" ? char.data.faction_id.trim() : "";
    if (!rawFaction) {
      independent.push(char);
      continue;
    }
    const list = byFaction.get(rawFaction) ?? [];
    list.push(char);
    byFaction.set(rawFaction, list);
  }

  const groups: FactionCharacterGroup[] = [];
  for (const [factionId, members] of byFaction.entries()) {
    const factionEntity = index.entitiesById.get(factionId);
    groups.push({
      factionId,
      label: factionEntity ? factionEntity.title : factionId,
      characters: [...members].sort((a, b) => a.title.localeCompare(b.title)),
    });
  }
  groups.sort((a, b) => a.label.localeCompare(b.label));

  if (independent.length > 0) {
    groups.push({
      factionId: null,
      label: "Independent",
      characters: [...independent].sort((a, b) => a.title.localeCompare(b.title)),
    });
  }
  return groups;
}

export function listOtherMarkdownFiles(index: StoryIndex): VirtualFile[] {
  const result: VirtualFile[] = [];
  for (const file of index.files.values()) {
    const lower = file.path.toLowerCase();
    if (!lower.endsWith(".md")) continue;
    if (lower.startsWith(".notes/") || lower.startsWith(".story-editor/")) continue;
    if (index.entitiesByPath.has(file.path)) continue;
    if (lower.endsWith("/draft.md") || lower === "draft.md") continue;
    result.push(file);
  }
  result.sort((a, b) => a.path.localeCompare(b.path));
  return result;
}

function filterChapterNode(chapter: OrderedChapterNode, query: string): OrderedChapterNode | null {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return chapter;
  const chapterMatches =
    (chapter.entity ? matchesEntityFilter(chapter.entity, trimmed) : false) ||
    chapter.chapterId.toLowerCase().includes(trimmed);
  const matchingScenes = chapter.scenes.filter(
    (s) =>
      (s.entity ? matchesEntityFilter(s.entity, trimmed) : false) ||
      s.sceneId.toLowerCase().includes(trimmed),
  );
  const stateDiffMatches = chapter.stateDiff ? matchesEntityFilter(chapter.stateDiff, trimmed) : false;

  if (!chapterMatches && matchingScenes.length === 0 && !stateDiffMatches) return null;
  return {
    ...chapter,
    scenes: chapterMatches ? chapter.scenes : matchingScenes,
  };
}

function filterBookNode(book: OrderedBookNode, query: string): OrderedBookNode | null {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return book;
  const bookMatches =
    (book.entity ? matchesEntityFilter(book.entity, trimmed) : false) ||
    book.bookId.toLowerCase().includes(trimmed);

  if (bookMatches) return book;

  const acts = book.acts
    .map((act) => {
      const actMatches =
        act.title.toLowerCase().includes(trimmed) || act.actId.toLowerCase().includes(trimmed);
      const chapters = actMatches
        ? act.chapters
        : act.chapters
            .map((ch) => filterChapterNode(ch, trimmed))
            .filter((ch): ch is OrderedChapterNode => ch !== null);
      return chapters.length > 0 || actMatches ? { ...act, chapters } : null;
    })
    .filter((act): act is NonNullable<typeof act> => act !== null);

  const chapters = book.chapters
    .map((ch) => filterChapterNode(ch, trimmed))
    .filter((ch): ch is OrderedChapterNode => ch !== null);

  if (acts.length === 0 && chapters.length === 0) return null;
  return { ...book, acts, chapters };
}

export function filterStorySection(
  outline: StoryOutline,
  query: string,
): {
  series: OrderedSeriesNode[];
  unplacedBooks: OrderedBookNode[];
  unplacedChapters: OrderedChapterNode[];
} {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return {
      series: outline.series,
      unplacedBooks: outline.unplacedBooks,
      unplacedChapters: outline.unplacedChapters,
    };
  }

  const series: OrderedSeriesNode[] = [];
  for (const s of outline.series) {
    if (matchesEntityFilter(s.entity, trimmed)) {
      series.push(s);
      continue;
    }
    const books = s.books
      .map((b) => filterBookNode(b, trimmed))
      .filter((b): b is OrderedBookNode => b !== null);
    if (books.length > 0) series.push({ ...s, books });
  }

  const unplacedBooks = outline.unplacedBooks
    .map((b) => filterBookNode(b, trimmed))
    .filter((b): b is OrderedBookNode => b !== null);

  const unplacedChapters = outline.unplacedChapters
    .map((ch) => filterChapterNode(ch, trimmed))
    .filter((ch): ch is OrderedChapterNode => ch !== null);

  return { series, unplacedBooks, unplacedChapters };
}

export function countStoryEntities(outline: StoryOutline): number {
  let count = 0;
  for (const s of outline.series) {
    count += 1;
    for (const b of s.books) {
      count += 1;
      for (const act of b.acts) {
        for (const ch of act.chapters) count += 1 + ch.scenes.length;
      }
      for (const ch of b.chapters) count += 1 + ch.scenes.length;
    }
  }
  for (const b of outline.unplacedBooks) {
    count += 1;
    for (const act of b.acts) {
      for (const ch of act.chapters) count += 1 + ch.scenes.length;
    }
    for (const ch of b.chapters) count += 1 + ch.scenes.length;
  }
  for (const ch of outline.unplacedChapters) count += 1 + ch.scenes.length;
  return count;
}

export function summarizeEntityIssues(issues: ValidationIssue[]): Map<string, EntityIssueSummary> {
  const buckets = new Map<
    string,
    { errors: number; warnings: number; bySource: Map<string, number> }
  >();

  for (const issue of issues) {
    if (!issue.entityKey) continue;
    const entry = buckets.get(issue.entityKey) ?? {
      errors: 0,
      warnings: 0,
      bySource: new Map<string, number>(),
    };
    if (issue.severity === "error") entry.errors += 1;
    else entry.warnings += 1;
    const label = issue.message.startsWith("Dangling reference")
      ? "dangling ref"
      : issue.source;
    entry.bySource.set(label, (entry.bySource.get(label) ?? 0) + 1);
    buckets.set(issue.entityKey, entry);
  }

  const summaries = new Map<string, EntityIssueSummary>();
  for (const [key, entry] of buckets.entries()) {
    const parts: string[] = [];
    if (entry.errors > 0) parts.push(`${entry.errors} error${entry.errors === 1 ? "" : "s"}`);
    if (entry.warnings > 0) parts.push(`${entry.warnings} warning${entry.warnings === 1 ? "" : "s"}`);
    const details = Array.from(entry.bySource.entries())
      .map(([kind, count]) => `${count} ${kind}`)
      .join(", ");
    summaries.set(key, {
      errors: entry.errors,
      warnings: entry.warnings,
      tooltip: `${parts.join(", ")} (${details})`,
    });
  }
  return summaries;
}
