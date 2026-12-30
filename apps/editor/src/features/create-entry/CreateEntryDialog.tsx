import { useState } from "react";
import type { CreatableStubPrefix, StoryIndex, VirtualFile } from "@storyboard-editor/repo";
import { buildNamedEntry, slugifyName } from "./createEntryModel.js";

export interface CreateEntryRequest {
  label: string;
  prefixes: CreatableStubPrefix[];
}

export interface CreateEntryDialogProps {
  request: CreateEntryRequest;
  index: StoryIndex;
  files: VirtualFile[];
  author: string;
  onCreate: (targetId: string, name: string) => void;
  onClose: () => void;
}

const PREFIX_LABELS: Record<CreatableStubPrefix, string> = {
  char: "Character",
  loc: "Location",
  faction: "Faction",
  mech: "Mech",
  prop: "Prop",
};

export function CreateEntryDialog({
  request,
  index,
  files,
  author,
  onCreate,
  onClose,
}: CreateEntryDialogProps) {
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState<CreatableStubPrefix>(request.prefixes[0]);
  const [error, setError] = useState<string | null>(null);
  const slug = slugifyName(name);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const result = buildNamedEntry(prefix, name, author, index, files);
    if (!result.sheet) {
      setError(result.error ?? "Could not create this entry.");
      return;
    }
    onCreate(String(result.sheet.data.id), name.trim());
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`New ${request.label}`}>
      <form className="modal-card create-entry-card" onSubmit={handleSubmit}>
        <div className="modal-header">
          <strong>New {request.label}</strong>
        </div>
        {request.prefixes.length > 1 && (
          <div className="create-entry-kinds">
            {request.prefixes.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="create-entry-kind"
                  checked={prefix === option}
                  onChange={() => {
                    setPrefix(option);
                    setError(null);
                  }}
                />
                {PREFIX_LABELS[option]}
              </label>
            ))}
          </div>
        )}
        <input
          type="text"
          className="field-input"
          placeholder="Name"
          aria-label="Name"
          value={name}
          autoFocus
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
          }}
        />
        <p className="modal-note">
          ID: <code>{slug ? `${prefix}:${slug}` : "—"}</code>
        </p>
        {error && <p className="create-entry-error">{error}</p>}
        <div className="modal-footer">
          <button type="button" className="btn btn-xs" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-xs" disabled={!name.trim()}>
            Create
          </button>
        </div>
      </form>
    </div>
  );
}

export function CreateEntryButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="icon-btn"
      title={`New ${label}`}
      aria-label={`New ${label}`}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      +
    </button>
  );
}
