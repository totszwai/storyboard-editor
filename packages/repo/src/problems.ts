import { parseEntityId, type IdPrefix } from "@storyboard-editor/schema";
import { canCreateStubSheet } from "./stubs.js";
import type { ValidationIssue } from "./types.js";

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
