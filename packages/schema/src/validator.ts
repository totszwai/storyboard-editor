import Ajv2020 from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { ALL_BUNDLED_SCHEMAS, ENTITY_SCHEMAS, type EntityKind } from "./registry.js";

export interface SchemaValidationIssue {
  path: string;
  message: string;
  keyword: string;
}

export interface SchemaValidator {
  validate(kind: EntityKind, data: unknown): SchemaValidationIssue[];
}

function formatError(err: ErrorObject): SchemaValidationIssue {
  const path = err.instancePath || "/";
  const detail = err.message ?? "invalid value";
  const extra =
    err.keyword === "additionalProperties" && typeof err.params?.additionalProperty === "string"
      ? ` ("${err.params.additionalProperty}")`
      : "";
  return {
    path,
    message: `${detail}${extra}`,
    keyword: err.keyword,
  };
}

export function createSchemaValidator(): SchemaValidator {
  const AjvCtor = (Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020;
  const applyFormats = (addFormats as unknown as { default?: typeof addFormats }).default ?? addFormats;

  const ajv = new AjvCtor({
    allErrors: true,
    strict: false,
  });
  applyFormats(ajv);

  for (const schema of ALL_BUNDLED_SCHEMAS) {
    const schemaId = typeof schema.$id === "string" ? schema.$id : undefined;
    if (schemaId && !ajv.getSchema(schemaId)) {
      ajv.addSchema(schema, schemaId);
    }
  }

  const compiled = new Map<EntityKind, ValidateFunction>();
  for (const [kind, schema] of Object.entries(ENTITY_SCHEMAS) as [EntityKind, Record<string, unknown>][]) {
    const schemaId = typeof schema.$id === "string" ? schema.$id : "";
    const fn = ajv.getSchema(schemaId) ?? ajv.compile(schema);
    compiled.set(kind, fn);
  }

  return {
    validate(kind: EntityKind, data: unknown): SchemaValidationIssue[] {
      const fn = compiled.get(kind);
      if (!fn) return [];
      const ok = fn(data);
      if (ok || !fn.errors) return [];
      return fn.errors.map(formatError);
    },
  };
}
