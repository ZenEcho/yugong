FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS backend
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3789 DATA_DIR=/app/data
RUN mkdir -p /app/data && chown node:node /app/data
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY shared ./shared
USER node
VOLUME ["/app/data"]
EXPOSE 3789
CMD ["node", "--experimental-strip-types", "server/backend.ts"]

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server
ARG YUGONG_SOURCE_URL
RUN npm run build

FROM backend AS game
COPY --from=build /app/dist ./dist
CMD ["node", "--experimental-strip-types", "server/index.ts"]
