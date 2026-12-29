import type { StoryEntity } from "@storyboard-editor/repo";

export interface RawViewProps {
  entity: StoryEntity;
}

export function RawView({ entity }: RawViewProps) {
  return (
    <div className="pane-scroll">
      <pre className="raw-pre">{entity.rawContent}</pre>
    </div>
  );
}
