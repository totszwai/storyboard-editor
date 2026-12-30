export interface ProseSelection {
  start: number;
  end: number;
  quote: string;
}

const TEXT_NODE = 3;

function textLength(node: Node): number {
  return node.textContent?.length ?? 0;
}

function collectTextNodes(node: Node, out: Node[]): void {
  if (node.nodeType === TEXT_NODE) {
    out.push(node);
    return;
  }
  for (const child of Array.from(node.childNodes)) collectTextNodes(child, out);
}

/** Character offset of a DOM position within the container's text, matching the rendered prose. */
export function textOffsetIn(container: Node, node: Node, offset: number): number {
  let total = 0;
  if (node.nodeType === TEXT_NODE) {
    total = offset;
  } else {
    for (const child of Array.from(node.childNodes).slice(0, offset)) total += textLength(child);
  }
  for (let current: Node | null = node; current && current !== container; current = current.parentNode) {
    for (let sibling = current.previousSibling; sibling; sibling = sibling.previousSibling) {
      total += textLength(sibling);
    }
  }
  return total;
}

/** DOM position for a character offset within the container's text. */
export function domPositionAt(container: Node, target: number): { node: Node; offset: number } | null {
  const texts: Node[] = [];
  collectTextNodes(container, texts);
  let remaining = target;
  for (const node of texts) {
    const length = textLength(node);
    if (remaining <= length) return { node, offset: remaining };
    remaining -= length;
  }
  const last = texts[texts.length - 1];
  return last ? { node: last, offset: textLength(last) } : null;
}

/** The user's selection inside the highlighted prose, or null when nothing is selected there. */
export function readProseSelection(container: HTMLElement, selection: Selection | null): ProseSelection | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const start = textOffsetIn(container, range.startContainer, range.startOffset);
  const end = textOffsetIn(container, range.endContainer, range.endOffset);
  const quote = range.toString().trim();
  if (end <= start || !quote) return null;
  return { start, end, quote };
}

/** Re-apply a saved selection after a re-render replaced the prose's text nodes. */
export function restoreProseSelection(container: HTMLElement, saved: ProseSelection): void {
  const start = domPositionAt(container, saved.start);
  const end = domPositionAt(container, saved.end);
  const selection = container.ownerDocument.defaultView?.getSelection();
  if (!start || !end || !selection) return;
  const range = container.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}
