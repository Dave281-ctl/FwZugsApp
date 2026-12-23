# syntax=docker/dockerfile:1
# Updater of FwZugsApp: no dependencies and no build, Node runs the TypeScript files directly
ARG NODE_IMAGE=docker.io/library/node:22.24-alpine3.25
FROM ${NODE_IMAGE}
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# Security fixes of Alpine (e.g. busybox) before a new Node image is out
RUN apk upgrade --no-cache
ENV NODE_ENV=production NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /updater
COPY package.json ./
COPY src ./src
ARG APP_VERSION
LABEL org.opencontainers.image.title="FwZugsApp Updater" \
  org.opencontainers.image.source="https://github.com/Dave281-ctl/FwZugsApp" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.version="${APP_VERSION}"
CMD ["node", "src/main.ts"]
