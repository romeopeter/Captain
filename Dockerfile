# syntax=docker/dockerfile:1
#
# Captain: API + admin UI in one image (the apps/starter app with every first-party module).
#
#   docker build -t captain .
#   docker run -p 9000:9000 -e CPT_JWT_SECRET=$(openssl rand -base64 48) -v captain-data:/data captain
#
# Choose the product with CPT_PRESET (cms-only | commerce-only | full-2cms) and the infrastructure
# with environment variables (DATABASE_URL, CPT_STORAGE, CPT_EVENTS, ...). See README "Deployment".

ARG NODE_VERSION=22

# ---- build: install everything, compile the packages and the admin, then drop dev dependencies ----
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV TURBO_TELEMETRY_DISABLED=1
# Manifests first: the dependency layer is reused until a package.json or the lockfile changes.
COPY package.json package-lock.json ./
COPY apps/starter/package.json apps/starter/
COPY packages/core/package.json packages/core/
COPY packages/content/package.json packages/content/
COPY packages/commerce/package.json packages/commerce/
COPY packages/bridge-2cms/package.json packages/bridge-2cms/
COPY packages/payment-manual/package.json packages/payment-manual/
COPY packages/payment-paystack/package.json packages/payment-paystack/
COPY packages/admin-shell/package.json packages/admin-shell/
COPY packages/sdk/package.json packages/sdk/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx turbo run build --filter=@cpt/starter... \
  && npm prune --omit=dev --no-audit --no-fund \
  && rm -rf packages/*/src packages/*/test apps/starter/test .turbo packages/*/.turbo

# ---- runtime: Node + the built app, no compilers, no dev dependencies, unprivileged user ----------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=9000 \
    HOST=0.0.0.0 \
    CPT_PRESET=full-2cms \
    DATABASE_URL=file:/data/captain.db \
    CPT_UPLOADS_DIR=/data/uploads
WORKDIR /app
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /data && chown node:node /data
USER node
WORKDIR /app/apps/starter
VOLUME ["/data"]
EXPOSE 9000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health/live`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# SIGTERM (docker stop) drains in-flight events and closes the database before exiting.
CMD ["node", "/app/packages/core/dist/bin.js", "start"]
