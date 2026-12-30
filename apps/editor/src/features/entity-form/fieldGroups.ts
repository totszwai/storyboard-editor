import type { JsonSchemaObject } from "@storyboard-editor/schema";

export interface FieldGroup {
  id: string;
  label: string;
  keys: string[];
  defaultCollapsed: boolean;
}

const ART_ENTITY_KINDS = new Set(["character", "location", "mech", "prop"]);

export const METADATA_FIELDS = new Set([
  "id",
  "revision",
  "updated_at",
  "updated_by",
  "canon_status",
  "last_reviewed_revision",
  "last_reviewed_by",
  "last_reviewed_at",
]);

export const DEPRECATED_REVIEW_FIELDS = new Set([
  "last_reviewed_revision",
  "last_reviewed_by",
  "last_reviewed_at",
]);

export function formatFieldGroupLabel(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function groupEntityFields(
  orderedKeys: string[],
  propSchemas: Record<string, { raw: JsonSchemaObject; resolved: JsonSchemaObject }>,
  entityData: Record<string, unknown>,
  entityKind: string,
): FieldGroup[] {
  const coreKeys: string[] = [];
  const objectGroups: FieldGroup[] = [];
  const metadataKeys: string[] = [];

  for (const key of orderedKeys) {
    if (DEPRECATED_REVIEW_FIELDS.has(key)) {
      if (entityData[key] !== undefined) metadataKeys.push(key);
      continue;
    }
    if (key === "asset_refs" && ART_ENTITY_KINDS.has(entityKind)) continue;
    if (METADATA_FIELDS.has(key)) {
      metadataKeys.push(key);
      continue;
    }
    const resolved = propSchemas[key]?.resolved;
    const isObject =
      resolved?.type === "object" ||
      (resolved?.type === undefined &&
        entityData[key] !== null &&
        typeof entityData[key] === "object" &&
        !Array.isArray(entityData[key]));

    if (isObject) {
      objectGroups.push({
        id: `group:${key}`,
        label: formatFieldGroupLabel(key),
        keys: [key],
        defaultCollapsed: false,
      });
    } else {
      coreKeys.push(key);
    }
  }

  const groups: FieldGroup[] = [];
  if (coreKeys.length > 0) {
    groups.push({
      id: "group:core",
      label: entityKind === "scene" ? "Story" : "Details",
      keys: coreKeys,
      defaultCollapsed: false,
    });
  }
  groups.push(...objectGroups);
  if (metadataKeys.length > 0) {
    groups.push({
      id: "group:metadata",
      label: "Metadata",
      keys: metadataKeys,
      defaultCollapsed: true,
    });
  }
  return groups;
}
