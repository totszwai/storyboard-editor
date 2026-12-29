import { useEffect, useState } from "react";
import { parseMarkdownFrontmatter, type StoryEntity } from "@storyboard-editor/repo";

export interface RawViewProps {
  entity: StoryEntity;
  onApplyRaw: (nextData: Record<string, unknown>, nextBody: string) => void;
  onParseErrorChange: (error: string | null) => void;
}

export function RawView({ entity, onApplyRaw, onParseErrorChange }: RawViewProps) {
  const [draft, setDraft] = useState(entity.rawContent);
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(entity.rawContent);
    setParseError(null);
    onParseErrorChange(null);
  }, [entity.key, entity.rawContent, onParseErrorChange]);

  function handleChange(nextText: string) {
    setDraft(nextText);

    if (entity.isJson) {
      try {
        const parsed = JSON.parse(nextText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const msg = "JSON root must be an object";
          setParseError(msg);
          onParseErrorChange(msg);
          return;
        }
        setParseError(null);
        onParseErrorChange(null);
        onApplyRaw(parsed as Record<string, unknown>, "");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setParseError(msg);
        onParseErrorChange(msg);
      }
      return;
    }

    const parsed = parseMarkdownFrontmatter(nextText);
    if (!parsed.hasFrontmatter || parsed.error || !parsed.data) {
      const msg = parsed.error ?? "Missing valid YAML frontmatter (--- ... ---)";
      setParseError(msg);
      onParseErrorChange(msg);
      return;
    }
    setParseError(null);
    onParseErrorChange(null);
    onApplyRaw(parsed.data, parsed.body);
  }

  return (
    <div className="raw-editor-wrap">
      {parseError && (
        <div className="parse-error-banner">Parse error (save blocked): {parseError}</div>
      )}
      <textarea
        className="raw-textarea"
        spellCheck={false}
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
      />
    </div>
  );
}
