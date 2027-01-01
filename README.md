# Stockroom Catalog and Orders

A checkout request times out. The client retries it, and a different Orders pod gets the second request. This project tests whether both requests end up on the same PostgreSQL row while the Catalog service rolls out independently.

Catalog supplies prices in integer paisa. Orders uses Kubernetes service discovery to fetch a price, stores the result and returns the original order on a retry. The two services have separate container images, Helm releases, service accounts, probes and replica counts.

## Run the tests

Use Node.js 24, Git, Linux, Bash, Docker, Minikube, Helm, kubectl, Python 3, jq and OpenSSL. Use a disposable machine with enough memory for a 3.6 GB Minikube node.

```bash
npm ci --ignore-scripts
npm test
bash ci/render.sh
bash ci/cluster.sh
```

The cluster test creates its own kubeconfig, Minikube profile, local-only Ingress and temporary PostgreSQL database. It removes them at the end. The database uses emptyDir and contains disposable test data.

AWS deployment is disabled. The EKS templates are rendered offline. No ECR images are pushed and no ALB or EKS cluster is created.
