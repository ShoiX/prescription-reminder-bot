FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/scheduler ./services/scheduler

RUN npm ci --workspace=@prescription-bot/scheduler --include-workspace-root

CMD ["node", "services/scheduler/src/index.js"]
