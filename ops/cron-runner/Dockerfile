# Payana cron runner: a Railway cron service that calls the app's protected job endpoints.
FROM alpine:3.20
RUN apk add --no-cache curl
COPY run.sh /run.sh
RUN chmod +x /run.sh
CMD ["/run.sh"]
