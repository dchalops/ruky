FROM node:20-alpine AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --legacy-peer-deps
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm install --save-dev @swc/core @swc/cli && npx nest build --builder swc
RUN npm prune --production

FROM node:20-alpine AS runner

RUN apk add --no-cache dumb-init
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/exports && chown -R node:node /app/exports

USER node
EXPOSE 3012

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main"]
