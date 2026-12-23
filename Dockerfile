# syntax=docker/dockerfile:1
# The image of Backstage on Docker Hardened Images: Debian 13, no shell, no compilers, no apt or npm, uid 65532.
# Built on the host by scripts/release.sh from the copies of these bases in Harbor (dhi.io asks for a login).
ARG NODE_DEV=dhi.io/node:24-debian13-dev@sha256:6598831c588dbe3d0075c72301b9a55c34245118e717bb1c40eb228e13977343
ARG NODE=dhi.io/node:24-debian13@sha256:1358b5eba9e6a28d22b27370b7c32ca2a8f5fe83879445978801405a5616d9dd
# the final image: Python (mkdocs of TechDocs) has every library that the binary of Node needs, not the other way round
ARG BASE=dhi.io/python:3.15-debian13@sha256:af0b72322de119398e4669a555094d7a41ff3e2a362cc7f4a61135ee881e4d3d

# Stage 1 - only the package.json files, so that the install is cached until one changes
FROM ${NODE_DEV} AS packages
WORKDIR /app
COPY package.json yarn.lock ./
COPY packages packages
COPY plugins plugins
RUN find packages plugins \! -name "package.json" -mindepth 2 -maxdepth 2 -exec rm -rf {} \+

# Stage 2 - the compilers for the native modules (isolated-vm, better-sqlite3) whose binary cannot be downloaded
FROM ${NODE_DEV} AS tools
RUN apt-get update && apt-get install -y --no-install-recommends python3 g++ make gzip && rm -rf /var/lib/apt/lists/*
# node-gyp: the one npm brings; the cache folder exists before the mounts, or it would belong to root
RUN printf '#!/bin/sh\nexec node /usr/lib/nodejs/npm/node_modules/node-gyp/bin/node-gyp.js "$@"\n' > /usr/bin/node-gyp && chmod +x /usr/bin/node-gyp \
    && mkdir -p /app /home/node/.cache/yarn && chown -R node:node /app /home/node
USER node
WORKDIR /app
ENV YARN_CACHE_FOLDER=/home/node/.cache/yarn

# Stage 3 - build the packages
FROM tools AS build
COPY --from=packages --chown=node:node /app .
RUN --mount=type=cache,id=backstage-yarn,target=/home/node/.cache/yarn,sharing=locked,uid=1000,gid=1000 \
    yarn install --frozen-lockfile --network-timeout 600000
COPY --chown=node:node . .
RUN yarn --cwd packages/backend build
RUN mkdir packages/backend/dist/skeleton packages/backend/dist/bundle \
    && tar xzf packages/backend/dist/skeleton.tar.gz -C packages/backend/dist/skeleton \
    && tar xzf packages/backend/dist/bundle.tar.gz -C packages/backend/dist/bundle

# Stage 4 - the backend with its production dependencies
FROM tools AS production
COPY --from=build --chown=node:node /app/yarn.lock /app/package.json /app/packages/backend/dist/skeleton/ ./
RUN --mount=type=cache,id=backstage-yarn,target=/home/node/.cache/yarn,sharing=locked,uid=1000,gid=1000 \
    yarn install --frozen-lockfile --production --network-timeout 600000
COPY --from=build --chown=node:node /app/packages/backend/dist/bundle/ ./
COPY --chown=node:node app-config.yaml app-config.production.yaml ./

# Stage 5 - Claude Code, for the runner "claude-code" of the assistants (plugins/ops-assistant-backend/src/claudeCode.ts):
# it answers with the operator's Claude subscription instead of the API. Pinned; it never updates itself
# (DISABLE_AUTOUPDATER in the runner).
FROM ${NODE_DEV} AS claude
ARG CLAUDE_CODE_VERSION=2.1.296
RUN npm install -g --prefix /opt/claude --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
    && /opt/claude/bin/claude --version

# Stage 6 - mkdocs for TechDocs, installed by the very Python that runs it (that image brings pip, but no shell)
FROM ${BASE} AS mkdocs
USER 0
ENV HOME=/tmp
RUN ["python3", "-m", "venv", "--without-pip", "/opt/venv"]
RUN ["pip", "--python", "/opt/venv/bin/python3", "install", "--no-cache-dir", "mkdocs-techdocs-core==1.4.2"]

FROM ${NODE} AS node

# Stage 7 - the image
FROM ${BASE}
COPY --from=node /usr/bin/node /usr/bin/node
COPY --from=mkdocs /opt/venv /opt/venv
COPY --from=claude /opt/claude /opt/claude
# owned by root: the process cannot change its own code
COPY --from=production --chown=0:0 /app /app
ENV PATH=/opt/venv/bin:/opt/claude/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    NODE_ENV=production \
    NODE_OPTIONS=--no-node-snapshot
WORKDIR /app
USER 65532:65532
CMD ["node", "packages/backend", "--config", "app-config.yaml", "--config", "app-config.production.yaml"]
