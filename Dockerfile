# NORTHAVE Commerce - production image
# Node 24 is required because the app uses the built-in node:sqlite module.
FROM node:24-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

# Install dependencies from the lockfile first for better layer caching.
COPY package.json package-lock.json ./
RUN npm ci

# Copy the application and build the storefront into client/dist.
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir -p /app/data /app/uploads && chown -R node:node /app

USER node

EXPOSE 4000
VOLUME ["/app/data", "/app/uploads"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1

CMD ["node", "server/index.js"]
