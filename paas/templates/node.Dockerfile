# ITC-HOST PaaS — Node.js (generated; add your own Dockerfile to override)
# Node {{NODE}}: from the setting, .nvmrc, package.json engines.node or render.yaml (default: LTS)
FROM node:{{NODE}}-bookworm-slim
# glibc image (not alpine): prebuilt native modules (prisma, bcrypt, sharp …) just work
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV PORT=8000 NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
# dependencies first: an unchanged lock file → node_modules comes from the build cache (fast redeploys)
{{DEPS_COPY}}
RUN --mount=type=cache,target=/root/.npm --mount=type=cache,target=/root/.cache ({{INSTALL}}) && chown -R node:node /app
COPY --chown=node:node . .
{{BUILD_ARGS}}
# only files the build made change owner: re-owning all of node_modules would copy it into one more layer
RUN export NODE_OPTIONS=--max-old-space-size=2048 && {{BUILD}} && {{PRUNE}} && find /app -xdev ! -user node -exec chown -h node:node {} +
ENV NODE_ENV=production
USER node
EXPOSE 8000
CMD ["npm", "start"]
