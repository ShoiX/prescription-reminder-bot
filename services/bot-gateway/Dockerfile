FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/bot-gateway ./services/bot-gateway

RUN npm ci --workspace=@prescription-bot/bot-gateway --include-workspace-root

CMD ["node", "services/bot-gateway/src/index.js"]
