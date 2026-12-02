# Mirkomil PaaS — Node.js (generated; add your own Dockerfile to override)
# Node {{NODE}}: from the setting, .nvmrc, package.json engines.node or render.yaml (default: LTS)
FROM node:{{NODE}}-bookworm-slim
# glibc image (not alpine): prebuilt native modules (prisma, bcrypt, sharp …) just work
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV PORT=8000 NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
# the whole project first: postinstall steps (prisma generate …) need their files
COPY . .
{{BUILD_ARGS}}
RUN --mount=type=cache,target=/root/.npm --mount=type=cache,target=/root/.cache {{INSTALL}}
RUN export NODE_OPTIONS=--max-old-space-size=2048 && {{BUILD}} && {{PRUNE}} && chown -R node:node /app
ENV NODE_ENV=production
USER node
EXPOSE 8000
CMD ["npm", "start"]
