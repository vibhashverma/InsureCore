# Shared by insurance-api and workers (workers import the API's domain code). Build context = repo root.
#   docker build -f docker/node.Dockerfile --build-arg APP=insurance-api -t insurecore-api .
#   docker build -f docker/node.Dockerfile --build-arg APP=workers        -t insurecore-workers .
FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/insurance-api/package.json apps/insurance-api/
COPY apps/workers/package.json apps/workers/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace @insurecore/insurance-api --workspace @insurecore/workers --include-workspace-root=false

FROM node:22-alpine
ARG APP=insurance-api
ENV NODE_ENV=production APP=${APP}
WORKDIR /repo
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
COPY --from=deps /repo/node_modules ./node_modules
COPY apps/insurance-api ./apps/insurance-api
COPY apps/workers ./apps/workers
COPY database ./database
RUN mkdir -p /data/storage && chown -R app:app /data /repo
USER app
WORKDIR /repo/apps/${APP}
ENV MIGRATIONS_DIR=/repo/database/migrations STORAGE_DIR=/data/storage
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT:-4100}/health || exit 1
CMD ["sh", "-c", "exec node --import tsx src/$([ \"$APP\" = workers ] && echo index.ts || echo server.ts)"]
