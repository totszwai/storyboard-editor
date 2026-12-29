import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildStoryOutline, type OrderedBookNode, type OrderedChapterNode } from "@storyboard-editor/repo";
import type { StoryRepoContext } from "../context.js";
import { okJson } from "./helpers.js";

function mapChapter(chapter: OrderedChapterNode) {
  return {
    id: chapter.chapterId,
    title: chapter.entity?.title ?? chapter.chapterId,
    display_number: chapter.displayNumber,
    file_path: chapter.entity?.path ?? null,
    missing: !chapter.entity,
    scenes: chapter.scenes.map((scene) => ({
      id: scene.sceneId,
      title: scene.entity?.title ?? scene.sceneId,
      display_number: scene.displayNumber,
      file_path: scene.entity?.path ?? null,
      missing: !scene.entity,
    })),
  };
}

function mapBook(book: OrderedBookNode) {
  return {
    id: book.bookId,
    title: book.entity?.title ?? book.bookId,
    display_number: book.displayNumber,
    file_path: book.entity?.path ?? null,
    missing: !book.entity,
    acts: book.acts.map((act) => ({
      id: act.actId,
      title: act.title,
      display_number: act.displayNumber,
      chapters: act.chapters.map(mapChapter),
    })),
    chapters: book.chapters.map(mapChapter),
  };
}

export function registerListOutlineTool(server: McpServer, ctx: StoryRepoContext): void {
  server.registerTool(
    "list_outline",
    {
      description:
        "Return the ordered series -> book -> act -> chapter -> scene hierarchy plus unplaced scenes.",
      inputSchema: {},
    },
    async () => {
      const index = ctx.loadIndex();
      const outline = buildStoryOutline(index);
      return okJson({
        series: outline.series.map((s) => ({
          id: s.entity.id,
          title: s.entity.title,
          file_path: s.entity.path,
          books: s.books.map(mapBook),
        })),
        unplaced_books: outline.unplacedBooks.map(mapBook),
        unplaced_chapters: outline.unplacedChapters.map(mapChapter),
        unplaced_scenes: outline.unplacedScenes.map((scene) => ({
          id: scene.id,
          title: scene.title,
          file_path: scene.path,
        })),
      });
    },
  );
}
