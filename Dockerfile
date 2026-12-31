# syntax=docker/dockerfile:1.7
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base

FROM base AS builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g corepack@0.36.0 --force
RUN corepack enable

WORKDIR /app

# Copy only manifests first so the install layer caches across source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/
COPY apps/server/package.json ./apps/server/
COPY packages/domain/package.json ./packages/domain/
COPY packages/api/package.json ./packages/api/
COPY packages/eslint-config/package.json ./packages/eslint-config/
COPY packages/typescript-config/package.json ./packages/typescript-config/

# No dependency needs its install scripts here: better-sqlite3 and esbuild
# ship prebuilt binaries.
RUN CI=true pnpm install --frozen-lockfile --ignore-scripts

COPY . .
RUN pnpm build
RUN pnpm deploy --filter-prod=server --prod --legacy --ignore-scripts /prod/server

FROM base AS runner
# The server does not need npm, and image scanners report its dependencies.
RUN rm -r /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs athena

WORKDIR /app

# Copy the deployed server (includes prod dependencies)
COPY --from=builder --chown=athena:nodejs /prod/server ./

# Copy compiled code
COPY --from=builder --chown=athena:nodejs /app/apps/server/dist ./dist

# Copy web assets
COPY --from=builder --chown=athena:nodejs /app/apps/web/dist ./public

# Setup directories
RUN mkdir -p /data && chown -R athena:nodejs /data

USER athena
VOLUME /data
EXPOSE 4000
ENV NODE_ENV=production
ENV DB_PATH=/data

CMD ["node", "dist/index.js"]
