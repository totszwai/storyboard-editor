import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { StoryRepoContext } from "./context.js";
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

export function createStoryMcpServer(ctx: StoryRepoContext): McpServer {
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
    registerEditFieldTool(server, ctx);
    registerEditBodyTool(server, ctx);
    registerMoveSceneTool(server, ctx);
    registerCreateEntityTool(server, ctx);
    registerAddNoteTool(server, ctx);
    registerReplyNoteTool(server, ctx);
    registerResolveNoteTool(server, ctx);
  }

  return server;
}

export async function startStdioServer(ctx: StoryRepoContext): Promise<McpServer> {
  const server = createStoryMcpServer(ctx);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
