import { randomUUID } from "node:crypto";
import type { AutoCommitter } from "./autoCommit.js";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import {
  indexStoryFiles,
  type StoryIndex,
  type VirtualFile,
} from "@storyboard-editor/repo";
import { loadStoryFilesFromDisk } from "@storyboard-editor/repo/node";
import {
  PENDING_FILE_PATH,
  REVIEWS_FILE_PATH,
  createEmptyPendingChanges,
  parsePendingChanges,
  parseReviewsMap,
  recordEntityEdit,
  recordMove,
  recordNoteActivity,
  serializePendingChanges,
  serializeReviewsMap,
  type NoteActivityAction,
  type PendingChangesState,
  type RecordEntityEditParams,
  type RecordMoveParams,
  type ReviewsMap,
} from "@storyboard-editor/changes";

export interface StoryRepoContextOptions {
  repoRoot: string;
  readonly?: boolean;
  notesOnly?: boolean;
}

export class StoryRepoContext {
  readonly repoRoot: string;
  readonly readonly: boolean;
  readonly notesOnly: boolean;
  autoCommit: AutoCommitter | null = null;

  constructor(options: StoryRepoContextOptions) {
    this.repoRoot = resolve(options.repoRoot);
    this.readonly = Boolean(options.readonly);
    this.notesOnly = Boolean(options.notesOnly);
  }

  resolveSafePath(relPath: string): string {
    const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const absPath = resolve(this.repoRoot, normalized);
    const rel = relative(this.repoRoot, absPath);
    if (rel.startsWith("..") || rel.includes("/../") || rel.includes("\\..\\") || resolve(absPath) === this.repoRoot) {
      throw new Error(`Path escapes repository root: "${relPath}"`);
    }
    return absPath;
  }

  loadIndex(): StoryIndex {
    const files = loadStoryFilesFromDisk(this.repoRoot);
    return indexStoryFiles(files);
  }

  readTextFile(relPath: string): string | null {
    const absPath = this.resolveSafePath(relPath);
    if (!existsSync(absPath)) return null;
    return readFileSync(absPath, "utf8");
  }

  writeFileAtomic(relPath: string, content: string): void {
    if (this.readonly) {
      throw new Error("Server is running in --readonly mode; writes are disabled.");
    }
    const absPath = this.resolveSafePath(relPath);
    const dir = dirname(absPath);
    mkdirSync(dir, { recursive: true });
    const tempPath = `${absPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tempPath, content, "utf8");
      renameSync(tempPath, absPath);
    } catch (err) {
      try {
        if (existsSync(tempPath)) unlinkSync(tempPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
    this.autoCommit?.notifyWrite();
  }

  writeVirtualFiles(files: VirtualFile[]): void {
    for (const file of files) {
      this.writeFileAtomic(file.path, file.content);
    }
  }

  loadReviews(): ReviewsMap {
    const raw = this.readTextFile(REVIEWS_FILE_PATH);
    if (!raw) return {};
    try {
      return parseReviewsMap(JSON.parse(raw));
    } catch {
      return {};
    }
  }

  saveReviews(reviews: ReviewsMap): void {
    this.writeFileAtomic(REVIEWS_FILE_PATH, serializeReviewsMap(reviews));
  }

  loadPending(): PendingChangesState {
    const raw = this.readTextFile(PENDING_FILE_PATH);
    if (!raw) return createEmptyPendingChanges();
    return parsePendingChanges(raw);
  }

  savePending(state: PendingChangesState): void {
    this.writeFileAtomic(PENDING_FILE_PATH, serializePendingChanges(state));
  }

  appendPendingEdit(params: RecordEntityEditParams): void {
    const current = this.loadPending();
    const next = recordEntityEdit(current, params);
    this.savePending(next);
  }

  appendPendingMove(params: RecordMoveParams): void {
    const current = this.loadPending();
    const next = recordMove(current, params);
    this.savePending(next);
  }

  appendPendingNote(params: {
    noteId: string;
    filePath: string;
    action: NoteActivityAction;
    author: string;
    before: unknown;
    after: unknown;
    timestamp?: string;
    note?: string;
  }): void {
    const current = this.loadPending();
    const next = recordNoteActivity(current, params);
    this.savePending(next);
  }
}
