import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { indexStoryFiles, type NoteEntity } from "@storyboard-editor/repo";
import { NotesPanel, type NotesPanelProps } from "../notes-panel/NotesPanel.js";

const hooks = vi.hoisted(() => ({ direct: false }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useState: (initial: unknown) => hooks.direct ? [initial, () => {}] : actual.useState(initial),
    useEffect: (effect: () => void, deps?: unknown[]) => hooks.direct ? undefined : actual.useEffect(effect, deps),
    useRef: (initial: unknown) => hooks.direct ? { current: initial } : actual.useRef(initial),
    useLayoutEffect: (effect: () => void, deps?: unknown[]) => hooks.direct ? undefined : actual.useLayoutEffect(effect, deps),
  };
});

const noop = () => {};
const suggestion: NoteEntity = {
  id: "note:suggestion",
  path: ".notes/suggestion.md",
  author: "muse",
  created_at: "2026-12-29T12:00:00Z",
  kind: "suggestion",
  status: "open",
  anchors: [{ entity_id: "scene:mill", field_path: "body", quote: "no mop would ever lift it" }],
  replies: [],
  body: "A small wording change.",
  data: { proposed_text: "no mop could ever lift it", reason: "clarity", severity: "low" },
  rawContent: "",
};

function props(prose = "There, no mop would ever lift it.", note = suggestion): NotesPanelProps {
  const index = indexStoryFiles([
    { path: "chapters/mill/scene-01.md", content: ["---", "id: scene:mill", "title: Mill", "---", "", prose, ""].join("\n") },
  ]);
  return {
    entity: index.entitiesById.get("scene:mill")!,
    index,
    notes: [note],
    resolutions: new Map(),
    author: "eric",
    onClearDraftTarget: noop,
    read: { reader: "eric", expandedIds: new Set<string>(), onSetExpanded: noop, onSetNoteRead: noop },
    onCreateNote: noop,
    onEditNote: vi.fn(), onReplyNote: noop,
    onSetNoteStatus: noop,
    onUpdateAnchorPath: noop,
    onAcceptSuggestion: vi.fn(),
    onRejectSuggestion: vi.fn(),
  };
}

type Button = ReactElement<{ children?: ReactNode; disabled?: boolean; onClick?: () => void }>;

function findButtons(node: ReactNode): Button[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Button["props"]>(child)) return [];
    if (typeof child.type === "function") {
      const render = child.type as (input: unknown) => ReactNode;
      return findButtons(render(child.props));
    }
    const nested = findButtons(child.props.children);
    return child.type === "button" ? [child, ...nested] : nested;
  });
}

function buttons(input: NotesPanelProps) {
  hooks.direct = true;
  try {
    const all = findButtons(NotesPanel(input));
    const find = (label: string) => all.find((button) => button.props.children === label);
    return { accept: find("Accept"), reject: find("Reject") };
  } finally {
    hooks.direct = false;
  }
}

describe("Notes panel suggestions", () => {
  it("shows the preview and calls accept and reject for an open suggestion", () => {
    const input = props();
    const html = renderToStaticMarkup(createElement(NotesPanel, input));
    expect(html).toContain('<del class="suggestion-original">no mop would ever lift it</del>');
    expect(html).toContain('<ins class="suggestion-proposed">no mop could ever lift it</ins>');
    expect(html).toContain('<span class="badge badge-suggestion">clarity</span>');
    expect(html).toContain('<span class="badge">low</span>');
    expect(html).toMatch(/<button[^>]*class="btn btn-xs btn-primary"[^>]*>Accept<\/button>/);

    const { accept, reject } = buttons(input);
    expect(accept?.props.disabled).toBe(false);
    accept!.props.onClick!();
    expect(input.onAcceptSuggestion).toHaveBeenCalledWith(suggestion);
    reject!.props.onClick!();
    expect(input.onRejectSuggestion).toHaveBeenCalledWith(suggestion);
  });

  it("disables Accept with a tooltip when the suggestion is stale", () => {
    const input = props("The passage changed.");
    const html = renderToStaticMarkup(createElement(NotesPanel, input));
    expect(html).toMatch(/<span title="Stale: Quoted text no longer appears[^"]*"><button[^>]*disabled=""[^>]*>Accept<\/button>/);
    const { accept, reject } = buttons(input);
    expect(accept?.props.disabled).toBe(true);
    expect(reject?.props.disabled).toBeUndefined();
  });

  it("shows resolved suggestions without accept and reject actions", () => {
    const resolved: NoteEntity = {
      ...suggestion,
      status: "resolved",
      data: { ...suggestion.data, resolution: "accepted", resolved_by: "eric" },
    };
    const input = props("There, no mop could ever lift it.", resolved);
    expect(renderToStaticMarkup(createElement(NotesPanel, input))).toContain("note-collapsed-line");
    input.read.expandedIds = new Set([resolved.id]);
    const html = renderToStaticMarkup(createElement(NotesPanel, input));
    expect(html).toContain("accepted by eric");
    expect(buttons(input)).toEqual({ accept: undefined, reject: undefined });
  });
});
