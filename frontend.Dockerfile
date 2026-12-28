# Phase 4 - frontend Dockerfile: build React terminal, serve via Nginx.
FROM node:20-alpine AS builder
WORKDIR /build
COPY package.json package-lock.json ./
COPY openalgo-charts ./openalgo-charts
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=builder /build/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
ENTRYPOINT ["nginx", "-g", "daemon off;"]
