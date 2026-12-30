import {
  KOKORO_MODEL_SIZE_MB,
  TTS_SPEED_OPTIONS,
  WEBGPU_FALLBACK_MESSAGE,
} from "@storyboard-editor/tts";
import type { PlaybackState } from "./audioPlayer.js";

export interface ReadAloudBarProps {
  playback: PlaybackState;
  speed: number;
  disabled?: boolean;
  hasSelection?: boolean;
  onPlayOrPause: () => void;
  onStop: () => void;
  onSkipPrev: () => void;
  onSkipNext: () => void;
  onChangeSpeed: (speed: number) => void;
  showFollow?: boolean;
  onFollow?: () => void;
}

export function ReadAloudBar({
  playback,
  speed,
  disabled = false,
  hasSelection = false,
  onPlayOrPause,
  onStop,
  onSkipPrev,
  onSkipNext,
  onChangeSpeed,
  showFollow = false,
  onFollow,
}: ReadAloudBarProps) {
  const isActive =
    playback.status === "playing" ||
    playback.status === "paused" ||
    playback.status === "loading";
  const isPlaying = playback.status === "playing";
  const isModelDownloading =
    playback.progress.status === "downloading" ||
    (playback.status === "loading" && playback.progress.status === "loading") ||
    (isActive && playback.progress.message === WEBGPU_FALLBACK_MESSAGE);

  const playLabel = isPlaying
    ? "⏸ Pause"
    : playback.status === "paused"
      ? "▶ Resume"
      : playback.status === "loading"
        ? "⏳ Loading…"
      : hasSelection
        ? "▶ Play selection"
        : "▶ Play";

  return (
    <div className="read-aloud-bar">
      <button
        type="button"
        className={`btn btn-xs ${isActive ? "btn-active" : ""}`}
        disabled={disabled}
        title="Read aloud from caret (Alt+P)"
        onClick={onPlayOrPause}
      >
        {playLabel}
      </button>

      {isActive && (
        <>
          <button
            type="button"
            className="btn btn-xs"
            title="Previous sentence"
            disabled={playback.currentIndex <= 0}
            onClick={onSkipPrev}
          >
            ⏮
          </button>
          <button
            type="button"
            className="btn btn-xs"
            title="Next sentence"
            disabled={playback.currentIndex >= playback.total - 1}
            onClick={onSkipNext}
          >
            ⏭
          </button>
          <button
            type="button"
            className="btn btn-xs"
            title="Stop read-aloud"
            onClick={onStop}
          >
            ⏹ Stop
          </button>
        </>
      )}

      <select
        className="read-aloud-speed"
        aria-label="Read-aloud speed"
        value={speed}
        onChange={(e) => onChangeSpeed(Number(e.target.value))}
      >
        {TTS_SPEED_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>
            {opt}×
          </option>
        ))}
      </select>

      {showFollow && (
        <button
          type="button"
          className="btn btn-xs"
          title="Resume following the sentence being read"
          onClick={onFollow}
        >
          Follow
        </button>
      )}

      {isActive && playback.total > 0 && (
        <span className="read-aloud-counter">
          {playback.currentIndex + 1} / {playback.total}
        </span>
      )}

      {isModelDownloading && (
        <span className="read-aloud-progress">
          {playback.progress.status === "downloading"
            ? `Downloading voice model (~${KOKORO_MODEL_SIZE_MB} MB)…${
                playback.progress.percent !== undefined ? ` ${playback.progress.percent}%` : ""
              }`
            : playback.progress.message ?? "Loading voice model…"}
        </span>
      )}

      {isActive && playback.status === "loading" && !isModelDownloading && (
        <span className="read-aloud-progress">Generating…</span>
      )}

      {playback.status === "error" && playback.error && (
        <span className="read-aloud-error" title={playback.error}>
          TTS error: {playback.error.slice(0, 80)}
        </span>
      )}
    </div>
  );
}
