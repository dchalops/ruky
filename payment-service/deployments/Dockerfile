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

COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/prisma ./prisma

# Bank-transfer receipts (docker volume payment_uploads); owned by node so a
# fresh named volume inherits writable permissions.
RUN mkdir -p /app/uploads/transfer-receipts && chown -R node:node /app/uploads

USER node
EXPOSE 3009

ENTRYPOINT ["dumb-init", "--"]
CMD ["sh", "-c", "npx prisma migrate deploy || true && node dist/main"]
