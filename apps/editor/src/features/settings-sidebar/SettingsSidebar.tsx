import { useEffect, useRef, useState } from "react";
import type { ParticipantConfig } from "@storyboard-editor/changes";
import {
  DEFAULT_TTS_SETTINGS,
  kokoroModelSizeLabel,
  KOKORO_VOICES,
  TTS_SPEED_OPTIONS,
  type TtsSettings,
} from "@storyboard-editor/tts";
import { PARTICIPANT_PRESETS } from "../../participantsConfig.js";
import { ReadAloudPlayer, type PlaybackState } from "../read-aloud/audioPlayer.js";
import { getSharedKokoroEngine } from "../read-aloud/kokoroEngine.js";
import {
  DEFAULT_TEXT_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE_STEP,
} from "../text-size/textSize.js";
import { checkForAppUpdate } from "../updater/appUpdater.js";

export interface SettingsSidebarProps {
  author: string;
  onChangeAuthor: (next: string) => void;
  participants: ParticipantConfig[];
  isDesktop: boolean;
  onSaveParticipants: (next: ParticipantConfig[]) => Promise<void>;
  ttsSettings?: TtsSettings;
  onChangeTtsSettings?: (next: TtsSettings) => void;
  castCharIds?: string[];
  textSize?: number;
  onChangeTextSize?: (next: number) => void;
}

export function SettingsSidebar({
  author,
  onChangeAuthor,
  participants,
  isDesktop,
  onSaveParticipants,
  ttsSettings = DEFAULT_TTS_SETTINGS,
  onChangeTtsSettings,
  castCharIds = [],
  textSize = DEFAULT_TEXT_SIZE,
  onChangeTextSize,
}: SettingsSidebarProps) {
  const [draft, setDraft] = useState<ParticipantConfig[]>(() => structuredClone(participants));
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewPlayerRef = useRef<ReadAloudPlayer | null>(null);
  const [previewState, setPreviewState] = useState<PlaybackState>({
    status: "idle",
    currentIndex: -1,
    total: 0,
    activeSentence: null,
    error: null,
    progress: { status: "idle" },
  });

  useEffect(() => {
    const player = new ReadAloudPlayer(getSharedKokoroEngine());
    previewPlayerRef.current = player;
    const unsub = player.subscribe(setPreviewState);
    return () => {
      unsub();
      player.dispose();
      previewPlayerRef.current = null;
    };
  }, []);

  function handlePreviewVoice(voiceId: string) {
    const player = previewPlayerRef.current;
    if (!player) return;
    if (previewState.status === "playing" || previewState.status === "loading") {
      player.stop();
      return;
    }
    void player.previewVoice(voiceId, ttsSettings.speed);
  }

  function updateCharacterVoice(charId: string, voiceId: string) {
    const nextMap = { ...ttsSettings.characterVoices };
    if (!voiceId) {
      delete nextMap[charId];
    } else {
      nextMap[charId] = voiceId;
    }
    onChangeTtsSettings?.({ ...ttsSettings, characterVoices: nextMap });
  }

  function updateParticipant(index: number, patch: Partial<ParticipantConfig>) {
    setDraft((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    setSavedNotice(null);
  }

  function removeParticipant(index: number) {
    setDraft((prev) => prev.filter((_, idx) => idx !== index));
    setSavedNotice(null);
  }

  function addPreset(id: string, name: string) {
    if (draft.some((p) => p.id === id)) return;
    setDraft((prev) => [...prev, { id, name, webhookUrl: "", secret: "", enabled: true }]);
    setSavedNotice(null);
  }

  function addCustom() {
    const cleanId = newId.trim().toLowerCase().replace(/[^a-z0-9-_]/g, "");
    if (!cleanId) {
      setError("Participant ID must contain letters or numbers (e.g. beatrix).");
      return;
    }
    if (draft.some((p) => p.id === cleanId)) {
      setError(`Participant "${cleanId}" already exists.`);
      return;
    }
    setDraft((prev) => [
      ...prev,
      { id: cleanId, name: newName.trim() || cleanId, webhookUrl: "", secret: "", enabled: true },
    ]);
    setNewId("");
    setNewName("");
    setError(null);
    setSavedNotice(null);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await onSaveParticipants(draft);
      setSavedNotice("Saved locally.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const isPreviewActive = previewState.status === "playing" || previewState.status === "loading";

  return (
    <div className="sidebar-view">
      <div className="sidebar-header">
        <span>SETTINGS</span>
      </div>
      <div className="pane-scroll settings-body">
        <div className="settings-section">
          <div className="settings-section-title">Author Identity</div>
          <label className="settings-field">
            <span>Author Name</span>
            <input
              type="text"
              className="field-input"
              value={author}
              onChange={(e) => onChangeAuthor(e.target.value)}
              placeholder="eric"
            />
          </label>
          <p className="settings-hint">
            Used for revision metadata (updated_by), notes, and change-sets.
          </p>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">Appearance</div>
          <label className="settings-field">
            <span>Text size: {textSize}%</span>
            <input
              type="range"
              min={MIN_TEXT_SIZE}
              max={MAX_TEXT_SIZE}
              step={TEXT_SIZE_STEP}
              value={textSize}
              onChange={(e) => onChangeTextSize?.(Number(e.target.value))}
            />
          </label>
          <p className="settings-hint">
            Scales the whole app. Ctrl/Cmd + and Ctrl/Cmd − change it, Ctrl/Cmd 0 resets it.
          </p>
        </div>

        {isDesktop && (
          <div className="settings-section">
            <div className="settings-section-title">Updates</div>
            <button type="button" className="btn btn-xs" onClick={() => void checkForAppUpdate(true)}>
              Check for updates
            </button>
          </div>
        )}

        <div className="settings-section">
          <div className="settings-section-title">Read-Aloud (Kokoro Local)</div>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={ttsSettings.enabled}
              onChange={(e) =>
                onChangeTtsSettings?.({ ...ttsSettings, enabled: e.target.checked })
              }
            />
            <span>Enable read-aloud in prose pane (Alt+P)</span>
          </label>

          <label className="settings-field">
            <span>Narrator Voice</span>
            <div className="settings-voice-row">
              <select
                className="field-input"
                value={ttsSettings.narratorVoice}
                onChange={(e) =>
                  onChangeTtsSettings?.({ ...ttsSettings, narratorVoice: e.target.value })
                }
              >
                {KOKORO_VOICES.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => handlePreviewVoice(ttsSettings.narratorVoice)}
              >
                {isPreviewActive ? "⏹ Stop" : "▶ Preview"}
              </button>
            </div>
          </label>

          <label className="settings-field">
            <span>Default Speed</span>
            <select
              className="field-input"
              value={ttsSettings.speed}
              onChange={(e) =>
                onChangeTtsSettings?.({ ...ttsSettings, speed: Number(e.target.value) })
              }
            >
              {TTS_SPEED_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}×
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>Engine</span>
            <select
              className="field-input"
              value={ttsSettings.backend}
              onChange={(e) =>
                onChangeTtsSettings?.({
                  ...ttsSettings,
                  backend: e.target.value as TtsSettings["backend"],
                })
              }
            >
              <option value="auto">Auto (recommended)</option>
              <option value="webgpu">WebGPU</option>
              <option value="wasm">WASM (CPU)</option>
            </select>
          </label>

          {previewState.progress.status === "downloading" && (
            <div className="read-aloud-progress">
              Downloading voice model ({kokoroModelSizeLabel(ttsSettings.backend)})…
              {previewState.progress.percent !== undefined
                ? ` ${previewState.progress.percent}%`
                : ""}
            </div>
          )}
          {previewState.status === "error" && previewState.error && (
            <div className="error-banner">{previewState.error}</div>
          )}

          <p className="settings-hint">
            Runs 100% locally via Kokoro-82M (WebGPU when available, WASM fallback). Model downloads once ({kokoroModelSizeLabel(ttsSettings.backend)}) and stays cached.
          </p>

          {castCharIds.length > 0 && (
            <div className="settings-field">
              <span>Cast Dialogue Voices (optional)</span>
              {castCharIds.map((charId) => (
                <div key={charId} className="cast-voice-row">
                  <span className="entity-path">{charId.replace(/^char:/, "")}</span>
                  <select
                    className="field-input"
                    value={ttsSettings.characterVoices[charId] ?? ""}
                    onChange={(e) => updateCharacterVoice(charId, e.target.value)}
                  >
                    <option value="">Narrator (default)</option>
                    {KOKORO_VOICES.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-section-title">Participants &amp; Webhooks</div>
          <p className="settings-hint">
            Stored in {isDesktop ? "app config" : "browser localStorage"} — never committed to the repo.
          </p>

          {error && <div className="error-banner">{error}</div>}
          {savedNotice && <div className="ok-banner">{savedNotice}</div>}

          <div className="participants-list">
            {draft.map((participant, idx) => (
              <div key={participant.id} className="participant-card">
                <div className="participant-row-top">
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={participant.enabled}
                      onChange={(e) => updateParticipant(idx, { enabled: e.target.checked })}
                    />
                    <strong>{participant.name}</strong>
                    <span className="entity-path">({participant.id})</span>
                  </label>
                  {participant.id !== "fable" && (
                    <button
                      type="button"
                      className="btn-xs btn-danger-ghost"
                      onClick={() => removeParticipant(idx)}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <input
                  type="url"
                  className="field-input"
                  placeholder="Webhook URL"
                  value={participant.webhookUrl}
                  onChange={(e) => updateParticipant(idx, { webhookUrl: e.target.value })}
                />
                <input
                  type="password"
                  className="field-input"
                  placeholder="Secret / Bearer Key"
                  value={participant.secret}
                  onChange={(e) => updateParticipant(idx, { secret: e.target.value })}
                />
              </div>
            ))}
          </div>

          <div className="preset-bar">
            {PARTICIPANT_PRESETS.filter((p) => !draft.some((d) => d.id === p.id)).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn-xs btn-ghost"
                onClick={() => addPreset(preset.id, preset.name)}
              >
                + {preset.name}
              </button>
            ))}
          </div>

          <div className="custom-participant-row">
            <input
              type="text"
              className="field-input"
              placeholder="id"
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
            />
            <input
              type="text"
              className="field-input"
              placeholder="Display name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button type="button" className="btn-xs btn-ghost" onClick={addCustom}>
              Add
            </button>
          </div>

          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving..." : "Save Participants"}
          </button>
        </div>
      </div>
    </div>
  );
}
