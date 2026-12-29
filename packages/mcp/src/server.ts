import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { StoryRepoContext } from "./context.js";
import { errJson } from "./tools/helpers.js";
import { registerAcceptSuggestionTool } from "./tools/acceptSuggestion.js";
import { registerAddNoteTool } from "./tools/addNote.js";
import { registerCreateEntityTool } from "./tools/createEntity.js";
import { registerEditBodyTool } from "./tools/editBody.js";
import { registerEditFieldTool } from "./tools/editField.js";
import { registerGetChangesTool } from "./tools/getChanges.js";
import { registerGetEntityTool } from "./tools/getEntity.js";
import { registerListNotesTool } from "./tools/listNotes.js";
import { registerListOutlineTool } from "./tools/listOutline.js";
import { registerListUnreviewedTool } from "./tools/listUnreviewed.js";
import { registerMarkReviewedTool } from "./tools/markReviewed.js";
import { registerMoveSceneTool } from "./tools/moveScene.js";
import { registerReplyNoteTool } from "./tools/replyNote.js";
import { registerResolveNoteTool } from "./tools/resolveNote.js";
import { registerSearchTool } from "./tools/search.js";
import { registerValidateTool } from "./tools/validate.js";

export const MCP_SERVER_NAME = "storyboard-editor-mcp";
export const MCP_SERVER_VERSION = "0.1.0";

/** `review` may read and write notes/review cursors, but never story entities. */
export type McpRole = "full" | "review";

const STORY_WRITE_TOOLS = ["edit_field", "edit_body", "move_scene", "create_entity", "accept_suggestion"];

export function createStoryMcpServer(ctx: StoryRepoContext, role: McpRole = "full"): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  // Read-only tools (always registered)
  registerGetEntityTool(server, ctx);
  registerSearchTool(server, ctx);
  registerListOutlineTool(server, ctx);
  registerListUnreviewedTool(server, ctx);
  registerGetChangesTool(server, ctx);
  registerListNotesTool(server, ctx);
  registerValidateTool(server, ctx);

  // Write tools (disabled when --readonly is active)
  if (!ctx.readonly) {
    registerMarkReviewedTool(server, ctx);
    registerAddNoteTool(server, ctx);
    registerReplyNoteTool(server, ctx);
    registerResolveNoteTool(server, ctx);

    // Story-entity writes (full role only)
    if (role === "full" && !ctx.notesOnly) {
      registerEditFieldTool(server, ctx);
      registerEditBodyTool(server, ctx);
      registerMoveSceneTool(server, ctx);
      registerCreateEntityTool(server, ctx);
      registerAcceptSuggestionTool(server, ctx);
    } else {
      denyStoryWriteTools(server);
    }
  }

  return server;
}

// Unregistered tools would fail with a generic "not found"; answer with a clear permission error instead.
function denyStoryWriteTools(server: McpServer): void {
  type CallToolHandler = (request: unknown, extra: unknown) => Promise<never>;
  const handlers = (server.server as unknown as { _requestHandlers: Map<string, CallToolHandler> })
    ._requestHandlers;
  const callTool = handlers.get("tools/call")!;
  server.server.setRequestHandler(CallToolRequestSchema, (request, extra) => {
    const toolName = request.params.name;
    if (!STORY_WRITE_TOOLS.includes(toolName)) return callTool(request, extra) as never;
    return errJson(`Permission denied: the review role cannot call ${toolName}, which edits story content.`, {
      code: "PERMISSION_DENIED",
      tool: toolName,
    });
  });
}

export async function startStdioServer(ctx: StoryRepoContext): Promise<McpServer> {
  const server = createStoryMcpServer(ctx);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
