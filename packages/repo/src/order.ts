import type { StoryEntity, StoryIndex } from "./types.js";

export interface OrderedSceneNode {
  displayNumber: number;
  sceneId: string;
  entity?: StoryEntity;
}

export interface OrderedChapterNode {
  displayNumber: number;
  chapterId: string;
  entity?: StoryEntity;
  scenes: OrderedSceneNode[];
  stateDiff?: StoryEntity;
  draftPath?: string;
  draftGenerated?: boolean;
}

export interface OrderedActNode {
  displayNumber: number;
  actId: string;
  title: string;
  chapters: OrderedChapterNode[];
}

export interface OrderedBookNode {
  displayNumber: number;
  bookId: string;
  entity?: StoryEntity;
  acts: OrderedActNode[];
  chapters: OrderedChapterNode[];
}

export interface OrderedSeriesNode {
  entity: StoryEntity;
  books: OrderedBookNode[];
}

export interface StoryOutline {
  series: OrderedSeriesNode[];
  unplacedBooks: OrderedBookNode[];
  unplacedChapters: OrderedChapterNode[];
  unplacedScenes: StoryEntity[];
  characters: StoryEntity[];
  locations: StoryEntity[];
  factions: StoryEntity[];
  techAndProps: StoryEntity[];
  audio: StoryEntity[];
  art: StoryEntity[];
  legal: StoryEntity[];
  other: StoryEntity[];
}

function getStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function dirname(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(0, slash) : "";
}

function findChapterDraft(
  chapter: StoryEntity,
  index: StoryIndex,
): { draftPath?: string; draftGenerated?: boolean } {
  const explicit = typeof chapter.data.draft_file === "string" ? chapter.data.draft_file : undefined;
  const dir = dirname(chapter.path);
  const candidates = [explicit, dir ? `${dir}/draft.md` : "draft.md"].filter(
    (c): c is string => Boolean(c),
  );
  for (const candidate of candidates) {
    const file = index.files.get(candidate.replace(/\\/g, "/").replace(/^\.\//, ""));
    if (file) {
      const headerGenerated =
        chapter.data.draft_generated === true ||
        /GENERATED\s*[—\-–]\s*do not edit/i.test(file.content.slice(0, 400));
      return { draftPath: file.path, draftGenerated: headerGenerated };
    }
  }
  return {};
}

function buildChapterNode(
  chapterId: string,
  displayNumber: number,
  index: StoryIndex,
  placedSceneIds: Set<string>,
  stateDiffsByChapter: Map<string, StoryEntity>,
): OrderedChapterNode {
  const entity = index.entitiesById.get(chapterId);
  const sceneOrder = entity ? getStringArray(entity.data.scene_order) : [];
  const scenes: OrderedSceneNode[] = sceneOrder.map((sceneId, idx) => {
    placedSceneIds.add(sceneId);
    return {
      displayNumber: idx + 1,
      sceneId,
      entity: index.entitiesById.get(sceneId),
    };
  });

  const draftInfo = entity ? findChapterDraft(entity, index) : {};

  return {
    displayNumber,
    chapterId,
    entity,
    scenes,
    stateDiff: stateDiffsByChapter.get(chapterId),
    ...draftInfo,
  };
}

function buildBookNode(
  bookId: string,
  displayNumber: number,
  index: StoryIndex,
  placedChapterIds: Set<string>,
  placedSceneIds: Set<string>,
  stateDiffsByChapter: Map<string, StoryEntity>,
): OrderedBookNode {
  const entity = index.entitiesById.get(bookId);
  const acts: OrderedActNode[] = [];
  const chapters: OrderedChapterNode[] = [];

  if (entity) {
    const rawActs = Array.isArray(entity.data.acts) ? entity.data.acts : [];
    let chapterCounter = 0;

    if (rawActs.length > 0) {
      for (let actIdx = 0; actIdx < rawActs.length; actIdx++) {
        const rawAct = rawActs[actIdx] as Record<string, unknown>;
        const actId = typeof rawAct.id === "string" ? rawAct.id : `act:unnamed-${actIdx + 1}`;
        const title = typeof rawAct.title === "string" ? rawAct.title : actId;
        const actChapterIds = getStringArray(rawAct.chapter_order);
        const actChapters: OrderedChapterNode[] = [];
        for (const chapterId of actChapterIds) {
          chapterCounter += 1;
          placedChapterIds.add(chapterId);
          actChapters.push(
            buildChapterNode(chapterId, chapterCounter, index, placedSceneIds, stateDiffsByChapter),
          );
        }
        acts.push({
          displayNumber: actIdx + 1,
          actId,
          title,
          chapters: actChapters,
        });
      }
    } else {
      const bookChapterIds = getStringArray(entity.data.chapter_order);
      for (const chapterId of bookChapterIds) {
        chapterCounter += 1;
        placedChapterIds.add(chapterId);
        chapters.push(
          buildChapterNode(chapterId, chapterCounter, index, placedSceneIds, stateDiffsByChapter),
        );
      }
    }
  }

  return {
    displayNumber,
    bookId,
    entity,
    acts,
    chapters,
  };
}

function byTitle(a: StoryEntity, b: StoryEntity): number {
  return a.title.localeCompare(b.title);
}

export function buildStoryOutline(index: StoryIndex): StoryOutline {
  const placedBookIds = new Set<string>();
  const placedChapterIds = new Set<string>();
  const placedSceneIds = new Set<string>();

  const stateDiffsByChapter = new Map<string, StoryEntity>();
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind === "state-diff" && typeof entity.data.chapter_id === "string") {
      stateDiffsByChapter.set(entity.data.chapter_id, entity);
    }
  }

  const seriesEntities = [...index.entitiesByKey.values()].filter((e) => e.kind === "series");
  const series: OrderedSeriesNode[] = seriesEntities.map((seriesEntity) => {
    const bookIds = getStringArray(seriesEntity.data.book_order);
    const books = bookIds.map((bookId, idx) => {
      placedBookIds.add(bookId);
      return buildBookNode(
        bookId,
        idx + 1,
        index,
        placedChapterIds,
        placedSceneIds,
        stateDiffsByChapter,
      );
    });
    return { entity: seriesEntity, books };
  });

  const unplacedBooks: OrderedBookNode[] = [];
  const allBooks = [...index.entitiesByKey.values()]
    .filter((e) => e.kind === "book" && !placedBookIds.has(e.id))
    .sort(byTitle);
  allBooks.forEach((book, idx) => {
    unplacedBooks.push(
      buildBookNode(
        book.id,
        idx + 1,
        index,
        placedChapterIds,
        placedSceneIds,
        stateDiffsByChapter,
      ),
    );
  });

  const unplacedChapters: OrderedChapterNode[] = [];
  const allChapters = [...index.entitiesByKey.values()]
    .filter((e) => e.kind === "chapter" && !placedChapterIds.has(e.id))
    .sort(byTitle);
  allChapters.forEach((chapter, idx) => {
    unplacedChapters.push(
      buildChapterNode(chapter.id, idx + 1, index, placedSceneIds, stateDiffsByChapter),
    );
  });

  const unplacedScenes: StoryEntity[] = [];
  const characters: StoryEntity[] = [];
  const locations: StoryEntity[] = [];
  const factions: StoryEntity[] = [];
  const techAndProps: StoryEntity[] = [];
  const audio: StoryEntity[] = [];
  const art: StoryEntity[] = [];
  const legal: StoryEntity[] = [];
  const other: StoryEntity[] = [];

  for (const entity of index.entitiesByKey.values()) {
    switch (entity.kind) {
      case "scene": {
        const hasChapterId =
          typeof entity.data.chapter_id === "string" && entity.data.chapter_id.trim().length > 0;
        if (!hasChapterId || !placedSceneIds.has(entity.id)) {
          unplacedScenes.push(entity);
        }
        break;
      }
      case "character":
        characters.push(entity);
        break;
      case "location":
        locations.push(entity);
        break;
      case "faction":
        factions.push(entity);
        break;
      case "mech":
      case "prop":
        techAndProps.push(entity);
        break;
      case "audio-bible":
        audio.push(entity);
        break;
      case "art-manifest":
        art.push(entity);
        break;
      case "clearance-registry":
      case "chain-of-title":
      case "rights-and-editions":
        legal.push(entity);
        break;
      case "state-diff":
        if (
          typeof entity.data.chapter_id !== "string" ||
          !index.entitiesById.has(entity.data.chapter_id)
        ) {
          other.push(entity);
        }
        break;
      case "change-set":
        other.push(entity);
        break;
      default:
        break;
    }
  }

  unplacedScenes.sort((a, b) => a.path.localeCompare(b.path));
  characters.sort(byTitle);
  locations.sort(byTitle);
  factions.sort(byTitle);
  techAndProps.sort(byTitle);
  audio.sort(byTitle);
  art.sort(byTitle);
  legal.sort(byTitle);
  other.sort(byTitle);

  return {
    series,
    unplacedBooks,
    unplacedChapters,
    unplacedScenes,
    characters,
    locations,
    factions,
    techAndProps,
    audio,
    art,
    legal,
    other,
  };
}
