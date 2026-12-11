FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=4174 \
    REPO_DEPOT_HOST=0.0.0.0

WORKDIR /app

COPY package.json ./
COPY server.mjs github.mjs ./
COPY src ./src
COPY public ./public

RUN printf 'docker\n' > VERSION && chown -R node:node /app

USER node

EXPOSE 4174

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4174) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
