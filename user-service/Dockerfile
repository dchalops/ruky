### Stage 1: Build ###
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json nest-cli.json ./
COPY src ./src

RUN npm install --no-save @swc/core @swc/cli && npx nest build --builder swc

# Remove devDependencies (the prisma CLI is a runtime dependency: migrate deploy on start)
RUN npm prune --omit=dev

### Stage 2: Production ###
FROM node:20-alpine AS runner

RUN apk add --no-cache dumb-init openssl

ENV NODE_ENV=production \
    UPLOAD_DIR=/app/uploads
WORKDIR /app

# Non-root user
RUN addgroup -g 1001 appgroup && adduser -u 1001 -G appgroup -s /bin/sh -D appuser

COPY --from=builder --chown=appuser:appgroup /app/dist ./dist
COPY --from=builder --chown=appuser:appgroup /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:appgroup /app/prisma ./prisma
COPY --from=builder --chown=appuser:appgroup /app/package.json ./

# Writable upload directory (mount a volume here to persist avatars / documents)
RUN mkdir -p /app/uploads/avatars /app/uploads/documents && chown -R appuser:appgroup /app/uploads
VOLUME ["/app/uploads"]

USER appuser

EXPOSE 3002

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3002/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["sh", "-c", "npx prisma migrate deploy || echo 'WARN: prisma migrate deploy failed'; exec node dist/main.js"]
