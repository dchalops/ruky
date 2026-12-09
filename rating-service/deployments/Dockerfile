FROM node:20-alpine AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --legacy-peer-deps
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm install --save-dev @swc/core @swc/cli && npx nest build --builder swc
RUN npm prune --production

FROM node:20-alpine AS runner

RUN apk add --no-cache dumb-init openssl
WORKDIR /app

# Owned by the runtime user: `prisma migrate deploy` (CMD) downloads its engine
# into node_modules/@prisma/engines. Root-owned files made it fail silently
# (|| true) and rating_db stayed empty in production (2026-11-27).
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/prisma ./prisma

USER node
EXPOSE 3010

ENTRYPOINT ["dumb-init", "--"]
CMD ["sh", "-c", "npx prisma migrate deploy || true && node dist/main"]
