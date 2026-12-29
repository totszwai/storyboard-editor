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
