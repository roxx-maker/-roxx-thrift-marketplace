FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV PORT=3000

COPY package.json server.js seed.js ./
COPY public ./public

RUN mkdir -p /data/uploads && chown -R node:node /app /data
USER node

EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server.js"]
