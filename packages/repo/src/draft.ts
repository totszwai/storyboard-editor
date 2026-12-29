import { resolveSceneProse } from "./prose.js";
import type { StoryEntity, StoryIndex, VirtualFile } from "./types.js";

function dirname(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(0, slash) : "";
}

export function resolveChapterDraftPath(chapter: StoryEntity): string {
  const dir = dirname(chapter.path);
  const explicit = typeof chapter.data.draft_file === "string" ? chapter.data.draft_file.trim() : "";
  if (explicit) {
    const cleaned = explicit.replace(/\\/g, "/").replace(/^\.\//, "");
    if (cleaned.includes("/")) return cleaned;
    return dir ? `${dir}/${cleaned}` : cleaned;
  }
  return dir ? `${dir}/draft.md` : "draft.md";
}

/**
 * Generates a chapter's read-only `draft.md` by stitching its scenes' prose in `scene_order`.
 */
export function generateChapterDraft(
  chapter: StoryEntity,
  index: StoryIndex,
  sceneOrderOverride?: string[],
): VirtualFile {
  const sceneOrder = sceneOrderOverride ?? (
    Array.isArray(chapter.data.scene_order)
      ? chapter.data.scene_order.filter((id): id is string => typeof id === "string")
      : []
  );

  const sourceList = sceneOrder.length > 0 ? sceneOrder.join(", ") : "(none)";
  const header = `<!-- GENERATED — do not edit. Source scenes: ${sourceList} -->`;
  const titleLine = `# ${chapter.title}`;

  const sections: string[] = [];
  for (const sceneId of sceneOrder) {
    const scene = index.entitiesById.get(sceneId);
    if (!scene) continue;
    const resolved = resolveSceneProse(scene, index);
    const trimmed = resolved.prose.trim();
    if (trimmed) {
      sections.push(trimmed);
    }
  }

  const body = sections.length > 0 ? sections.join("\n\n---\n\n") : "";
  const content = body ? `${header}\n\n${titleLine}\n\n${body}\n` : `${header}\n\n${titleLine}\n`;

  return {
    path: resolveChapterDraftPath(chapter),
    content,
  };
}
