# syntax=docker/dockerfile:1
# FwZugsApp – one image with backend and web app (linux/amd64, Synology DS918+)

ARG NODE_IMAGE=docker.io/library/node:22.24-alpine3.25

# --- Build: install all dependencies, build web app and server ---
FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY updater/package.json updater/
RUN npm ci --no-audit --no-fund
COPY . .
ARG APP_VERSION
RUN APP_VERSION=${APP_VERSION} npm run build

# --- Runtime dependencies of the server only ---
FROM ${NODE_IMAGE} AS deps
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY updater/package.json updater/
RUN npm ci --omit=dev --no-audit --no-fund --workspace @fwzug/server --include-workspace-root=false \
  && rm -rf node_modules/@fwzug

# --- Only for its backup programs ---
FROM docker.io/library/postgres:16-alpine AS postgres

# --- Runtime ---
FROM ${NODE_IMAGE}
# npm, npx, corepack and yarn are not needed at runtime: less attack surface
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# pg_dump, pg_restore and psql of the same version as the database. Alpine itself only has
# newer ones, whose backups an older server might not read. The packages are their libraries.
# apk upgrade: security fixes of Alpine (e.g. busybox) before a new Node image is out
RUN apk upgrade --no-cache && apk add --no-cache krb5-libs libedit libldap lz4-libs zstd-libs
COPY --from=postgres /usr/local/bin/pg_dump /usr/local/bin/pg_restore /usr/local/bin/psql /usr/local/bin/
COPY --from=postgres /usr/local/lib/libpq.so.5 /usr/local/lib/
RUN pg_dump --version && pg_restore --version && psql --version
ENV NODE_ENV=production \
  PORT=3000
WORKDIR /app
RUN echo '{"type":"module"}' > package.json
COPY --from=deps /src/node_modules ./node_modules
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/drizzle ./drizzle
COPY --from=build /src/apps/server/public ./public
ARG APP_VERSION
LABEL org.opencontainers.image.title="FwZugsApp" \
  org.opencontainers.image.source="https://github.com/Dave281-ctl/FwZugsApp" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.version="${APP_VERSION}"
# Compose runs the app as PUID:PGID; "node" is the fallback without compose
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
