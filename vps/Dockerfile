FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY api ./api
COPY lib ./lib
COPY data ./data
COPY assets ./assets
COPY *.html vercel.json ./
COPY vps ./vps
ARG UMZUG_COMMIT=""
ENV NODE_ENV=production UMZUG_COMMIT=${UMZUG_COMMIT} PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "--max-old-space-size=400", "vps/server.js"]
