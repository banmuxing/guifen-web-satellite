FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
COPY tests ./tests

RUN npm run build
RUN npm prune --omit=dev --no-audit --no-fund

FROM gcr.io/distroless/nodejs22-debian13:nonroot AS runtime

ARG CORE_BUILD_COMMIT=unknown

ENV NODE_ENV=production \
    CORE_BUILD_COMMIT=${CORE_BUILD_COMMIT} \
    CORE_HOST=0.0.0.0 \
    CORE_PORT=8788 \
    CORE_DATABASE_PATH=/app/data/core.sqlite

WORKDIR /app

COPY --from=build --chown=nonroot:nonroot /app/package.json ./package.json
COPY --from=build --chown=nonroot:nonroot /app/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /app/dist ./dist

USER nonroot:nonroot

EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:8788/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["dist/src/index.js"]
