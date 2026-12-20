# syntax=docker/dockerfile:1
#
# CentralTI — imagem de DEMONSTRAÇÃO (dados fictícios, sem Electron).
# O app de verdade é o instalador Windows; isto só sobe o servidor web headless
# (docker/server.js). Veja docker/README.md.

# ---- etapa 1: dependências de produção ---------------------------------------
FROM node:20-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --omit=dev: sem electron/electron-builder (são devDependencies).
# --ignore-scripts: nada de script de instalação rodando no build.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- etapa 2: imagem final ----------------------------------------------------
FROM node:20-slim
ENV NODE_ENV=production \
    CENTRALTI_DATA=/data \
    CENTRALTI_PORT=8080
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY docker ./docker

# /data pertence ao usuário "node": o volume nomeado herda esse dono na 1ª montagem.
RUN mkdir /data && chown node:node /data
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/',{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"

CMD ["node", "docker/server.js"]
