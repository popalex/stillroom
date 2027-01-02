FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Node 26 no longer ships corepack, so install the pnpm that packageManager names.
RUN npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
RUN pnpm install --frozen-lockfile \
    && node --input-type=module -e 'import Database from "better-sqlite3"; const db = new Database(":memory:"); db.exec("SELECT 1"); db.close();'
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/dist-server ./dist-server
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV NODE_ENV=production HOST=127.0.0.1 PORT=3000 DATA_DIR=/app/data
CMD ["node", "dist-server/server/index.js"]
