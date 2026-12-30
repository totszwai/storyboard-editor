import { useMemo, useState } from "react";
import {
  COMMON_SCHEMA,
  getSchemaForKind,
  isHexColor,
  isTypedId,
  parseEntityId,
  type IdPrefix,
  type JsonSchemaObject,
} from "@storyboard-editor/schema";
import type { NoteEntity, StoryEntity, StoryIndex, ValidationIssue } from "@storyboard-editor/repo";
import { DEPRECATED_REVIEW_FIELDS, groupEntityFields, type FieldGroup } from "./fieldGroups.js";
import { ArtGallery, AssetRefField, type ArtActions } from "../art-gallery/ArtGallery.js";
import { ART_ENTITY_KINDS } from "../art-gallery/artManifestModel.js";

export interface EntityFormProps {
  entity: StoryEntity;
  index: StoryIndex;
  issues: ValidationIssue[];
  entityNotes?: NoteEntity[];
  onNavigateId: (typedId: string) => void;
  onChangeData: (nextData: Record<string, unknown>) => void;
  onAddFieldNote?: (fieldPath: string) => void;
  onSelectNote?: (noteId: string) => void;
  artActions?: ArtActions;
}

const READONLY_FIELDS = new Set(["id", "revision", "updated_at", "updated_by"]);
const DEPRECATED_FIELDS = new Set([
  "last_reviewed_revision",
  "last_reviewed_by",
  "last_reviewed_at",
]);

const DEF_PREFIX_MAP: Record<string, IdPrefix[]> = {
  SeriesId: ["series"],
  BookId: ["book"],
  ActId: ["act"],
  ChapterId: ["ch"],
  SceneId: ["scene"],
  CharId: ["char"],
  LocId: ["loc"],
  MechId: ["mech"],
  PropId: ["prop"],
  FactionId: ["faction"],
  MotifId: ["motif"],
  SfxId: ["sfx"],
  VoiceId: ["voice"],
  SongId: ["song"],
  TermId: ["term"],
  AssetId: ["asset"],
  DiffId: ["diff"],
  ChangeSetId: ["cs"],
  NoteId: ["note"],
  VariantRef: ["char", "loc", "mech", "prop"],
  EntityId: [
    "series", "book", "act", "ch", "scene", "char", "loc", "mech", "prop",
    "faction", "motif", "sfx", "voice", "song", "term", "asset", "diff", "cs", "note",
  ],
};

function getRefDefName(schema?: JsonSchemaObject): string | null {
  if (!schema || typeof schema.$ref !== "string") return null;
  const marker = "#/$defs/";
  const idx = schema.$ref.indexOf(marker);
  return idx >= 0 ? schema.$ref.slice(idx + marker.length) : null;
}

function resolveSchemaRef(schema: JsonSchemaObject): JsonSchemaObject {
  const defName = getRefDefName(schema);
  if (!defName) return schema;
  const defs = COMMON_SCHEMA.$defs as Record<string, JsonSchemaObject> | undefined;
  return defs?.[defName] ?? schema;
}

function collectSchemaProperties(
  schema: JsonSchemaObject,
): Record<string, { raw: JsonSchemaObject; resolved: JsonSchemaObject }> {
  const merged: Record<string, { raw: JsonSchemaObject; resolved: JsonSchemaObject }> = {};
  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) {
      if (part && typeof part === "object") {
        const resolved = resolveSchemaRef(part as JsonSchemaObject);
        Object.assign(merged, collectSchemaProperties(resolved));
      }
    }
  }
  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, propSchema] of Object.entries(
      schema.properties as Record<string, JsonSchemaObject>,
    )) {
      merged[key] = { raw: propSchema, resolved: resolveSchemaRef(propSchema) };
    }
  }
  return merged;
}

function detectIdPrefixes(rawSchema?: JsonSchemaObject, resolved?: JsonSchemaObject, value?: unknown): IdPrefix[] | null {
  const defName = getRefDefName(rawSchema);
  if (defName && DEF_PREFIX_MAP[defName]) return DEF_PREFIX_MAP[defName];
  if (typeof resolved?.pattern === "string") {
    const m = /^\^\(?([a-z|]+)\)?:/.exec(resolved.pattern);
    if (m) return m[1].split("|") as IdPrefix[];
  }
  if (typeof value === "string" && isTypedId(value)) {
    const parsed = parseEntityId(value);
    if (parsed) return [parsed.prefix];
  }
  return null;
}

function isHexSchema(rawSchema?: JsonSchemaObject, resolved?: JsonSchemaObject, value?: unknown): boolean {
  if (getRefDefName(rawSchema) === "HexColor") return true;
  if (typeof resolved?.pattern === "string" && resolved.pattern.includes("#[0-9A-Fa-f]{6}")) return true;
  return isHexColor(value);
}

function targetExists(rawId: string, index: StoryIndex): boolean {
  const parsed = parseEntityId(rawId);
  if (!parsed) return false;
  return index.entitiesById.has(parsed.baseId) || index.subEntityOwners.has(parsed.baseId);
}

function listCandidateIds(index: StoryIndex, prefixes: IdPrefix[]): string[] {
  const allowed = new Set<string>(prefixes);
  const ids = new Set<string>();
  for (const id of index.entitiesById.keys()) {
    const parsed = parseEntityId(id);
    if (parsed && allowed.has(parsed.prefix)) ids.add(id);
  }
  for (const id of index.subEntityOwners.keys()) {
    const parsed = parseEntityId(id);
    if (parsed && allowed.has(parsed.prefix)) ids.add(id);
  }
  return Array.from(ids).sort();
}

function defaultForSchema(schema?: JsonSchemaObject): unknown {
  if (!schema) return "";
  const resolved = resolveSchemaRef(schema);
  if (Array.isArray(resolved.enum) && resolved.enum.length > 0) return resolved.enum[0];
  if (resolved.type === "boolean") return false;
  if (resolved.type === "integer" || resolved.type === "number") return 0;
  if (resolved.type === "array") return [];
  if (resolved.type === "object") {
    const obj: Record<string, unknown> = {};
    const props = collectSchemaProperties(resolved);
    const req = Array.isArray(resolved.required) ? (resolved.required as string[]) : [];
    for (const key of req) {
      obj[key] = defaultForSchema(props[key]?.raw);
    }
    return obj;
  }
  return "";
}

function IdPicker({
  value,
  prefixes,
  index,
  onChange,
  onNavigateId,
}: {
  value: string;
  prefixes: IdPrefix[];
  index: StoryIndex;
  onChange: (next: string) => void;
  onNavigateId: (typedId: string) => void;
}) {
  const candidates = useMemo(() => listCandidateIds(index, prefixes), [index, prefixes]);
  const exists = value ? targetExists(value, index) : false;

  return (
    <div className="id-picker">
      {value && (
        <button
          type="button"
          className={`chip ${exists ? "" : "dangling"}`}
          onClick={() => onNavigateId(value)}
          title={exists ? `Jump to ${value}` : `Dangling ID: ${value}`}
        >
          {value}
        </button>
      )}
      <select
        className="field-input field-select"
        value={candidates.includes(value) ? value : ""}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
      >
        <option value="">{value ? "Change ID..." : `Pick ${prefixes.join("/")}:...`}</option>
        {candidates.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
      <input
        type="text"
        className="field-input field-input-sm"
        value={value}
        placeholder={`${prefixes[0]}:slug`}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function FieldEditor({
  value,
  fieldPath,
  entity,
  entityRef,
  artActions,
  rawSchema,
  resolvedSchema,
  index,
  onNavigateId,
  onChange,
}: {
  value: unknown;
  rawSchema?: JsonSchemaObject;
  resolvedSchema?: JsonSchemaObject;
  index: StoryIndex;
  fieldPath: (string | number)[];
  entity: StoryEntity;
  entityRef: string;
  artActions?: ArtActions;
  onNavigateId: (typedId: string) => void;
  onChange: (next: unknown) => void;
}) {
  const [newArrayId, setNewArrayId] = useState("");
  const resolved = resolvedSchema ?? (rawSchema ? resolveSchemaRef(rawSchema) : undefined);
  const childProps = { entity, artActions, index, onNavigateId };

  if (artActions && ART_ENTITY_KINDS.has(entity.kind) && getRefDefName(rawSchema) === "AssetRef") {
    return (
      <AssetRefField
        value={value}
        entity={entity}
        entityRef={entityRef}
        fieldPath={fieldPath}
        index={index}
        actions={artActions}
      />
    );
  }

  // Enum select
  if (Array.isArray(resolved?.enum)) {
    const options = resolved.enum as string[];
    return (
      <select
        className="field-input field-select"
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {options.map((opt) => (
          <option key={String(opt)} value={String(opt)}>
            {String(opt)}
          </option>
        ))}
      </select>
    );
  }

  // Boolean
  if (resolved?.type === "boolean" || typeof value === "boolean") {
    return (
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{Boolean(value) ? "true" : "false"}</span>
      </label>
    );
  }

  // Number / integer
  if (resolved?.type === "integer" || resolved?.type === "number" || typeof value === "number") {
    return (
      <input
        type="number"
        className="field-input"
        step={resolved?.type === "integer" ? 1 : "any"}
        value={typeof value === "number" ? value : ""}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") {
            onChange(undefined);
            return;
          }
          const num = resolved?.type === "integer" ? Number.parseInt(raw, 10) : Number(raw);
          if (!Number.isNaN(num)) onChange(num);
        }}
      />
    );
  }

  // Hex color
  if (isHexSchema(rawSchema, resolved, value)) {
    const hex = typeof value === "string" ? value : "#000000";
    return (
      <div className="hex-editor">
        <input
          type="color"
          className="color-input"
          value={isHexColor(hex) ? hex : "#000000"}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          type="text"
          className="field-input field-input-sm"
          value={hex}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  // Typed ID scalar
  const scalarPrefixes = detectIdPrefixes(rawSchema, resolved, value);
  if (scalarPrefixes && (resolved?.type === "string" || typeof value === "string" || value === undefined)) {
    return (
      <IdPicker
        value={typeof value === "string" ? value : ""}
        prefixes={scalarPrefixes}
        index={index}
        onChange={(next) => onChange(next || undefined)}
        onNavigateId={onNavigateId}
      />
    );
  }

  // Array
  if (resolved?.type === "array" || Array.isArray(value)) {
    const items = Array.isArray(value) ? value : [];
    const rawItemSchema =
      resolved?.items && typeof resolved.items === "object"
        ? (resolved.items as JsonSchemaObject)
        : undefined;
    const resolvedItemSchema = rawItemSchema ? resolveSchemaRef(rawItemSchema) : undefined;
    const itemIdPrefixes = detectIdPrefixes(rawItemSchema, resolvedItemSchema, items[0]);
    const isObjectItems =
      resolvedItemSchema?.type === "object" ||
      items.some((it) => typeof it === "object" && it !== null);

    if (itemIdPrefixes && !isObjectItems) {
      const candidates = listCandidateIds(index, itemIdPrefixes);
      return (
        <div className="array-editor">
          <div className="form-array">
            {items.map((item, idx) => {
              const idStr = String(item);
              const exists = targetExists(idStr, index);
              return (
                <span key={`${idStr}-${idx}`} className="chip-removable">
                  <button
                    type="button"
                    className={`chip ${exists ? "" : "dangling"}`}
                    onClick={() => onNavigateId(idStr)}
                  >
                    {idStr}
                  </button>
                  <button
                    type="button"
                    className="chip-remove-btn"
                    title="Remove"
                    onClick={() => {
                      const next = [...items];
                      next.splice(idx, 1);
                      onChange(next);
                    }}
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
          <div className="array-add-row">
            <select
              className="field-input field-select"
              value={newArrayId}
              onChange={(e) => {
                const picked = e.target.value;
                if (!picked) return;
                onChange([...items, picked]);
                setNewArrayId("");
              }}
            >
              <option value="">+ Add {itemIdPrefixes.join("/")}:...</option>
              {candidates.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
        </div>
      );
    }

    return (
      <div className="array-editor">
        {items.map((item, idx) => (
          <div key={idx} className="array-item-row">
            <div style={{ flex: 1 }}>
              <FieldEditor
                {...childProps}
                fieldPath={[...fieldPath, idx]}
                entityRef={typeof (item as Record<string, unknown>)?.variant_id === "string" ? String((item as Record<string, unknown>).variant_id) : entityRef}
                value={item}
                rawSchema={rawItemSchema}
                resolvedSchema={resolvedItemSchema}
                index={index}
                onNavigateId={onNavigateId}
                onChange={(nextItem) => {
                  const next = [...items];
                  next[idx] = nextItem;
                  onChange(next);
                }}
              />
            </div>
            <button
              type="button"
              className="btn btn-xs"
              title="Remove item"
              onClick={() => {
                const next = [...items];
                next.splice(idx, 1);
                onChange(next);
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => onChange([...items, defaultForSchema(rawItemSchema)])}
        >
          + Add item
        </button>
      </div>
    );
  }

  // Nested object
  if (resolved?.type === "object" || (typeof value === "object" && value !== null && !Array.isArray(value))) {
    const obj = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
    const subProps = resolved ? collectSchemaProperties(resolved) : {};
    const keys = Array.from(new Set([...Object.keys(subProps), ...Object.keys(obj)]));

    return (
      <div className="form-object">
        {keys.map((subKey) => (
          <div key={subKey} className="form-subrow">
            <div className="form-subkey">{subKey}</div>
            <div className="form-subval">
              <FieldEditor
                {...childProps}
                fieldPath={[...fieldPath, subKey]}
                entityRef={entityRef}
                value={obj[subKey]}
                rawSchema={subProps[subKey]?.raw}
                resolvedSchema={subProps[subKey]?.resolved}
                index={index}
                onNavigateId={onNavigateId}
                onChange={(nextSub) => {
                  const nextObj = { ...obj };
                  if (nextSub === undefined) {
                    delete nextObj[subKey];
                  } else {
                    nextObj[subKey] = nextSub;
                  }
                  onChange(nextObj);
                }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  }

  // String / default
  const strVal = typeof value === "string" ? value : value == null ? "" : String(value);
  const isLong = strVal.length > 80 || strVal.includes("\n");
  if (isLong) {
    return (
      <textarea
        className="field-input field-textarea"
        rows={3}
        value={strVal}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <input
      type="text"
      className="field-input"
      value={strVal}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function FieldGroupSection({
  group,
  issueCount,
  noteCount,
  children,
}: {
  group: FieldGroup;
  issueCount: number;
  noteCount: number;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(group.defaultCollapsed);

  return (
    <div className="field-group">
      <button
        type="button"
        className="field-group-header"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
      >
        <span className="tree-caret">{collapsed ? "▸" : "▾"}</span>
        <span className="field-group-title">{group.label}</span>
        <span className="field-group-badges">
          {noteCount > 0 && <span className="indicator-note">✎{noteCount}</span>}
          {issueCount > 0 && <span className="indicator-err">✕{issueCount}</span>}
        </span>
      </button>
      {!collapsed && <div className="field-group-body">{children}</div>}
    </div>
  );
}

export function EntityForm({
  entity,
  index,
  issues,
  entityNotes = [],
  onNavigateId,
  onChangeData,
  onAddFieldNote,
  onSelectNote,
  artActions,
}: EntityFormProps) {
  const schema = getSchemaForKind(entity.kind);
  const propSchemas = useMemo(
    () => (schema ? collectSchemaProperties(schema) : {}),
    [schema],
  );

  const issuesByField = useMemo(() => {
    const map = new Map<string, ValidationIssue[]>();
    for (const issue of issues) {
      if (issue.entityKey !== entity.key) continue;
      const top = (issue.fieldPath ?? "").replace(/^\//, "").split(/[./]/)[0] || "_root";
      const list = map.get(top) ?? [];
      list.push(issue);
      map.set(top, list);
    }
    return map;
  }, [issues, entity.key]);

  const notesByField = useMemo(() => {
    const map = new Map<string, NoteEntity[]>();
    for (const note of entityNotes) {
      for (const anchor of note.anchors) {
        if (anchor.entity_id !== entity.id || !anchor.field_path || anchor.field_path === "body") {
          continue;
        }
        const top = anchor.field_path.replace(/^\//, "").split(/[./]/)[0];
        if (!top) continue;
        const list = map.get(top) ?? [];
        if (!list.includes(note)) {
          list.push(note);
          map.set(top, list);
        }
      }
    }
    return map;
  }, [entityNotes, entity.id]);

  const orderedKeys = useMemo(() => {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const key of Object.keys(propSchemas)) {
      keys.push(key);
      seen.add(key);
    }
    for (const key of Object.keys(entity.data)) {
      if (seen.has(key)) continue;
      keys.push(key);
      seen.add(key);
    }
    return keys;
  }, [propSchemas, entity.data]);

  const groups = useMemo(
    () => groupEntityFields(orderedKeys, propSchemas, entity.data, entity.kind),
    [orderedKeys, propSchemas, entity.data, entity.kind],
  );

  function handleFieldUpdate(key: string, nextVal: unknown) {
    const nextData = { ...entity.data };
    if (nextVal === undefined) {
      delete nextData[key];
    } else {
      nextData[key] = nextVal;
    }
    onChangeData(nextData);
  }

  return (
    <div className="pane-scroll">
      {artActions && ART_ENTITY_KINDS.has(entity.kind) && (
        <ArtGallery entity={entity} index={index} actions={artActions} />
      )}
      <div className="form-groups">
        {groups.map((group) => {
          const groupIssues = group.keys.reduce(
            (sum, k) => sum + (issuesByField.get(k)?.length ?? 0),
            0,
          );
          const groupNotes = group.keys.reduce(
            (sum, k) =>
              sum + (notesByField.get(k)?.filter((n) => n.status === "open").length ?? 0),
            0,
          );
          const isSingleObjectGroup =
            group.id !== "group:core" &&
            group.id !== "group:metadata" &&
            group.keys.length === 1;

          return (
            <FieldGroupSection
              key={`${entity.key}:${group.id}`}
              group={group}
              issueCount={groupIssues}
              noteCount={groupNotes}
            >
              {isSingleObjectGroup ? (
                (() => {
                  const key = group.keys[0];
                  const val = entity.data[key];
                  const fieldIssues = issuesByField.get(key) ?? [];
                  const fieldNotes = notesByField.get(key) ?? [];
                  const openFieldNotes = fieldNotes.filter((n) => n.status === "open");
                  return (
                    <div className="field-group-object-wrap">
                      {(fieldNotes.length > 0 || onAddFieldNote) && (
                        <div className="field-group-toolbar">
                          {fieldNotes.length > 0 && (
                            <button
                              type="button"
                              className={`badge ${openFieldNotes.length > 0 ? "badge-note" : "badge-ok"} field-note-badge`}
                              onClick={() =>
                                onSelectNote?.(openFieldNotes[0]?.id ?? fieldNotes[0].id)
                              }
                            >
                              ✎ {openFieldNotes.length > 0 ? openFieldNotes.length : fieldNotes.length}
                            </button>
                          )}
                          {onAddFieldNote && (
                            <button
                              type="button"
                              className="field-note-add"
                              title={`Add note on ${key}`}
                              onClick={() => onAddFieldNote(key)}
                            >
                              + note
                            </button>
                          )}
                        </div>
                      )}
                      <FieldEditor
                        entity={entity}
                        artActions={artActions}
                        fieldPath={[key]}
                        entityRef={entity.id}
                        value={val}
                        rawSchema={propSchemas[key]?.raw}
                        resolvedSchema={propSchemas[key]?.resolved}
                        index={index}
                        onNavigateId={onNavigateId}
                        onChange={(nextVal) => handleFieldUpdate(key, nextVal)}
                      />
                      {fieldIssues.map((iss) => (
                        <div key={iss.id} className={`inline-issue inline-${iss.severity}`}>
                          {iss.message}
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : (
                <div className="form-compact-list">
                  {group.keys.map((key) => {
                    const val = entity.data[key];
                    const isReadOnly =
                      READONLY_FIELDS.has(key) || DEPRECATED_REVIEW_FIELDS.has(key);
                    const fieldIssues = issuesByField.get(key) ?? [];
                    const fieldNotes = notesByField.get(key) ?? [];
                    const openFieldNotes = fieldNotes.filter((n) => n.status === "open");

                    return (
                      <div key={key} className="form-compact-row">
                        <div
                          className="form-compact-key"
                          title={String(propSchemas[key]?.resolved.description ?? key)}
                        >
                          <span className="form-compact-label">{key}</span>
                          <span className="field-note-markers">
                            {fieldNotes.length > 0 && (
                              <button
                                type="button"
                                className={`badge ${openFieldNotes.length > 0 ? "badge-note" : "badge-ok"} field-note-badge`}
                                title={`${openFieldNotes.length} open / ${fieldNotes.length} total note(s) on ${key}`}
                                onClick={() =>
                                  onSelectNote?.(openFieldNotes[0]?.id ?? fieldNotes[0].id)
                                }
                              >
                                {openFieldNotes.length > 0
                                  ? openFieldNotes.length
                                  : fieldNotes.length}
                                n
                              </button>
                            )}
                            {onAddFieldNote && !isReadOnly && (
                              <button
                                type="button"
                                className="field-note-add"
                                title={`Add note on ${key}`}
                                onClick={() => onAddFieldNote(key)}
                              >
                                +
                              </button>
                            )}
                          </span>
                        </div>
                        <div className="form-compact-val">
                          {isReadOnly ? (
                            <span className="readonly-val">
                              {val === undefined ? "—" : String(val)}
                            </span>
                          ) : (
                            <FieldEditor
                              entity={entity}
                              artActions={artActions}
                              fieldPath={[key]}
                              entityRef={entity.id}
                              value={val}
                              rawSchema={propSchemas[key]?.raw}
                              resolvedSchema={propSchemas[key]?.resolved}
                              index={index}
                              onNavigateId={onNavigateId}
                              onChange={(nextVal) => handleFieldUpdate(key, nextVal)}
                            />
                          )}
                          {fieldIssues.map((iss) => (
                            <div key={iss.id} className={`inline-issue inline-${iss.severity}`}>
                              {iss.message}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </FieldGroupSection>
          );
        })}
      </div>
    </div>
  );
}
