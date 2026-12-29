# syntax=docker/dockerfile:1
# Build the MCP server and its workspace dependencies.
FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @storyboard-editor/mcp... \
    && pnpm --filter @storyboard-editor/mcp... build \
    && pnpm --filter @storyboard-editor/mcp deploy --prod --legacy /out

# Runtime: Node, git (used by get_changes), and the deployed MCP only.
FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory '*'
WORKDIR /app
COPY --from=build /out /app
COPY docker/mcp-entrypoint.sh /usr/local/bin/mcp-entrypoint.sh

# HOME must be writable when run as an arbitrary uid (e.g. --user 3002:3002).
ENV HOME=/tmp
EXPOSE 3847
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3847) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["mcp-entrypoint.sh"]
