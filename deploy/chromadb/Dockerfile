FROM caddy:2 AS caddy_bin

FROM chromadb/chroma:latest

USER root

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=caddy_bin /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
COPY start.sh /start.sh

RUN chmod +x /start.sh && mkdir -p /data

ENV IS_PERSISTENT=TRUE \
    PERSIST_DIRECTORY=/data \
    ANONYMIZED_TELEMETRY=FALSE \
    PORT=8000

EXPOSE 8000

ENTRYPOINT ["/bin/sh", "/start.sh"]
