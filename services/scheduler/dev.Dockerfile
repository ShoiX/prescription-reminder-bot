FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/scheduler ./services/scheduler

RUN npm ci --workspace=@prescription-bot/scheduler --include-workspace-root

CMD ["npm", "run", "dev", "--workspace=@prescription-bot/scheduler"]
