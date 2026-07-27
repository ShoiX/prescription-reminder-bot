FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/parser-worker ./services/parser-worker

RUN npm ci --workspace=@prescription-bot/parser-worker --include-workspace-root

CMD ["npm", "run", "dev", "--workspace=@prescription-bot/parser-worker"]
