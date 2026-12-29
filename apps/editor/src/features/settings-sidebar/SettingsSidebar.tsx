import { useState } from "react";
import type { ParticipantConfig } from "@storyboard-editor/changes";
import { PARTICIPANT_PRESETS } from "../../participantsConfig.js";

export interface SettingsSidebarProps {
  author: string;
  onChangeAuthor: (next: string) => void;
  participants: ParticipantConfig[];
  isDesktop: boolean;
  onSaveParticipants: (next: ParticipantConfig[]) => Promise<void>;
}

export function SettingsSidebar({
  author,
  onChangeAuthor,
  participants,
  isDesktop,
  onSaveParticipants,
}: SettingsSidebarProps) {
  const [draft, setDraft] = useState<ParticipantConfig[]>(() => structuredClone(participants));
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
                  placeholder="HMAC Secret"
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
