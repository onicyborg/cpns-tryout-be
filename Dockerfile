FROM docker.io/library/node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm db:generate && pnpm build

# Alat Prisma hanya dibutuhkan saat migrasi, jadi tidak ikut ke image yang melayani pemakai.
FROM build AS migrate
CMD ["pnpm", "db:deploy"]

FROM build AS prod-deps
RUN pnpm prune --prod --ignore-scripts

FROM docker.io/library/node:24-slim AS app
ENV NODE_ENV=production IMAGE_DIR=/data/images BANK_DIR=/bank
WORKDIR /app
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY blueprints ./blueprints
RUN mkdir -p /data/images && chown -R node:node /data
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
