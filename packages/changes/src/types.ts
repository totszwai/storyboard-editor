export interface EditChangeItem {
  op?: "edit";
  entity_id: string;
  file_path?: string;
  base_revision?: number;
  new_revision?: number;
  field_path: string;
  before: unknown;
  after: unknown;
  author: string;
  timestamp: string;
  note?: string;
}

export interface MoveChangeItem {
  op: "move";
  entity_id: string;
  file_path?: string;
  from_parent: string;
  to_parent: string;
  from_index: number;
  to_index: number;
  author: string;
  timestamp: string;
  note?: string;
}

export type ChangeItem = EditChangeItem | MoveChangeItem;

export interface ChangeSetPayload {
  id: string;
  repo_slug: string;
  created_at: string;
  author: string;
  target_agent?: string;
  notify?: string[];
  summary_note?: string;
  changes: ChangeItem[];
  review_flags?: string[];
}

export interface PendingChangesState {
  items: ChangeItem[];
  reviewFlags: string[];
}

export interface ParticipantConfig {
  id: string;
  name: string;
  webhookUrl: string;
  secret: string;
  enabled: boolean;
}

export interface ReviewCursor {
  last_reviewed_revision: number;
  last_reviewed_at: string;
}

export type ReviewsMap = Record<string, Record<string, ReviewCursor>>;

export interface ReviewEntitySnapshot {
  id: string;
  path: string;
  title: string;
  kind: string;
  revision: number;
  data: Record<string, unknown>;
  body: string;
  legacyLastReviewedRevision?: number;
  /** reviews.json key; differs from id for series-scoped files that reuse the series id. */
  reviewKey?: string;
}

export interface UnreviewedEntity {
  entity: ReviewEntitySnapshot;
  cursorRevision: number;
  cursorSource: "reviews.json" | "legacy" | "none";
}

export interface EntityBaseline {
  data: Record<string, unknown>;
  body: string;
  revision: number;
  source: "git" | "snapshot" | "none";
}

export interface TextDiffLine {
  kind: "context" | "add" | "remove";
  text: string;
}

export interface EntityDiffSummary {
  entity: ReviewEntitySnapshot;
  cursorRevision: number;
  baselineSource: EntityBaseline["source"];
  fieldDeltas: { fieldPath: string; before: unknown; after: unknown }[];
  bodyChanged: boolean;
  bodyBefore?: string;
  bodyAfter?: string;
  bodyDiffLines: TextDiffLine[];
}

export interface WebhookDeliveryResult {
  participantId: string;
  participantName: string;
  webhookUrl: string;
  status: "sent" | "failed" | "skipped";
  httpStatus?: number;
  error?: string;
  corsWarning?: boolean;
  sentHeaders?: string[];
  bodyBytes?: number;
  sentAt: string;
}

export interface ChangeSetLogEntry {
  filePath: string;
  payload: ChangeSetPayload;
  deliveries?: WebhookDeliveryResult[];
}
