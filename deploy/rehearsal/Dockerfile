# One image for Account, Slate, Streamer, the heartbeat board and both Crank hosts. The command picks the
# service. Build from the repo root: docker build -f deploy/rehearsal/Dockerfile .
# Node 24 runs the TypeScript sources directly, as the services do in development.
FROM node:24-slim

ENV HUSKY=0 YARN_ENABLE_TELEMETRY=0 NODE_ENV=production
WORKDIR /app

# The pinned Yarn from the repo, so `yarn workspace ...` works as a start command.
COPY .yarn/releases .yarn/releases
RUN chmod +x .yarn/releases/*.cjs && ln -sf "$(ls /app/.yarn/releases/*.cjs)" /usr/local/bin/yarn

# Manifests first so the install layer caches until a dependency changes.
COPY package.json yarn.lock .yarnrc.yml ./
COPY packages/account-service/package.json packages/account-service/
COPY packages/slate-service/package.json packages/slate-service/
COPY packages/crank-service/package.json packages/crank-service/
COPY packages/predict-client/package.json packages/predict-client/
RUN yarn workspaces focus --production @flashstep/account-service @flashstep/slate-service @flashstep/crank-service \
  && yarn cache clean --all

COPY packages/account-service packages/account-service
COPY packages/slate-service packages/slate-service
COPY packages/crank-service packages/crank-service
COPY packages/predict-client packages/predict-client
# Empty schedule files for Crank hosts that only run Streamer jobs.
COPY deploy/rehearsal/schedules /schedules

# /state is the shared Crank and Streamer volume, /data is Account's. Named volumes copy this ownership on first use.
RUN mkdir -p /state /data && chown -R node:node /state /data /app
USER node
EXPOSE 3200 3300 3400 3500
