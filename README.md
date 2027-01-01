# Stockroom Catalog and Orders

[![Stockroom release checks](https://github.com/Umairkhan603/stockroom-catalog-orders/actions/workflows/verify.yml/badge.svg)](https://github.com/Umairkhan603/stockroom-catalog-orders/actions/workflows/verify.yml)

A shopper submits an order, loses the response and taps the button again. By then another pod may be handling the retry. I built two small APIs to see what happens when a checkout request reaches several replicas at once, and whether checkout still works through a Catalog release.

In the [first verified run](https://github.com/Umairkhan603/stockroom-catalog-orders/actions/runs/53156022876), twelve concurrent requests with the same key created **one PostgreSQL row**. Eleven calls returned the original order. Changing the quantity with that key returned HTTP 409.

## Request path

```mermaid
flowchart LR
    U[Client] --> I[Ingress]
    I -->|/catalog| C[Catalog Service]
    I -->|/orders| O[Orders Service]
    O --> R[Orders pods]
    R -->|Price by SKU via DNS| C
    C --> P[Catalog pods]
    R -->|Unique request key| DB[(PostgreSQL)]
```

Catalog owns the product list and prices. Orders checks for a previous result before looking up a price. A unique database constraint handles the race between replicas. Once an order is stored, reading it or replaying the same request does not require Catalog.

The two services share a Helm chart but have independent releases, container images, service accounts and scaling policies. The third release owns the two Ingress routes. The local test uses Traefik and a disposable database. The optional EKS templates use an internal HTTPS ALB, digest-pinned ECR images and an external database with verified TLS.

## Reproduce it

Use Node.js 24 and npm for the seven API tests. They start real HTTP servers on loopback and substitute a memory store for PostgreSQL.

```bash
git clone https://github.com/Umairkhan603/stockroom-catalog-orders.git
cd stockroom-catalog-orders
npm ci --ignore-scripts
npm test
```

For the complete exercise use a disposable Linux machine with Docker Engine, Minikube, kubectl, Helm, Bash, Python 3, jq and OpenSSL. Reserve two CPUs and at least 3.6 GB of memory for the Minikube node. Internet access is needed for dependencies and images.

```bash
bash ci/render.sh
bash ci/cluster.sh
```

The [cluster script](ci/cluster.sh) builds two Catalog revisions and one Orders image, creates a unique profile and kubeconfig, generates temporary database passwords and tests through the actual Ingress controller. It removes the Ingress, releases, database and profile. The database is intentionally ephemeral. Never use real customer data here.

## What the cluster checks

| Scenario | Evidence from [run 53156022876](https://github.com/Umairkhan603/stockroom-catalog-orders/actions/runs/53156022876) |
| --- | --- |
| Scale checkout | Orders went from two ready endpoints to three while Catalog stayed at two. |
| Reject duplicate orders | One 201, eleven 200 responses with the same ID and a separate SQL count of one. |
| Fail readiness | One new Catalog pod returned 503 from `/ready`. Two ready endpoints remained and a new order succeeded. |
| Release and rollback | Catalog served v1, then v2, then v1 again. Orders stayed on v1. All 60 sampled Catalog requests returned 200 during the release drill. |

The release marker changes between the Catalog images. Pricing stays constant. The readiness fault is a separate experiment. The current suite also restarts Orders and takes Catalog offline to check replay, new-order rejection and recovery. See [recent checks](https://github.com/Umairkhan603/stockroom-catalog-orders/actions) for the result on each revision. Sampling does not establish an availability guarantee.

## Try a request

To run Catalog alone, use `npm run catalog` and open `http://localhost:8080/catalog`. For a complete checkout, the [integration client](ci/client.py) sends the following request through a loopback port-forward to Traefik. To try it manually, pause inside the cluster script after the first order and run this in the same shell with its assigned port.

```bash
curl -i "http://127.0.0.1:$FORWARD_PORT/orders" \
  -H 'Host: shop.local.test' -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: checkout-demo-001' \
  -d '{"sku":"USB-C-1M","quantity":2}'
```

Each cable costs PKR 650. The API returns `totalPaisa: 130000` for two. Repeat with the same key to retrieve the original order. Change the key for a new purchase. The Location header points to `GET /orders/{id}`.

| Endpoint | Contract |
| --- | --- |
| `GET /catalog`, `GET /catalog/{sku}` | List products or fetch one price. |
| `POST /orders` | Requires a key of 8–80 letters, digits, underscores or hyphens, a known SKU and a quantity of 1–20. |
| `GET /orders/{id}` | Return the stored order including its original price. |
| `GET /health`, `GET /ready` | Internal endpoints on each service for process health and readiness. |

## Operational boundaries

This lab has no public storefront, tenant authentication or payment processing. The database pod uses temporary storage. Production use would require tenant-scoped authorization, durable storage, a retention policy and platform controls. The [runbook](docs/operations.md) covers failure diagnosis, IAM roles, private database configuration, rollback and cleanup.

**AWS deployment is disabled.** CI renders the cloud configuration without credentials. The [release reference](deploy/eks/release.sh.example) exits before any AWS command. ECR publishing, ALB routing and live EKS behavior have not been tested.
