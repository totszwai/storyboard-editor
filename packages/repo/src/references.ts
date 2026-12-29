import { parseEntityId } from "@storyboard-editor/schema";
import type { ReferenceEdge, StoryEntity } from "./types.js";

function collectIdsFromValue(
  value: unknown,
  fieldPath: string,
  entity: StoryEntity,
  edges: ReferenceEdge[],
): void {
  if (typeof value === "string") {
    const parsed = parseEntityId(value);
    if (!parsed) return;
    // Skip the entity's own primary id field
    if (fieldPath === "id" && parsed.raw === entity.id) return;
    edges.push({
      fromKey: entity.key,
      fromId: entity.id,
      fromPath: entity.path,
      fieldPath,
      toRaw: parsed.raw,
      toBaseId: parsed.baseId,
      ...(parsed.variant ? { toVariant: parsed.variant } : {}),
    });
    return;
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      collectIdsFromValue(value[index], `${fieldPath}[${index}]`, entity, edges);
    }
    return;
  }

  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = fieldPath ? `${fieldPath}.${key}` : key;
      collectIdsFromValue(nested, nextPath, entity, edges);
    }
  }
}

export function extractEntityReferences(entity: StoryEntity): ReferenceEdge[] {
  const edges: ReferenceEdge[] = [];
  collectIdsFromValue(entity.data, "", entity, edges);
  return edges;
}

export function buildReferenceGraph(
  entitiesByKey: Map<string, StoryEntity>,
  subEntityOwners: Map<string, string>,
): {
  forwardRefs: Map<string, ReferenceEdge[]>;
  reverseRefs: Map<string, ReferenceEdge[]>;
} {
  const forwardRefs = new Map<string, ReferenceEdge[]>();
  const reverseRefs = new Map<string, ReferenceEdge[]>();

  const addReverse = (targetId: string, edge: ReferenceEdge) => {
    const list = reverseRefs.get(targetId);
    if (list) {
      list.push(edge);
    } else {
      reverseRefs.set(targetId, [edge]);
    }
  };

  for (const entity of entitiesByKey.values()) {
    const edges = extractEntityReferences(entity);
    forwardRefs.set(entity.key, edges);

    for (const edge of edges) {
      // Skip self-declarations of sub-entities inside their own owner file
      if (subEntityOwners.get(edge.toBaseId) === entity.key) continue;
      if (edge.toBaseId === entity.id && !edge.toVariant) continue;

      addReverse(edge.toBaseId, edge);
      const ownerKey = subEntityOwners.get(edge.toBaseId);
      if (ownerKey && ownerKey !== entity.key) {
        addReverse(ownerKey, edge);
      }
    }
  }

  return { forwardRefs, reverseRefs };
}
