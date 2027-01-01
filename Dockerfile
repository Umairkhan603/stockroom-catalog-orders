FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
ENV NODE_ENV=production
WORKDIR /app
COPY src/http.mjs ./src/
EXPOSE 8080

FROM base AS catalog
COPY src/catalog.mjs ./src/
ARG RELEASE
ENV RELEASE=$RELEASE
USER 10001:10001
CMD ["node", "src/catalog.mjs"]

FROM base AS orders
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/orders.mjs src/postgres.mjs ./src/
ARG RELEASE
ENV RELEASE=$RELEASE
USER 10001:10001
CMD ["node", "src/orders.mjs"]
