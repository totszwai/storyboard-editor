import { generateChapterDraft } from "./draft.js";
import { buildStoryOutline } from "./order.js";
import type { StoryEntity, StoryIndex, VirtualFile } from "./types.js";
import { bumpEntityMeta, serializeEntityFile } from "./writer.js";

export interface ReorderMoveRecord {
  op: "move";
  entity_id: string;
  file_path?: string;
  from_parent: string;
  to_parent: string;
  from_index: number;
  to_index: number;
  author: string;
  timestamp: string;
}

export interface ReorderResult {
  updatedFiles: VirtualFile[];
  move: ReorderMoveRecord;
  reviewFlags: string[];
}

function getStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(index, length));
}

function findSceneOwner(
  sceneId: string,
  index: StoryIndex,
): { chapter: StoryEntity; fromIndex: number } | null {
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind !== "chapter") continue;
    const order = getStringArray(entity.data.scene_order);
    const pos = order.indexOf(sceneId);
    if (pos >= 0) return { chapter: entity, fromIndex: pos };
  }
  return null;
}

export interface MoveSceneParams {
  sceneId: string;
  toChapterId: string | "unplaced";
  toIndex: number;
  author: string;
  nowIso?: string;
}

export function moveScene(index: StoryIndex, params: MoveSceneParams): ReorderResult {
  const timestamp = params.nowIso ?? new Date().toISOString();
  const scene = index.entitiesById.get(params.sceneId);
  if (!scene || scene.kind !== "scene") {
    throw new Error(`Scene "${params.sceneId}" not found`);
  }

  const owner = findSceneOwner(params.sceneId, index);
  const fromParent = owner ? owner.chapter.id : "unplaced";
  let fromIndex = owner ? owner.fromIndex : 0;
  if (!owner) {
    const outline = buildStoryOutline(index);
    const unplacedIdx = outline.unplacedScenes.findIndex((s) => s.id === params.sceneId);
    fromIndex = unplacedIdx >= 0 ? unplacedIdx : 0;
  }

  const toParent = params.toChapterId;
  const updatedFiles: VirtualFile[] = [];
  const reviewFlags: string[] = [];

  // Case 1: Reorder within the same chapter — touch ONLY that chapter's scene_order + draft.md
  if (fromParent === toParent && fromParent !== "unplaced" && owner) {
    const order = [...getStringArray(owner.chapter.data.scene_order)];
    order.splice(fromIndex, 1);
    const targetIdx = clampIndex(params.toIndex, order.length);
    order.splice(targetIdx, 0, params.sceneId);

    const nextChapterData = {
      ...owner.chapter.data,
      scene_order: order,
      draft_generated: true,
    };
    const { data: bumpedChapter } = bumpEntityMeta(nextChapterData, params.author, timestamp);
    updatedFiles.push(serializeEntityFile(owner.chapter, bumpedChapter));
    updatedFiles.push(generateChapterDraft(owner.chapter, index, order));

    return {
      updatedFiles,
      move: {
        op: "move",
        entity_id: params.sceneId,
        file_path: scene.path,
        from_parent: fromParent,
        to_parent: toParent,
        from_index: fromIndex,
        to_index: targetIdx,
        author: params.author,
        timestamp,
      },
      reviewFlags,
    };
  }

  // Case 2: No-op unplaced -> unplaced
  if (fromParent === "unplaced" && toParent === "unplaced") {
    return {
      updatedFiles: [],
      move: {
        op: "move",
        entity_id: params.sceneId,
        file_path: scene.path,
        from_parent: "unplaced",
        to_parent: "unplaced",
        from_index: fromIndex,
        to_index: fromIndex,
        author: params.author,
        timestamp,
      },
      reviewFlags: [],
    };
  }

  // Remove from source chapter if placed
  if (owner) {
    const nextFromOrder = getStringArray(owner.chapter.data.scene_order).filter(
      (id) => id !== params.sceneId,
    );
    const nextFromData = {
      ...owner.chapter.data,
      scene_order: nextFromOrder,
      draft_generated: true,
    };
    const { data: bumpedFrom } = bumpEntityMeta(nextFromData, params.author, timestamp);
    updatedFiles.push(serializeEntityFile(owner.chapter, bumpedFrom));
    updatedFiles.push(generateChapterDraft(owner.chapter, index, nextFromOrder));
    reviewFlags.push(`state-diff-review:${owner.chapter.id}`);
  }

  // Insert into target chapter if not moving to unplaced
  let finalToIndex = 0;
  if (toParent !== "unplaced") {
    const toChapter = index.entitiesById.get(toParent);
    if (!toChapter || toChapter.kind !== "chapter") {
      throw new Error(`Target chapter "${toParent}" not found`);
    }
    const nextToOrder = getStringArray(toChapter.data.scene_order).filter(
      (id) => id !== params.sceneId,
    );
    finalToIndex = clampIndex(params.toIndex, nextToOrder.length);
    nextToOrder.splice(finalToIndex, 0, params.sceneId);

    const nextToData = {
      ...toChapter.data,
      scene_order: nextToOrder,
      draft_generated: true,
    };
    const { data: bumpedTo } = bumpEntityMeta(nextToData, params.author, timestamp);
    updatedFiles.push(serializeEntityFile(toChapter, bumpedTo));
    updatedFiles.push(generateChapterDraft(toChapter, index, nextToOrder));
    reviewFlags.push(`state-diff-review:${toChapter.id}`);
  }

  // Update scene's chapter_id (set or drop) while keeping prose body byte-for-byte
  const nextSceneData: Record<string, unknown> = { ...scene.data };
  if (toParent === "unplaced") {
    delete nextSceneData.chapter_id;
  } else {
    nextSceneData.chapter_id = toParent;
  }
  const { data: bumpedScene } = bumpEntityMeta(nextSceneData, params.author, timestamp);
  updatedFiles.push(serializeEntityFile(scene, bumpedScene));

  return {
    updatedFiles,
    move: {
      op: "move",
      entity_id: params.sceneId,
      file_path: scene.path,
      from_parent: fromParent,
      to_parent: toParent,
      from_index: fromIndex,
      to_index: finalToIndex,
      author: params.author,
      timestamp,
    },
    reviewFlags,
  };
}

interface ChapterLocation {
  book: StoryEntity;
  actId?: string;
  actIndex?: number;
  fromIndex: number;
}

function findChapterOwner(chapterId: string, index: StoryIndex): ChapterLocation | null {
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind !== "book") continue;
    const rawActs = Array.isArray(entity.data.acts) ? entity.data.acts : [];
    if (rawActs.length > 0) {
      for (let actIdx = 0; actIdx < rawActs.length; actIdx++) {
        const act = rawActs[actIdx] as Record<string, unknown>;
        const order = getStringArray(act.chapter_order);
        const pos = order.indexOf(chapterId);
        if (pos >= 0) {
          return {
            book: entity,
            actId: typeof act.id === "string" ? act.id : undefined,
            actIndex: actIdx,
            fromIndex: pos,
          };
        }
      }
    } else {
      const order = getStringArray(entity.data.chapter_order);
      const pos = order.indexOf(chapterId);
      if (pos >= 0) {
        return { book: entity, fromIndex: pos };
      }
    }
  }
  return null;
}

export interface MoveChapterParams {
  chapterId: string;
  toBookId: string;
  toActId?: string;
  toIndex: number;
  author: string;
  nowIso?: string;
}

export function moveChapter(index: StoryIndex, params: MoveChapterParams): ReorderResult {
  const timestamp = params.nowIso ?? new Date().toISOString();
  const chapter = index.entitiesById.get(params.chapterId);
  if (!chapter || chapter.kind !== "chapter") {
    throw new Error(`Chapter "${params.chapterId}" not found`);
  }

  const targetBook = index.entitiesById.get(params.toBookId);
  if (!targetBook || targetBook.kind !== "book") {
    throw new Error(`Book "${params.toBookId}" not found`);
  }

  const source = findChapterOwner(params.chapterId, index);
  const fromParent = source ? (source.actId ?? source.book.id) : "unplaced";
  const fromIndex = source ? source.fromIndex : 0;

  const targetActs = Array.isArray(targetBook.data.acts)
    ? (structuredClone(targetBook.data.acts) as Array<Record<string, unknown>>)
    : [];
  const targetHasActs = targetActs.length > 0;
  const targetActIndex = targetHasActs
    ? targetActs.findIndex((a) => a.id === params.toActId)
    : -1;
  if (targetHasActs && targetActIndex < 0) {
    throw new Error(`Act "${params.toActId ?? ""}" not found in book "${params.toBookId}"`);
  }

  const toParent = targetHasActs ? (targetActs[targetActIndex].id as string) : targetBook.id;
  const updatedFiles: VirtualFile[] = [];

  const sameBook = source && source.book.id === targetBook.id;

  if (sameBook && source) {
    const nextBookData: Record<string, unknown> = structuredClone(targetBook.data);
    let finalToIndex = 0;

    if (targetHasActs) {
      const acts = nextBookData.acts as Array<Record<string, unknown>>;
      if (source.actIndex !== undefined) {
        const fromOrder = getStringArray(acts[source.actIndex].chapter_order);
        fromOrder.splice(fromIndex, 1);
        acts[source.actIndex].chapter_order = fromOrder;
      }
      const toOrder = getStringArray(acts[targetActIndex].chapter_order).filter(
        (id) => id !== params.chapterId,
      );
      finalToIndex = clampIndex(params.toIndex, toOrder.length);
      toOrder.splice(finalToIndex, 0, params.chapterId);
      acts[targetActIndex].chapter_order = toOrder;
      delete nextBookData.chapter_order;
    } else {
      const order = getStringArray(nextBookData.chapter_order);
      order.splice(fromIndex, 1);
      finalToIndex = clampIndex(params.toIndex, order.length);
      order.splice(finalToIndex, 0, params.chapterId);
      nextBookData.chapter_order = order;
    }

    const { data: bumpedBook } = bumpEntityMeta(nextBookData, params.author, timestamp);
    updatedFiles.push(serializeEntityFile(targetBook, bumpedBook));

    if (targetHasActs && source.actId !== toParent) {
      const nextChapterData = { ...chapter.data, act_id: toParent };
      const { data: bumpedChapter } = bumpEntityMeta(nextChapterData, params.author, timestamp);
      updatedFiles.push(serializeEntityFile(chapter, bumpedChapter));
    }

    return {
      updatedFiles,
      move: {
        op: "move",
        entity_id: params.chapterId,
        file_path: chapter.path,
        from_parent: fromParent,
        to_parent: toParent,
        from_index: fromIndex,
        to_index: finalToIndex,
        author: params.author,
        timestamp,
      },
      reviewFlags: [],
    };
  }

  // Moving across different books (or from unplaced into a book)
  if (source) {
    const nextFromBookData: Record<string, unknown> = structuredClone(source.book.data);
    if (source.actIndex !== undefined && Array.isArray(nextFromBookData.acts)) {
      const acts = nextFromBookData.acts as Array<Record<string, unknown>>;
      acts[source.actIndex].chapter_order = getStringArray(
        acts[source.actIndex].chapter_order,
      ).filter((id) => id !== params.chapterId);
      delete nextFromBookData.chapter_order;
    } else {
      nextFromBookData.chapter_order = getStringArray(nextFromBookData.chapter_order).filter(
        (id) => id !== params.chapterId,
      );
    }
    const { data: bumpedFromBook } = bumpEntityMeta(nextFromBookData, params.author, timestamp);
    updatedFiles.push(serializeEntityFile(source.book, bumpedFromBook));
  }

  const nextToBookData: Record<string, unknown> = structuredClone(targetBook.data);
  let finalToIndex = 0;
  if (targetHasActs) {
    const acts = nextToBookData.acts as Array<Record<string, unknown>>;
    const toOrder = getStringArray(acts[targetActIndex].chapter_order).filter(
      (id) => id !== params.chapterId,
    );
    finalToIndex = clampIndex(params.toIndex, toOrder.length);
    toOrder.splice(finalToIndex, 0, params.chapterId);
    acts[targetActIndex].chapter_order = toOrder;
    delete nextToBookData.chapter_order;
  } else {
    const toOrder = getStringArray(nextToBookData.chapter_order).filter(
      (id) => id !== params.chapterId,
    );
    finalToIndex = clampIndex(params.toIndex, toOrder.length);
    toOrder.splice(finalToIndex, 0, params.chapterId);
    nextToBookData.chapter_order = toOrder;
  }
  const { data: bumpedToBook } = bumpEntityMeta(nextToBookData, params.author, timestamp);
  updatedFiles.push(serializeEntityFile(targetBook, bumpedToBook));

  const nextChapterData: Record<string, unknown> = {
    ...chapter.data,
    book_id: targetBook.id,
  };
  if (targetHasActs) {
    nextChapterData.act_id = toParent;
  } else {
    delete nextChapterData.act_id;
  }
  const { data: bumpedChapter } = bumpEntityMeta(nextChapterData, params.author, timestamp);
  updatedFiles.push(serializeEntityFile(chapter, bumpedChapter));

  return {
    updatedFiles,
    move: {
      op: "move",
      entity_id: params.chapterId,
      file_path: chapter.path,
      from_parent: fromParent,
      to_parent: toParent,
      from_index: fromIndex,
      to_index: finalToIndex,
      author: params.author,
      timestamp,
    },
    reviewFlags: [],
  };
}

export interface ReorderBookParams {
  seriesId: string;
  bookId: string;
  toIndex: number;
  author: string;
  nowIso?: string;
}

export function reorderBookInSeries(
  index: StoryIndex,
  params: ReorderBookParams,
): ReorderResult {
  const timestamp = params.nowIso ?? new Date().toISOString();
  const series = index.entitiesById.get(params.seriesId);
  if (!series || series.kind !== "series") {
    throw new Error(`Series "${params.seriesId}" not found`);
  }

  const order = [...getStringArray(series.data.book_order)];
  const fromIndex = order.indexOf(params.bookId);
  if (fromIndex < 0) {
    throw new Error(`Book "${params.bookId}" is not in ${params.seriesId}.book_order`);
  }

  order.splice(fromIndex, 1);
  const finalToIndex = clampIndex(params.toIndex, order.length);
  order.splice(finalToIndex, 0, params.bookId);

  const { data: bumpedSeries } = bumpEntityMeta(
    { ...series.data, book_order: order },
    params.author,
    timestamp,
  );
  const book = index.entitiesById.get(params.bookId);

  return {
    updatedFiles: [serializeEntityFile(series, bumpedSeries)],
    move: {
      op: "move",
      entity_id: params.bookId,
      ...(book ? { file_path: book.path } : {}),
      from_parent: series.id,
      to_parent: series.id,
      from_index: fromIndex,
      to_index: finalToIndex,
      author: params.author,
      timestamp,
    },
    reviewFlags: [],
  };
}
