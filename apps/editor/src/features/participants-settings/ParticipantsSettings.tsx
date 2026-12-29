import { useState } from "react";
import type { ParticipantConfig } from "@storyboard-editor/changes";
import { PARTICIPANT_PRESETS } from "../../participantsConfig.js";

export interface ParticipantsSettingsProps {
  participants: ParticipantConfig[];
  isDesktop: boolean;
  onSave: (next: ParticipantConfig[]) => Promise<void>;
  onClose: () => void;
}

export function ParticipantsSettings({
  participants,
  isDesktop,
  onSave,
  onClose,
}: ParticipantsSettingsProps) {
  const [draft, setDraft] = useState<ParticipantConfig[]>(() => structuredClone(participants));
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateParticipant(index: number, patch: Partial<ParticipantConfig>) {
    setDraft((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  function removeParticipant(index: number) {
    setDraft((prev) => prev.filter((_, idx) => idx !== index));
  }

  function addPreset(id: string, name: string) {
    if (draft.some((p) => p.id === id)) return;
    setDraft((prev) => [...prev, { id, name, webhookUrl: "", secret: "", enabled: true }]);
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
      {
        id: cleanId,
        name: newName.trim() || cleanId,
        webhookUrl: "",
        secret: "",
        enabled: true,
      },
    ]);
    setNewId("");
    setNewName("");
    setError(null);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Participants Settings">
      <div className="modal-card">
        <div className="modal-header">
          <strong>Participants &amp; Webhooks</strong>
          <button type="button" className="btn btn-xs" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="modal-note">
          Stored locally in {isDesktop ? "the app config directory" : "browser localStorage"} — never
          written into the story repository.
        </p>

        {error && <div className="error-banner">{error}</div>}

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
                  <strong>{participant.id}</strong>
                </label>
                <input
                  type="text"
                  className="field-input field-input-xs"
                  value={participant.name}
                  placeholder="Display name"
                  onChange={(e) => updateParticipant(idx, { name: e.target.value })}
                />
                {draft.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => removeParticipant(idx)}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="participant-fields">
                <label className="participant-field">
                  <span>Webhook URL</span>
                  <input
                    type="url"
                    className="field-input"
                    value={participant.webhookUrl}
                    placeholder="https://example.local/webhook/change-set"
                    onChange={(e) => updateParticipant(idx, { webhookUrl: e.target.value })}
                  />
                </label>
                <label className="participant-field">
                  <span>HMAC Secret</span>
                  <input
                    type="password"
                    className="field-input"
                    value={participant.secret}
                    placeholder="Shared secret for X-Story-Editor-Signature"
                    onChange={(e) => updateParticipant(idx, { secret: e.target.value })}
                  />
                </label>
              </div>
            </div>
          ))}
        </div>

        <div className="participant-add-bar">
          <div className="preset-buttons">
            <span className="muted-label">Quick add:</span>
            {PARTICIPANT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn btn-xs"
                disabled={draft.some((p) => p.id === preset.id)}
                onClick={() => addPreset(preset.id, preset.name)}
              >
                + {preset.name}
              </button>
            ))}
          </div>
          <div className="custom-add-row">
            <input
              type="text"
              className="field-input field-input-xs"
              placeholder="id (e.g. editor)"
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
            />
            <input
              type="text"
              className="field-input field-input-xs"
              placeholder="Name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button type="button" className="btn btn-xs" onClick={addCustom}>
              Add
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? "Saving…" : "Save Participants"}
          </button>
        </div>
      </div>
    </div>
  );
}
