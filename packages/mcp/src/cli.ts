#!/usr/bin/env node
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { StoryRepoContext } from "./context.js";
import { startHttpServer, validateTokens } from "./httpServer.js";
import { startStdioServer } from "./server.js";
import { AutoCommitter, readAutoCommitOptions } from "./autoCommit.js";

interface CliArgs {
  repo?: string;
  transport: "stdio" | "http";
  host: string;
  port: number;
  readonly: boolean;
  notesOnly: boolean;
  autoCommit: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    repo: process.env.STORY_REPO,
    transport: "stdio",
    host: "127.0.0.1",
    port: 3847,
    readonly: false,
    notesOnly: process.env.NOTES_ONLY === "1",
    autoCommit: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--readonly") {
      args.readonly = true;
    } else if (token === "--notes-only") {
      args.notesOnly = true;
    } else if (token === "--auto-commit") {
      args.autoCommit = true;
    } else if (token === "--repo" && argv[i + 1]) {
      args.repo = argv[++i];
    } else if (token.startsWith("--repo=")) {
      args.repo = token.slice("--repo=".length);
    } else if (token === "--transport" && argv[i + 1]) {
      const value = argv[++i];
      if (value !== "stdio" && value !== "http") {
        throw new Error(`Invalid --transport "${value}". Expected "stdio" or "http".`);
      }
      args.transport = value;
    } else if (token.startsWith("--transport=")) {
      const value = token.slice("--transport=".length);
      if (value !== "stdio" && value !== "http") {
        throw new Error(`Invalid --transport "${value}". Expected "stdio" or "http".`);
      }
      args.transport = value;
    } else if (token === "--host" && argv[i + 1]) {
      args.host = argv[++i];
    } else if (token.startsWith("--host=")) {
      args.host = token.slice("--host=".length);
    } else if (token === "--port" && argv[i + 1]) {
      args.port = Number(argv[++i]);
    } else if (token.startsWith("--port=")) {
      args.port = Number(token.slice("--port=".length));
    } else if (token === "--") {
      continue;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) {
    throw new Error(`Invalid --port "${args.port}".`);
  }

  return args;
}

function printHelp(): void {
  process.stderr.write(
    [
      "storyboard-mcp — Agent MCP server for story-ip-repo-workflow repositories",
      "",
      "Usage:",
      "  storyboard-mcp --repo <path> [--transport stdio|http] [--host 127.0.0.1] [--port 3847] [--readonly] [--notes-only] [--auto-commit]",
      "",
      "Environment variables:",
      "  STORY_REPO       Default story repository path if --repo is omitted",
      "  STORY_MCP_TOKEN  Optional bearer token required for HTTP requests (never logged)",
      "  STORY_MCP_REVIEW_TOKEN  Optional second HTTP bearer token: read and notes only",
      "  NOTES_ONLY       Set to 1 to allow only read and note tools (same as --notes-only)",
      "  AUTO_COMMIT      Set to 1 to commit story changes after an idle period (same as --auto-commit; off with --readonly)",
      "  AUTO_COMMIT_IDLE_SEC  Seconds without changes before auto-committing (default 30)",
      "  AUTO_PUSH        Set to 1 to push auto-commits to the remote branch (default origin main)",
      "  AUTO_COMMIT_REMOTE / AUTO_COMMIT_BRANCH  Remote and branch to sync with (default origin / main)",
      "  GIT_CREDENTIALS_FILE  Credentials file for git pull/push (overrides the repo's credential.helper)",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (!args.repo) {
    printHelp();
    process.stderr.write("Error: --repo <path> or STORY_REPO environment variable is required.\n");
    process.exit(1);
  }

  const repoRoot = resolve(args.repo);
  if (!existsSync(repoRoot) || !statSync(repoRoot).isDirectory()) {
    process.stderr.write(`Error: story repo directory does not exist: ${repoRoot}\n`);
    process.exit(1);
  }

  const ctx = new StoryRepoContext({
    repoRoot,
    readonly: args.readonly,
    notesOnly: args.notesOnly,
  });

  const autoCommitOptions = readAutoCommitOptions(repoRoot, args.autoCommit, args.readonly);
  if (autoCommitOptions) {
    const autoCommit = new AutoCommitter(autoCommitOptions);
    if (await autoCommit.start()) ctx.autoCommit = autoCommit;
  }

  if (args.transport === "http") {
    const token = process.env.STORY_MCP_TOKEN;
    const reviewToken = process.env.STORY_MCP_REVIEW_TOKEN;
    validateTokens(token || undefined, reviewToken || undefined);
    const running = await startHttpServer({
      ctx,
      host: args.host,
      port: args.port,
      token,
      reviewToken,
    });
    const authLabel = token ? "bearer-token-required" : "no-auth";
    const modeLabel = args.readonly ? "readonly" : args.notesOnly ? "notes-only" : "read-write";
    process.stderr.write(
      `storyboard-mcp listening on ${running.url} (${modeLabel}, ${authLabel}, repo=${repoRoot})\n`,
    );

    const shutdown = () => {
      void running
        .close()
        .finally(() => ctx.autoCommit?.stop())
        .finally(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  await startStdioServer(ctx);
}

main().catch((err) => {
  process.stderr.write(`storyboard-mcp fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
