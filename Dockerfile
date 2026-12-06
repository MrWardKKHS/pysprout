FROM node:22-bookworm-slim AS build

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && ln -s /usr/bin/python3 /usr/bin/python \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY .openai ./.openai
COPY app ./app
COPY components ./components
COPY hooks ./hooks
COPY lib ./lib
COPY public ./public
COPY question-bank ./question-bank
COPY scripts ./scripts
COPY judge ./judge
COPY components.json next.config.ts tsconfig.json vite.config.ts ./
RUN npm run deploy:check

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && ln -s /usr/bin/python3 /usr/bin/python \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/scripts/serve.mjs ./scripts/serve.mjs
COPY --from=build --chown=node:node /app/judge ./judge
COPY --from=build --chown=node:node /app/question-bank/questions.json ./question-bank/questions.json
COPY --from=build --chown=node:node /app/question-bank/private.json ./question-bank/private.json
USER node
EXPOSE 3000
CMD ["npm", "start"]
