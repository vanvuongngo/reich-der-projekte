# Baut die statische Seite und liefert sie mit nginx aus (ohne Root-Rechte, Port 8080).

# Debian statt Alpine: der Qwik-Optimizer bringt nur eine glibc-Binärdatei mit,
# unter musl fällt er auf WebAssembly zurück und der Build schlägt fehl.
FROM node:26-slim AS build
WORKDIR /app
# Node 25+ bringt corepack nicht mehr mit, daher pnpm direkt in der Version aus package.json.
RUN npm install -g pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM nginxinc/nginx-unprivileged:alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
