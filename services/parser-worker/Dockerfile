FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/parser-worker ./services/parser-worker

RUN npm ci --workspace=@prescription-bot/parser-worker --include-workspace-root

CMD ["node", "services/parser-worker/src/index.js"]
