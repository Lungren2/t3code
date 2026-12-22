FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY packages/contracts/src/cove.ts packages/contracts/src/
COPY apps/cove-remote/cli.ts apps/cove-remote/http.ts apps/cove-remote/service.ts apps/cove-remote/package.json apps/cove-remote/
ENV COVE_DB=/data/cove.sqlite COVE_HOST=0.0.0.0
USER node
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "apps/cove-remote/cli.ts", "serve"]
