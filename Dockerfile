FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/app.db TRUST_PROXY=1 NODE_OPTIONS=--no-warnings
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "server.js"]
