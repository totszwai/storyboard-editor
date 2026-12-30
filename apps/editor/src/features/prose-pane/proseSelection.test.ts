import { describe, expect, it } from "vitest";
import { domPositionAt, readProseSelection, textOffsetIn } from "./proseSelection.js";

interface FakeNode {
  nodeType: number;
  textContent: string;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  previousSibling: FakeNode | null;
}

// The highlighted prose: <div> "The walk " <mark>"from the training hall"</mark> " to the wing." </div>
function fakeProse() {
  const make = (nodeType: number, textContent: string): FakeNode => ({
    nodeType,
    textContent,
    childNodes: [],
    parentNode: null,
    previousSibling: null,
  });
  const container = make(1, "The walk from the training hall to the wing.");
  const mark = make(1, "from the training hall");
  const texts = [make(3, "The walk "), make(3, "from the training hall"), make(3, " to the wing.")];
  mark.childNodes = [texts[1]!];
  texts[1]!.parentNode = mark;
  container.childNodes = [texts[0]!, mark, texts[2]!];
  texts[0]!.parentNode = container;
  mark.parentNode = container;
  texts[2]!.parentNode = container;
  mark.previousSibling = texts[0]!;
  texts[2]!.previousSibling = mark;
  const asNode = (node: FakeNode) => node as unknown as Node;
  const withContains = Object.assign(container, {
    contains: (node: FakeNode) => node === container || node === mark || texts.includes(node),
  });
  return { container: withContains, mark, texts, asNode };
}

describe("prose selection offsets", () => {
  it("maps DOM positions across highlight marks to prose offsets and back", () => {
    const { container, texts, asNode } = fakeProse();
    expect(textOffsetIn(asNode(container), asNode(texts[1]!), 4)).toBe(13);
    expect(textOffsetIn(asNode(container), asNode(texts[2]!), 3)).toBe(34);
    const position = domPositionAt(asNode(container), 13);
    expect(position?.node).toBe(texts[1]);
    expect(position?.offset).toBe(4);
  });

  it("reads the user's selection inside the highlighted prose as a quote", () => {
    const { container, texts, asNode } = fakeProse();
    const range = {
      startContainer: texts[1],
      startOffset: 0,
      endContainer: texts[2],
      endOffset: 3,
      toString: () => "from the training hall to",
    };
    const selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range } as unknown as Selection;
    expect(readProseSelection(container as unknown as HTMLElement, selection)).toEqual({
      start: 9,
      end: 34,
      quote: "from the training hall to",
    });
    expect(asNode(container)).toBeTruthy();
  });

  it("returns no quote for a collapsed selection or a selection outside the prose", () => {
    const { container } = fakeProse();
    const collapsed = { rangeCount: 1, isCollapsed: true } as unknown as Selection;
    expect(readProseSelection(container as unknown as HTMLElement, collapsed)).toBeNull();
    const outside = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => ({ startContainer: {}, endContainer: {}, toString: () => "elsewhere" }),
    } as unknown as Selection;
    expect(readProseSelection(container as unknown as HTMLElement, outside)).toBeNull();
  });
});
