import { createSchemaValidator } from "@storyboard-editor/schema";
import { resolveProseFilePath } from "./prose.js";
import type { StoryIndex, ValidationIssue } from "./types.js";

export function validateStoryIndex(index: StoryIndex): ValidationIssue[] {
  const issues: ValidationIssue[] = [...index.parseIssues];
  const validator = createSchemaValidator();
  let counter = 0;
  const nextId = (prefix: string) => `${prefix}:${++counter}`;

  // 1. Ajv schema validation for all indexed entities
  for (const entity of index.entitiesByKey.values()) {
    const schemaErrors = validator.validate(entity.kind, entity.data);
    for (const err of schemaErrors) {
      issues.push({
        id: nextId("schema"),
        entityKey: entity.key,
        entityId: entity.id || undefined,
        entityPath: entity.path,
        severity: "error",
        source: "schema",
        fieldPath: err.path,
        message: `${err.path}: ${err.message}`,
      });
    }
  }

  // 2. Validate .notes/*.md if present
  for (const note of index.notes) {
    const noteErrors = validator.validate("note", note.data);
    for (const err of noteErrors) {
      issues.push({
        id: nextId("schema-note"),
        entityId: note.id,
        entityPath: note.path,
        severity: "error",
        source: "schema",
        fieldPath: err.path,
        message: `${err.path}: ${err.message}`,
      });
    }
  }

  // 3. Validate .story-editor/reviews.json if present
  if (index.reviewsFile) {
    const revErrors = validator.validate("reviews", index.reviewsFile.data);
    for (const err of revErrors) {
      issues.push({
        id: nextId("schema-reviews"),
        entityPath: index.reviewsFile.path,
        severity: "error",
        source: "schema",
        fieldPath: err.path,
        message: `${err.path}: ${err.message}`,
      });
    }
  }

  // 4. Graph check: dangling IDs & undeclared @variants
  for (const [entityKey, edges] of index.forwardRefs.entries()) {
    const entity = index.entitiesByKey.get(entityKey);
    if (!entity) continue;

    for (const edge of edges) {
      const targetExists =
        index.entitiesById.has(edge.toBaseId) || index.subEntityOwners.has(edge.toBaseId);

      if (!targetExists) {
        issues.push({
          id: nextId("dangling"),
          entityKey: entity.key,
          entityId: entity.id,
          entityPath: entity.path,
          severity: "error",
          source: "graph",
          fieldPath: edge.fieldPath,
          message: `Dangling reference "${edge.toRaw}" at ${edge.fieldPath}`,
        });
        continue;
      }

      if (edge.toVariant) {
        // Ignore the entity's own visual_anchor.variants declaration
        if (edge.toBaseId === entity.id && edge.fieldPath.startsWith("visual_anchor.variants")) {
          continue;
        }
        const declared = index.declaredVariants.get(edge.toBaseId);
        if (!declared || !declared.has(edge.toRaw)) {
          issues.push({
            id: nextId("variant"),
            entityKey: entity.key,
            entityId: entity.id,
            entityPath: entity.path,
            severity: "error",
            source: "graph",
            fieldPath: edge.fieldPath,
            message: `Undeclared variant "${edge.toRaw}" (not listed in ${edge.toBaseId} visual_anchor.variants)`,
          });
        }
      }
    }
  }

  // 5. Graph check: scene in multiple chapters' scene_order + chapter_id vs scene_order consistency
  const sceneOwners = new Map<string, { chapterKey: string; chapterId: string; chapterPath: string }[]>();

  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind !== "chapter") continue;
    const order = Array.isArray(entity.data.scene_order) ? entity.data.scene_order : [];
    for (const sceneId of order) {
      if (typeof sceneId !== "string") continue;
      const list = sceneOwners.get(sceneId) ?? [];
      list.push({ chapterKey: entity.key, chapterId: entity.id, chapterPath: entity.path });
      sceneOwners.set(sceneId, list);
    }
  }

  for (const [sceneId, chapters] of sceneOwners.entries()) {
    if (chapters.length > 1) {
      const names = chapters.map((c) => c.chapterId).join(", ");
      const sceneEntity = index.entitiesById.get(sceneId);
      issues.push({
        id: nextId("dup-scene"),
        entityKey: sceneEntity?.key ?? chapters[0].chapterKey,
        entityId: sceneId,
        entityPath: sceneEntity?.path ?? chapters[0].chapterPath,
        severity: "error",
        source: "graph",
        fieldPath: "scene_order",
        message: `Scene "${sceneId}" appears in multiple chapters' scene_order: ${names}`,
      });
    }
  }

  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind !== "scene") continue;

    // Missing prose_file check
    const proseFile = typeof entity.data.prose_file === "string" ? entity.data.prose_file.trim() : "";
    if (proseFile && !resolveProseFilePath(entity.path, proseFile, index)) {
      issues.push({
        id: nextId("prose"),
        entityKey: entity.key,
        entityId: entity.id,
        entityPath: entity.path,
        severity: "error",
        source: "graph",
        fieldPath: "prose_file",
        message: `Missing prose_file "${proseFile}"`,
      });
    }

    // chapter_id vs scene_order check
    const declaredChapterId =
      typeof entity.data.chapter_id === "string" ? entity.data.chapter_id.trim() : "";
    const owners = sceneOwners.get(entity.id) ?? [];

    if (declaredChapterId) {
      const ownerMatch = owners.some((c) => c.chapterId === declaredChapterId);
      if (!ownerMatch && index.entitiesById.has(declaredChapterId)) {
        issues.push({
          id: nextId("order-mismatch"),
          entityKey: entity.key,
          entityId: entity.id,
          entityPath: entity.path,
          severity: "error",
          source: "graph",
          fieldPath: "chapter_id",
          message: `Scene "${entity.id}" has chapter_id "${declaredChapterId}", but is not in ${declaredChapterId}.scene_order`,
        });
      }
    } else if (owners.length > 0) {
      issues.push({
        id: nextId("order-mismatch"),
        entityKey: entity.key,
        entityId: entity.id,
        entityPath: entity.path,
        severity: "warning",
        source: "graph",
        fieldPath: "chapter_id",
        message: `Scene "${entity.id}" is in ${owners[0].chapterId}.scene_order but has no chapter_id`,
      });
    }
  }

  return issues;
}
