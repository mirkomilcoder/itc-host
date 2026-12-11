# ITC-HOST PaaS — frontend (Vite, React, Vue, Angular …) built into a static site (generated; add your own Dockerfile to override)
FROM node:{{NODE}}-bookworm-slim AS build
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
# dependencies first: an unchanged lock file → node_modules comes from the build cache (fast redeploys)
{{DEPS_COPY}}
RUN --mount=type=cache,target=/root/.npm --mount=type=cache,target=/root/.cache {{INSTALL}}
COPY . .
# VITE_*, NEXT_PUBLIC_*, REACT_APP_* … from the service's variables: baked in at build time
{{BUILD_ARGS}}
RUN export NODE_OPTIONS=--max-old-space-size=2048 && {{BUILD}} \
 && for d in dist build out public/build $(ls -d dist/*/browser dist/* 2>/dev/null); do \
      if [ -f "$d/index.html" ]; then echo ">>> sayt papkasi: $d"; cp -a "$d" /site; exit 0; fi; done; \
    echo "!!! build tugadi, lekin index.html topilmadi (dist/, build/ yoki out/ kutilgan)"; exit 1

FROM caddy:2.10.2-alpine
COPY --from=build /site /srv
# single-page app: unknown paths get index.html (client-side routing); hashed assets are cached long
RUN printf '{\n\tadmin off\n\tpersist_config off\n}\n:8000 {\n\troot * /srv\n\tencode zstd gzip\n\t@assets path /assets/* /static/*\n\theader @assets Cache-Control "public, max-age=31536000, immutable"\n\ttry_files {path} {path}/ /index.html\n\tfile_server\n}\n' > /etc/caddy/Caddyfile
USER 10001
EXPOSE 8000
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
