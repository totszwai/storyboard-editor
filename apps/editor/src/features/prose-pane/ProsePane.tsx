import {
  resolveChapterDraftPath,
  resolveSceneProse,
  type StoryEntity,
  type StoryIndex,
} from "@storyboard-editor/repo";

export interface ProsePaneProps {
  entity: StoryEntity;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
  onChangeSceneProse: (sourcePath: string, isExternalFile: boolean, nextProse: string) => void;
  onChangeEntityBody: (nextBody: string) => void;
}

export function ProsePane({
  entity,
  index,
  onNavigateId,
  onChangeSceneProse,
  onChangeEntityBody,
}: ProsePaneProps) {
  if (entity.kind === "scene") {
    const resolved = resolveSceneProse(entity, index);
    const isExternal = resolved.sourcePath !== entity.path;

    return (
      <div className="pane-scroll">
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <span className="entity-path">{resolved.sourcePath}</span>
          {isExternal && <span className="badge">linked prose_file</span>}
        </div>

        {resolved.narration && (
          <div className="narration-box">
            <div style={{ fontWeight: 600, fontSize: 12 }}>Narration &amp; Cast Voices</div>
            {resolved.narration.narratorVoice && (
              <div className="narration-row">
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
              <div className="narration-row">
                <span style={{ color: "var(--muted)" }}>Cast:</span>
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
        ) : (
          <textarea
            className="prose-textarea"
            value={resolved.prose}
            placeholder="Write scene prose here..."
            onChange={(e) => onChangeSceneProse(resolved.sourcePath, isExternal, e.target.value)}
          />
        )}
      </div>
    );
  }

  if (entity.kind === "chapter") {
    const draftPath = resolveChapterDraftPath(entity);
    const draftFile = index.files.get(draftPath);
    const draft = draftFile ? { file: draftFile } : null;
    return (
      <div className="pane-scroll">
        {draft ? (
          <>
            <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
              <span className="entity-path">{draft.file.path}</span>
              <span className="badge badge-generated">GENERATED — read-only</span>
            </div>
            <div className="prose-body">{draft.file.content}</div>
          </>
        ) : (
          <div className="empty-state">
            No draft.md yet. Reorder or add scenes to generate it automatically.
          </div>
        )}
      </div>
    );
  }

  if (entity.isJson) {
    return <div className="pane-scroll empty-state">JSON files have no markdown prose body.</div>;
  }

  return (
    <div className="pane-scroll">
      <textarea
        className="prose-textarea"
        value={entity.body}
        placeholder="Write markdown notes..."
        onChange={(e) => onChangeEntityBody(e.target.value)}
      />
    </div>
  );
}
