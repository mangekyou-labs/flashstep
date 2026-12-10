# Gateway and a private Kora v2.0.5 in one image, for a single-port host such as Render's free Docker web service.
# Build from the repository root:  docker build -f packages/kora-gateway/Dockerfile -t flashstep-kora-gateway .
FROM ghcr.io/solana-foundation/kora:v2.0.5 AS kora

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=kora /usr/local/bin/kora /usr/local/bin/kora

WORKDIR /app
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases .yarn/releases
COPY packages/predict-client packages/predict-client
COPY packages/kora-gateway packages/kora-gateway
RUN corepack enable && yarn workspaces focus @flashstep/kora-gateway --production && yarn cache clean --all

ENV NODE_ENV=production KORA_URL=http://127.0.0.1:8080 PORT=8090
EXPOSE 8090
USER node
CMD ["packages/kora-gateway/docker-entrypoint.sh"]
