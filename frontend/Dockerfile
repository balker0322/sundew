FROM node:20-alpine AS dependencies
WORKDIR /app
COPY package.json ./
# Self-hosted runners can hit transient registry connection resets; retry
# downloads with exponential backoff instead of failing the whole deployment.
RUN npm config set fund false \
  && npm config set audit false \
  && npm config set fetch-retries 5 \
  && npm config set fetch-retry-mintimeout 20000 \
  && npm config set fetch-retry-maxtimeout 120000 \
  && npm install --no-audit --no-fund \
  && npm cache clean --force

FROM node:20-alpine AS builder
ARG NEXT_PUBLIC_BASE_PATH=/sundew
ARG NEXT_PUBLIC_API_URL=
ENV NEXT_PUBLIC_BASE_PATH=$NEXT_PUBLIC_BASE_PATH
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_TELEMETRY_DISABLED=1
# Keep the production build within the self-hosted VM's memory budget.
ENV NODE_OPTIONS=--max-old-space-size=1536
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
