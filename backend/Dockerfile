# Étape 1 : Build TypeScript
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json tsconfig.json ./
RUN npm ci

COPY src ./src
RUN npm run build

# Étape 2 : Image runtime minimale et sécurisée
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5000

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Création du dossier de travail pour les portails captifs
RUN mkdir -p /app/storage/captive-portals && chown -R node:node /app

USER node

EXPOSE 5000

CMD ["node", "dist/server.js"]

