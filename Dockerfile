FROM node:20-alpine
RUN apk add --no-cache openssl chromium nss freetype harfbuzz ca-certificates ttf-freefont

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production
# puppeteer-core does not download its own Chromium; point it at the apk-installed binary.
ENV CHROME_EXECUTABLE_PATH=/usr/bin/chromium

COPY package.json package-lock.json* ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

RUN npm run build && chown -R node:node /app

USER node

CMD ["npm", "run", "docker-start"]
