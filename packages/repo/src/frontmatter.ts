import { parse as parseYaml } from "yaml";

export interface ParsedMarkdown {
  hasFrontmatter: boolean;
  data: Record<string, unknown> | null;
  rawFrontmatterBlock: string;
  yamlText: string;
  body: string;
  eol: string;
  error?: string;
}

/**
 * Splits YAML frontmatter from markdown body while keeping `body` byte-for-byte identical
 * to the slice after the closing delimiter line.
 */
export function parseMarkdownFrontmatter(raw: string): ParsedMarkdown {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = bom ? raw.slice(1) : raw;

  const openMatch = /^---(\r?\n)/.exec(text);
  if (!openMatch) {
    return {
      hasFrontmatter: false,
      data: null,
      rawFrontmatterBlock: "",
      yamlText: "",
      body: raw,
      eol: raw.includes("\r\n") ? "\r\n" : "\n",
    };
  }

  const eol = openMatch[1];
  const afterOpen = openMatch[0].length;
  const closeRegex = /^---(?:\r?\n|$)/gm;
  closeRegex.lastIndex = afterOpen;
  const closeMatch = closeRegex.exec(text);

  if (!closeMatch) {
    return {
      hasFrontmatter: false,
      data: null,
      rawFrontmatterBlock: "",
      yamlText: "",
      body: raw,
      eol,
    };
  }

  const yamlText = text.slice(afterOpen, closeMatch.index);
  const blockEnd = closeMatch.index + closeMatch[0].length;
  const rawFrontmatterBlock = bom + text.slice(0, blockEnd);
  const body = text.slice(blockEnd);

  try {
    const parsed = parseYaml(yamlText);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        hasFrontmatter: true,
        data: null,
        rawFrontmatterBlock,
        yamlText,
        body,
        eol,
        error: "Frontmatter must be a YAML mapping/object",
      };
    }
    return {
      hasFrontmatter: true,
      data: parsed as Record<string, unknown>,
      rawFrontmatterBlock,
      yamlText,
      body,
      eol,
    };
  } catch (err) {
    return {
      hasFrontmatter: true,
      data: null,
      rawFrontmatterBlock,
      yamlText,
      body,
      eol,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function serializeMarkdownFrontmatter(rawFrontmatterBlock: string, body: string): string {
  return rawFrontmatterBlock + body;
}

export function replaceMarkdownFrontmatter(yamlText: string, body: string, eol = "\n"): string {
  const normalizedYaml = yamlText.endsWith("\n") ? yamlText : `${yamlText}${eol}`;
  return `---${eol}${normalizedYaml}---${eol}${body}`;
}
