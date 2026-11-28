# Flakeprint backend. Build from the repository root:
#   docker build -f backend/Dockerfile -t flakeprint-backend .
FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/action/package.json packages/action/
COPY packages/cli/package.json packages/cli/
COPY packages/mcp/package.json packages/mcp/
COPY apps/web/package.json apps/web/
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --filter "@flakeprint/backend..."
COPY packages/core packages/core
COPY packages/mcp packages/mcp
COPY backend backend
RUN pnpm --filter @flakeprint/backend run build

FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 FLAKEPRINT_DB=/data/flakeprint.db
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --from=build /repo/backend/dist/server.mjs ./server.mjs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "server.mjs"]
