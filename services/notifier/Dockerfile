FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/notifier ./services/notifier

RUN npm ci --workspace=@prescription-bot/notifier --include-workspace-root

CMD ["node", "services/notifier/src/index.js"]
