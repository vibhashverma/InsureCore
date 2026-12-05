#   docker build -f docker/web.Dockerfile -t insurecore-web .      (build context = repo root)
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/insurance-api/package.json apps/insurance-api/
COPY apps/workers/package.json apps/workers/
RUN npm ci --workspace @insurecore/web --include-workspace-root=false
COPY apps/web ./apps/web
ARG API_INTERNAL_URL=http://api:4100
ARG NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS=true
ENV API_INTERNAL_URL=${API_INTERNAL_URL} NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS=${NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS} NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace @insurecore/web

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app && apk add --no-cache wget
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
USER app
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3100/login >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
