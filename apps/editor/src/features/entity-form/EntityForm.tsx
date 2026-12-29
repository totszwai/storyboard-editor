import {
  COMMON_SCHEMA,
  getSchemaForKind,
  isHexColor,
  isTypedId,
  parseEntityId,
  type JsonSchemaObject,
} from "@storyboard-editor/schema";
import type { StoryEntity, StoryIndex } from "@storyboard-editor/repo";

export interface EntityFormProps {
  entity: StoryEntity;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
}

function resolveSchemaRef(schema: JsonSchemaObject): JsonSchemaObject {
  if (typeof schema.$ref !== "string") return schema;
  const ref = schema.$ref;
  const prefix = "#/$defs/";
  const hashIdx = ref.indexOf(prefix);
  if (hashIdx < 0) return schema;
  const defName = ref.slice(hashIdx + prefix.length);
  const defs = COMMON_SCHEMA.$defs as Record<string, JsonSchemaObject> | undefined;
  return defs?.[defName] ?? schema;
}

function collectSchemaProperties(schema: JsonSchemaObject): Record<string, JsonSchemaObject> {
  const merged: Record<string, JsonSchemaObject> = {};
  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) {
      if (part && typeof part === "object") {
        const resolved = resolveSchemaRef(part as JsonSchemaObject);
        Object.assign(merged, collectSchemaProperties(resolved));
      }
    }
  }
  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, propSchema] of Object.entries(schema.properties as Record<string, JsonSchemaObject>)) {
      merged[key] = resolveSchemaRef(propSchema);
    }
  }
  return merged;
}

function targetExists(rawId: string, index: StoryIndex): boolean {
  const parsed = parseEntityId(rawId);
  if (!parsed) return false;
  return index.entitiesById.has(parsed.baseId) || index.subEntityOwners.has(parsed.baseId);
}

function ValueRenderer({
  value,
  schema,
  index,
  onNavigateId,
}: {
  value: unknown;
  schema?: JsonSchemaObject;
  index: StoryIndex;
  onNavigateId: (typedId: string) => void;
}) {
  if (value === null || value === undefined) {
    return <span style={{ color: "var(--muted)" }}>—</span>;
  }

  if (typeof value === "string") {
    if (isHexColor(value)) {
      return (
        <span className="swatch">
          <span className="swatch-dot" style={{ background: value }} />
          {value}
        </span>
      );
    }
    if (isTypedId(value)) {
      const exists = targetExists(value, index);
      return (
        <button
          type="button"
          className={`chip ${exists ? "" : "dangling"}`}
          onClick={() => onNavigateId(value)}
          title={exists ? `Jump to ${value}` : `Dangling ID: ${value}`}
        >
          {value}
        </button>
      );
    }
    return <span style={{ whiteSpace: "pre-wrap" }}>{value}</span>;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return <span style={{ fontFamily: "var(--mono)" }}>{String(value)}</span>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return <span style={{ color: "var(--muted)" }}>[]</span>;
    const itemSchema =
      schema?.items && typeof schema.items === "object"
        ? resolveSchemaRef(schema.items as JsonSchemaObject)
        : undefined;
    const allPrimitive = value.every((v) => typeof v !== "object" || v === null);
    if (allPrimitive) {
      return (
        <div className="form-array">
          {value.map((item, idx) => (
            <ValueRenderer
              key={idx}
              value={item}
              schema={itemSchema}
              index={index}
              onNavigateId={onNavigateId}
            />
          ))}
        </div>
      );
    }
    return (
      <div className="form-object">
        {value.map((item, idx) => (
          <div key={idx} className="form-field">
            <ValueRenderer
              value={item}
              schema={itemSchema}
              index={index}
              onNavigateId={onNavigateId}
            />
          </div>
        ))}
      </div>
    );
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const propSchemas = schema ? collectSchemaProperties(resolveSchemaRef(schema)) : {};
    const keys = Object.keys(obj);
    return (
      <div className="form-object">
        {keys.map((key) => (
          <div key={key}>
            <div className="form-field-label">
              <span>{key}</span>
            </div>
            <ValueRenderer
              value={obj[key]}
              schema={propSchemas[key]}
              index={index}
              onNavigateId={onNavigateId}
            />
          </div>
        ))}
      </div>
    );
  }

  return <span>{String(value)}</span>;
}

export function EntityForm({ entity, index, onNavigateId }: EntityFormProps) {
  const schema = getSchemaForKind(entity.kind);
  const schemaProps = collectSchemaProperties(schema);
  const orderedKeys = [
    ...Object.keys(schemaProps).filter((k) => k in entity.data),
    ...Object.keys(entity.data).filter((k) => !(k in schemaProps)),
  ];

  return (
    <div className="pane-scroll">
      <div className="form-grid">
        {orderedKeys.map((key) => {
          const propSchema = schemaProps[key];
          const description =
            typeof propSchema?.description === "string" ? propSchema.description : undefined;
          return (
            <div key={key} className="form-field">
              <div className="form-field-label">
                <span>{key}</span>
                {description && <span className="form-field-desc">{description.slice(0, 90)}</span>}
              </div>
              <ValueRenderer
                value={entity.data[key]}
                schema={propSchema}
                index={index}
                onNavigateId={onNavigateId}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
