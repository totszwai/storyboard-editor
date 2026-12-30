import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { currentZoomFactor } from "../text-size/textSize.js";
import {
  centeredScrollTop,
  isScrollKey,
  isScrollbarPress,
  nextFollowState,
  type FollowEvent,
} from "./autoFollow.js";

/**
 * Keeps the sentence being read aloud centered by scrolling only its own prose container,
 * and pauses that auto-follow as soon as the reader scrolls the container by hand.
 */
export function useAutoFollow(
  containerRef: RefObject<HTMLElement | null>,
  targetRef: RefObject<HTMLElement | null>,
  isActive: boolean,
  sentenceKey: string,
) {
  const [isFollowing, setIsFollowing] = useState(true);
  const followingRef = useRef(true);

  const dispatch = useCallback((event: FollowEvent) => {
    followingRef.current = nextFollowState(followingRef.current, event);
    setIsFollowing(followingRef.current);
  }, []);

  useEffect(() => {
    if (!isActive) dispatch("stop");
  }, [isActive, dispatch]);

  // Wheel, touch, scrollbar drags and scroll keys are always user-initiated; programmatic scrolls never fire them.
  useEffect(() => {
    const container = containerRef.current;
    if (!isActive || !container) return;
    const pauseFollow = () => dispatch("user-scroll");
    const onPointerDown = (event: PointerEvent) => {
      if (isScrollbarPress(container, event.clientX, currentZoomFactor())) pauseFollow();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isScrollKey(event.key)) pauseFollow();
    };
    container.addEventListener("wheel", pauseFollow, { passive: true });
    container.addEventListener("touchmove", pauseFollow, { passive: true });
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("keydown", onKeyDown);
    return () => {
      container.removeEventListener("wheel", pauseFollow);
      container.removeEventListener("touchmove", pauseFollow);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("keydown", onKeyDown);
    };
  }, [isActive, containerRef, dispatch]);

  useEffect(() => {
    const container = containerRef.current;
    const target = targetRef.current;
    if (!isActive || !isFollowing || !container || !target) return;
    const zoom = currentZoomFactor();
    const targetTopInBox =
      (target.getBoundingClientRect().top - container.getBoundingClientRect().top) / zoom -
      container.clientTop;
    container.scrollTop = centeredScrollTop(
      container,
      targetTopInBox,
      target.getBoundingClientRect().height / zoom,
    );
  }, [isActive, isFollowing, sentenceKey, containerRef, targetRef]);

  return { isFollowing, resumeFollow: () => dispatch("follow"), dispatchFollow: dispatch };
}
