export type FollowEvent = "play" | "skip" | "follow" | "user-scroll" | "note-click" | "stop";

/** Auto-follow stays on until the reader scrolls by hand or clicks a note; Play, skip and Follow turn it back on. */
export function nextFollowState(_isFollowing: boolean, event: FollowEvent): boolean {
  if (event === "user-scroll" || event === "note-click") return false;
  if (event === "stop") return true;
  return true;
}

export interface BoxMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

/** Scroll offset that centers a target inside its own scroll container, clamped to the scroll range. */
export function centeredScrollTop(
  box: BoxMetrics,
  targetTopInBox: number,
  targetHeight: number,
): number {
  const centered = box.scrollTop + targetTopInBox - (box.clientHeight - targetHeight) / 2;
  const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
  return Math.min(maxScroll, Math.max(0, centered));
}

/** True when a pointer went down on the container's vertical scrollbar rather than its text. */
export function isScrollbarPress(
  container: Pick<HTMLElement, "clientWidth" | "getBoundingClientRect">,
  clientX: number,
  zoom: number,
): boolean {
  const offsetX = (clientX - container.getBoundingClientRect().left) / zoom;
  return offsetX > container.clientWidth;
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export function isScrollKey(key: string): boolean {
  return SCROLL_KEYS.has(key);
}
