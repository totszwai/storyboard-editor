import { parseEntityId, type IdPrefix } from "@storyboard-editor/schema";
import { updateMarkdownFrontmatter, type ValidationIssue, type VirtualFile } from "@storyboard-editor/repo";

export interface DanglingReferenceGroup {
  targetId: string;
  prefix: IdPrefix | null;
  slug: string;
  canCreateSheet: boolean;
  count: number;
  issues: ValidationIssue[];
}

export interface FileProblemGroup {
  entityPath: string;
  entityKey?: string;
  errorCount: number;
  warningCount: number;
  bySource: Record<"schema" | "graph" | "parse", ValidationIssue[]>;
  issues: ValidationIssue[];
}

export interface GroupedProblems {
  danglingGroups: DanglingReferenceGroup[];
  fileGroups: FileProblemGroup[];
  totalErrors: number;
  totalWarnings: number;
}

const DANGLING_RE = /^Dangling reference "([^"]+)" at /;

const CREATABLE_PREFIXES = new Set<IdPrefix>(["char", "loc", "faction", "mech", "prop"]);

export function canCreateStubSheet(targetId: string): boolean {
  const parsed = parseEntityId(targetId);
  return Boolean(parsed && CREATABLE_PREFIXES.has(parsed.prefix));
}

export function groupProblems(issues: ValidationIssue[]): GroupedProblems {
  const danglingMap = new Map<string, ValidationIssue[]>();
  const remaining: ValidationIssue[] = [];
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const issue of issues) {
    if (issue.severity === "error") totalErrors += 1;
    else totalWarnings += 1;

    if (issue.source === "graph") {
      const match = DANGLING_RE.exec(issue.message);
      if (match) {
        const rawTarget = match[1];
        const parsed = parseEntityId(rawTarget);
        const baseId = parsed ? parsed.baseId : rawTarget.split("@")[0];
        const list = danglingMap.get(baseId) ?? [];
        list.push(issue);
        danglingMap.set(baseId, list);
        continue;
      }
    }
    remaining.push(issue);
  }

  const danglingGroups: DanglingReferenceGroup[] = [];
  for (const [targetId, groupIssues] of danglingMap.entries()) {
    const parsed = parseEntityId(targetId);
    danglingGroups.push({
      targetId,
      prefix: parsed?.prefix ?? null,
      slug: parsed?.slug ?? targetId,
      canCreateSheet: canCreateStubSheet(targetId),
      count: groupIssues.length,
      issues: groupIssues,
    });
  }
  danglingGroups.sort((a, b) => b.count - a.count || a.targetId.localeCompare(b.targetId));

  const fileMap = new Map<string, FileProblemGroup>();
  for (const issue of remaining) {
    const existing = fileMap.get(issue.entityPath) ?? {
      entityPath: issue.entityPath,
      entityKey: issue.entityKey,
      errorCount: 0,
      warningCount: 0,
      bySource: { schema: [], graph: [], parse: [] },
      issues: [],
    };
    if (issue.severity === "error") existing.errorCount += 1;
    else existing.warningCount += 1;
    existing.bySource[issue.source].push(issue);
    existing.issues.push(issue);
    fileMap.set(issue.entityPath, existing);
  }

  const fileGroups = Array.from(fileMap.values()).sort(
    (a, b) => b.errorCount - a.errorCount || a.entityPath.localeCompare(b.entityPath),
  );

  return {
    danglingGroups,
    fileGroups,
    totalErrors,
    totalWarnings,
  };
}

function slugToDisplayName(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function buildStubSheetFile(
  targetId: string,
  author: string,
  nowIso?: string,
): VirtualFile | null {
  const parsed = parseEntityId(targetId);
  if (!parsed || !CREATABLE_PREFIXES.has(parsed.prefix)) return null;

  const timestamp = nowIso ?? new Date().toISOString();
  const displayName = slugToDisplayName(parsed.slug) || parsed.slug;
  const meta = {
    revision: 1,
    updated_at: timestamp,
    updated_by: author.trim() || "eric",
    canon_status: "draft",
  };

  let path: string;
  let data: Record<string, unknown>;

  switch (parsed.prefix) {
    case "char":
      path = `bible/characters/${parsed.slug}.md`;
      data = {
        id: parsed.baseId,
        name: displayName,
        role: "TBD",
        core_want: "TBD",
        internal_flaw: "TBD",
        visual_anchor: {
          height_cm: 170,
          build: "TBD",
          silhouette_markers: ["marker-1", "marker-2", "marker-3"],
          hex_palette: ["#4A5568", "#CBD5E0"],
          wardrobe_default: "TBD",
        },
        expression_and_voice: {
          mask_vs_real: "TBD",
          speech_rhythm_shift: "TBD",
        },
        ...meta,
      };
      break;
    case "loc":
      path = `bible/locations/${parsed.slug}.md`;
      data = {
        id: parsed.baseId,
        name: displayName,
        visual_anchor: {
          landmarks: ["TBD"],
          sightlines: ["TBD"],
          default_lighting: "TBD",
          default_weather: "TBD",
        },
        ...meta,
      };
      break;
    case "faction":
      path = `bible/factions/${parsed.slug}.md`;
      data = {
        id: parsed.baseId,
        name: displayName,
        motives: ["TBD"],
        resources: ["TBD"],
        ...meta,
      };
      break;
    case "mech":
    case "prop":
      path = `bible/tech-and-props/${parsed.slug}.md`;
      data = {
        id: parsed.baseId,
        kind: parsed.prefix === "mech" ? "mech" : "prop",
        name: displayName,
        visual_anchor: {
          dimensions_m: { height: 1 },
          materials: ["TBD"],
          hex_palette: ["#4A5568", "#CBD5E0"],
        },
        ...meta,
      };
      break;
    default:
      return null;
  }

  const body = `\n# ${displayName}\n\n*Stub sheet created by Storyboard Editor.*\n`;
  const content = updateMarkdownFrontmatter("", data, body);
  return { path, content };
}
