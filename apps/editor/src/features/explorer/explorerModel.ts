import {
  matchesEntityFilter,
  type OrderedBookNode,
  type OrderedChapterNode,
  type OrderedSeriesNode,
  type StoryEntity,
  type StoryIndex,
  type StoryOutline,
  type ValidationIssue,
  type VirtualFile,
} from "@storyboard-editor/repo";

export {
  getEntityAliases,
  getEntitySearchStrings,
  matchesEntityFilter,
  fuzzyMatchEntity,
  searchEntitiesFuzzy,
  type FuzzyMatchResult,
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
