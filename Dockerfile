# Multi-stage build: builds Strada static frontend and runs the Node.js 32-player WS server
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0
ENV STATIC_DIR=dist
ENV MP_MAX_PLAYERS=32
ENV MP_SNAPSHOT_HZ=15

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY mp-server ./mp-server
COPY tools/mp-keys.mjs ./tools/mp-keys.mjs

EXPOSE 8080
USER node
CMD ["node", "mp-server/index.js"]
