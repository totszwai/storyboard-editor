import { createElement, type ReactElement, type TextareaHTMLAttributes, type KeyboardEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { indexStoryFiles, type NoteEntity, type StoryEntity } from "@storyboard-editor/repo";
import { NotesPanel } from "../notes-panel/NotesPanel.js";
import { NotesInbox } from "../notes-inbox/NotesInbox.js";
import { NoteReplyInput } from "../notes-panel/NoteReplyInput.js";
import { SuggestionCard } from "../prose-pane/SuggestionCard.js";

const hooks = vi.hoisted(() => ({ direct: false }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useRef: (initial: unknown) => hooks.direct ? { current: initial } : actual.useRef(initial),
    useLayoutEffect: (effect: () => void, deps: unknown[]) => hooks.direct ? undefined : actual.useLayoutEffect(effect, deps),
  };
});

const noop = () => {};
const note: NoteEntity = {
  id: "note:one",
  path: ".notes/one.md",
  author: "muse",
  created_at: "2026-12-29T12:00:00Z",
  kind: "review",
  status: "open",
  anchors: [{ entity_id: "char:one" }],
  replies: [],
  body: "Check this line.",
  data: {},
  rawContent: "",
};
const entity: StoryEntity = {
  key: "char:one", id: "char:one", kind: "character", path: "bible/one.md",
  title: "One", data: {}, body: "", rawContent: "", isJson: false,
};

describe("note replies", () => {
  it("renders a multiline reply box on the notes panel, inbox and suggestion card", () => {
    const panel = createElement(NotesPanel, {
      entity, index: indexStoryFiles([]), notes: [note], resolutions: new Map(), author: "eric",
      onClearDraftTarget: noop, onCreateNote: noop, onReplyNote: noop, onEditNote: noop,
      onSetNoteStatus: noop, onUpdateAnchorPath: noop,
      read: { reader: "eric", expandedIds: new Set<string>(), onSetExpanded: () => {}, onSetNoteRead: () => {} },
    });
    const index = { ...indexStoryFiles([]), notes: [note] };
    const inbox = createElement(NotesInbox, {
      index, resolutions: new Map(), onNavigateEntity: noop, author: "eric", onReplyNote: noop, onEditNote: noop,
      onSetNoteStatus: noop, onUpdateAnchorPath: noop,
      read: { reader: "eric", expandedIds: new Set<string>(), onSetExpanded: () => {}, onSetNoteRead: () => {} }, onMarkNotesRead: noop,
    });
    const suggestion = createElement(SuggestionCard, {
      note, quote: "Old", isStale: false, onAccept: noop, onReject: noop,
    });
    for (const element of [panel, inbox, suggestion]) {
      const html = renderToStaticMarkup(element);
      expect(html).toMatch(/<textarea[^>]*rows="3"[^>]*class="field-input field-input-xs note-reply-input"/);
    }
  });

  it("submits with Ctrl+Enter or Cmd+Enter and keeps existing Enter behaviour", () => {
    const onSubmit = vi.fn();
    hooks.direct = true;
    try {
      for (const submitOnEnter of [true, false]) {
        const element = NoteReplyInput({ value: "Hello", placeholder: "Reply", onChange: noop, onSubmit, submitOnEnter }) as ReactElement<TextareaHTMLAttributes<HTMLTextAreaElement>>;
        const press = (keys: { key?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => {
          onSubmit.mockClear();
          const preventDefault = vi.fn();
          element.props.onKeyDown?.({ key: "Enter", ...keys, preventDefault } as unknown as KeyboardEvent<HTMLTextAreaElement>);
          return onSubmit.mock.calls.length;
        };
        expect(press({ ctrlKey: true })).toBe(1);
        expect(press({ metaKey: true })).toBe(1);
        expect(press({})).toBe(submitOnEnter ? 1 : 0);
        expect(press({ shiftKey: true })).toBe(0);
        expect(press({ key: "a", ctrlKey: true })).toBe(0);
      }
    } finally {
      hooks.direct = false;
    }
  });
});
