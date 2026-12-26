# Imagen mínima: la aplicación no tiene dependencias de ejecución.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

WORKDIR /app

# Sólo lo necesario para ejecutar.
COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# poppler-utils aporta pdftotext para estados de cuenta en PDF.
RUN apk add --no-cache poppler-utils tzdata \
 && mkdir -p /data \
 && addgroup -S app && adduser -S app -G app \
 && chown -R app:app /data /app

USER app

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
