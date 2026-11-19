FROM caddy:2 AS caddy_bin

FROM chromadb/chroma:latest

COPY --from=caddy_bin /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
COPY start.sh /start.sh

RUN chmod +x /start.sh && mkdir -p /data

ENV IS_PERSISTENT=TRUE \
    PERSIST_DIRECTORY=/data \
    ANONYMIZED_TELEMETRY=FALSE \
    PORT=8000

VOLUME ["/data"]
EXPOSE 8000

ENTRYPOINT ["/bin/sh", "/start.sh"]
