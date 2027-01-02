# syntax=docker/dockerfile:1
# The image of Backstage on Docker Hardened Images: Debian 13, no shell, no compilers, no apt or npm, uid 65532.
# Built on the host by scripts/release.sh from the copies of these bases in Harbor (dhi.io asks for a login).
ARG NODE_DEV=dhi.io/node:24-debian13-dev@sha256:110615b414375898c45cad1c8662229fcf927c5a2616a8dd423d2add2f2b2bab
ARG NODE=dhi.io/node:24-debian13@sha256:8fcb9970d5e80d20ba1c30dd09f3d5d1fd373d6e61d21f7bd8f81cc275010ffb
# the final image: Python (mkdocs of TechDocs) has every library that the binary of Node needs, not the other way round
ARG BASE=dhi.io/python:3.15-debian13@sha256:b4f7d664c50bffe12d36d597ad8e8ac4e61c51926236b2cfa3a8a6d8e4bdf789

# Stage 1 - only the package.json files, so that the install is cached until one changes
FROM ${NODE_DEV} AS packages
WORKDIR /app
COPY package.json yarn.lock ./
COPY packages packages
COPY plugins plugins
RUN find packages plugins \! -name "package.json" -mindepth 2 -maxdepth 2 -exec rm -rf {} \+

# Stage 2 - the compilers for the native module (better-sqlite3) whose binary cannot be downloaded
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
RUN ["pip", "--python", "/opt/venv/bin/python3", "install", "--no-cache-dir", "mkdocs-techdocs-core==2.0.0"]

FROM ${NODE} AS node

# Stage 7 - the base without the Debian packages that nothing here uses (docker/trim.py)
FROM ${BASE} AS root
USER 0
COPY --from=node /usr/bin/node /usr/bin/node
COPY docker/trim.py /tmp/trim.py
RUN ["python3", "/tmp/trim.py"]
RUN ["python3", "-c", "import os; os.remove('/tmp/trim.py')"]

# Stage 8 - the image: from scratch, so that what was taken out is not in a layer below either
FROM scratch
COPY --from=root / /
COPY --from=mkdocs /opt/venv /opt/venv
COPY --from=claude /opt/claude /opt/claude
# owned by root: the process cannot change its own code
COPY --from=production --chown=0:0 /app /app
ENV PATH=/opt/venv/bin:/opt/claude/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
    NODE_ENV=production \
    NODE_OPTIONS=--no-node-snapshot
WORKDIR /app
USER 65532:65532
CMD ["node", "packages/backend", "--config", "app-config.yaml", "--config", "app-config.production.yaml"]
