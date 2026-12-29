import { resolveSceneProse, type StoryEntity, type StoryIndex } from "@storyboard-editor/repo";

export interface ProsePaneProps {
  entity: StoryEntity;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
}

function findChapterDraftFile(entity: StoryEntity, index: StoryIndex) {
  const explicit = typeof entity.data.draft_file === "string" ? entity.data.draft_file : undefined;
  const slash = entity.path.lastIndexOf("/");
  const dir = slash >= 0 ? entity.path.slice(0, slash) : "";
  const candidates = [explicit, dir ? `${dir}/draft.md` : "draft.md"].filter(
    (c): c is string => Boolean(c),
  );
  for (const candidate of candidates) {
    const file = index.files.get(candidate.replace(/\\/g, "/").replace(/^\.\//, ""));
    if (file) {
      const isGenerated =
        entity.data.draft_generated === true ||
        /GENERATED\s*[—\-–]\s*do not edit/i.test(file.content.slice(0, 400));
      return { file, isGenerated };
    }
  }
  return null;
}

export function ProsePane({ entity, index, onNavigateId }: ProsePaneProps) {
  if (entity.kind === "scene") {
    const resolved = resolveSceneProse(entity, index);
    return (
      <div className="pane-scroll">
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="entity-path">Source: {resolved.sourcePath}</span>
          {resolved.missing && <span className="badge badge-error">prose_file missing</span>}
        </div>

        {resolved.narration && (
          <div className="narration-card">
            <div className="form-field-label">Narration &amp; Cast Voices</div>
            {resolved.narration.narratorVoice && (
              <div style={{ marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ color: "var(--muted)" }}>Narrator:</span>
                <button
                  type="button"
                  className="chip"
                  onClick={() => onNavigateId(resolved.narration!.narratorVoice!)}
                >
                  {resolved.narration.narratorVoice}
                </button>
              </div>
            )}
            {resolved.narration.castVoices.length > 0 && (
              <div className="form-array" style={{ marginBottom: 6 }}>
                {resolved.narration.castVoices.map((cv, idx) => (
                  <span key={idx} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <button type="button" className="chip" onClick={() => onNavigateId(cv.char)}>
                      {cv.char}
                    </button>
                    <span style={{ color: "var(--muted)" }}>→</span>
                    <button type="button" className="chip" onClick={() => onNavigateId(cv.voice)}>
                      {cv.voice}
                    </button>
                  </span>
                ))}
              </div>
            )}
            {resolved.narration.notes && (
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{resolved.narration.notes}</div>
            )}
          </div>
        )}

        {resolved.missing ? (
          <div className="empty-state">Prose file "{resolved.sourcePath}" was not found in this folder.</div>
        ) : resolved.prose.trim() ? (
          <div className="prose-body">{resolved.prose.trim()}</div>
        ) : (
          <div className="empty-state">No prose body yet.</div>
        )}
      </div>
    );
  }

  if (entity.kind === "chapter") {
    const draft = findChapterDraftFile(entity, index);
    return (
      <div className="pane-scroll">
        {draft ? (
          <>
            <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
              <span className="entity-path">{draft.file.path}</span>
              {draft.isGenerated && (
                <span className="badge badge-generated">GENERATED — read-only</span>
              )}
            </div>
            <div className="prose-body">{draft.file.content}</div>
          </>
        ) : entity.body.trim() ? (
          <div className="prose-body">{entity.body.trim()}</div>
        ) : (
          <div className="empty-state">No draft.md or chapter notes found.</div>
        )}
      </div>
    );
  }

  return (
    <div className="pane-scroll">
      {entity.body.trim() ? (
        <div className="prose-body">{entity.body.trim()}</div>
      ) : (
        <div className="empty-state">This entity has no markdown body.</div>
      )}
    </div>
  );
}
