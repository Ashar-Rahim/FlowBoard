# syntax=docker/dockerfile:1
# Build the SPA, then serve it with Nginx, which also proxies /api, /ws and /admin to Daphne.
# Build context: the repository root (see docker-compose.prod.yml).

FROM node:20-alpine AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY frontend/ ./
# Same origin as the API (Nginx proxies it), so the defaults (/api/v1, same-host ws) are right.
ARG VITE_API_URL=/api/v1
ARG VITE_WS_URL=
ENV VITE_API_URL=$VITE_API_URL VITE_WS_URL=$VITE_WS_URL VITE_ENABLE_MOCKS=false
RUN npx vite build

FROM nginx:1.27-alpine
COPY deploy/nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend /src/dist /usr/share/nginx/html
EXPOSE 80
