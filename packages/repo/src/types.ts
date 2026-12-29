import type { EntityKind } from "@storyboard-editor/schema";

export interface VirtualFile {
  path: string;
  content: string;
}

export interface StoryEntity {
  key: string;
  id: string;
  kind: EntityKind;
  path: string;
  title: string;
  data: Record<string, unknown>;
  body: string;
  rawFrontmatterBlock?: string;
  rawContent: string;
  isJson: boolean;
  canonStatus?: string;
}

export interface NoteAnchor {
  entity_id: string;
  field_path?: string;
  quote?: string;
  start?: number;
  end?: number;
  prefix?: string;
  suffix?: string;
}

export interface NoteReply {
  author: string;
  created_at: string;
  body: string;
}

export interface NoteEntity {
  id: string;
  path: string;
  author: string;
  created_at: string;
  kind: string;
  status: string;
  anchors: NoteAnchor[];
  replies: NoteReply[];
  resolved_by_change_set?: string;
  body: string;
  data: Record<string, unknown>;
  rawContent: string;
}

export interface ReferenceEdge {
  fromKey: string;
  fromId: string;
  fromPath: string;
  fieldPath: string;
  toRaw: string;
  toBaseId: string;
  toVariant?: string;
}

export interface ValidationIssue {
  id: string;
  entityKey?: string;
  entityId?: string;
  entityPath: string;
  severity: "error" | "warning";
  source: "schema" | "graph" | "parse";
  fieldPath?: string;
  message: string;
}

export interface ChapterDraftInfo {
  path: string;
  content: string;
  isGenerated: boolean;
}

export interface StoryIndex {
  files: Map<string, VirtualFile>;
  entitiesByKey: Map<string, StoryEntity>;
  entitiesById: Map<string, StoryEntity>;
  entitiesByPath: Map<string, StoryEntity>;
  subEntityOwners: Map<string, string>;
  declaredVariants: Map<string, Set<string>>;
  notes: NoteEntity[];
  notesByEntityId: Map<string, NoteEntity[]>;
  openNoteCountByEntityId: Map<string, number>;
  reviewsFile?: { path: string; data: unknown; rawContent: string };
  parseIssues: ValidationIssue[];
  forwardRefs: Map<string, ReferenceEdge[]>;
  reverseRefs: Map<string, ReferenceEdge[]>;
}
