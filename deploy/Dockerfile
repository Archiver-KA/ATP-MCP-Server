# ATP MCP Server — Node container image.
# Build from the repository root:  docker build -f deploy/Dockerfile -t atp-mcp-server .
# Pin the base image by digest in your registry before release (RELEASE_GATES);
# the tag below matches the Node version the test suite was run with.
ARG NODE_IMAGE=node:22.23.4-bookworm-slim

# ---- build: full dependency set, compile TypeScript to dist/
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---- runtime: production dependencies only, non-root, no build tooling
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    ATP_MCP_HOST=0.0.0.0 \
    ATP_MCP_PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
# The image's built-in unprivileged "node" user; the app needs no writable paths.
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.ATP_MCP_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
