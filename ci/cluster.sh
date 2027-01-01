#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
tmp=$(mktemp -d)
export KUBECONFIG="$tmp/cluster.kubeconfig"
profile="store10-$(date +%s)-$$"
test ! -e "$HOME/.minikube/profiles/$profile"
k() { kubectl --context "$profile" -n stockroom "$@"; }
db() { kubectl --context "$profile" -n lab-data "$@"; }
chart() { helm --kube-context "$profile" -n stockroom "$@"; }
cleanup() {
  local rc=$?
  if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; fi
  if ((rc)); then
    k get pods,svc,ingress,endpointslice || true
    db get pods || true
    k get events --field-selector type=Warning | tail -12 || true
  fi
  rm -f "$tmp/admin" "$tmp/writer" "$tmp/forward" "$KUBECONFIG"
  minikube delete -p "$profile"
  test ! -e "$HOME/.minikube/profiles/$profile"
  rmdir "$tmp"
  echo 'PASS disposable profile removed'
}
trap cleanup EXIT

for pair in catalog:v1 catalog:v2 orders:v1; do
  docker build --target "${pair%:*}" --build-arg "RELEASE=${pair#*:}" -t "stockroom-$pair" .
done
minikube start -p "$profile" --driver=docker --cpus=2 --memory=3600
for pair in catalog:v1 catalog:v2 orders:v1; do
  minikube -p "$profile" image load "stockroom-$pair"
done
kubectl --context "$profile" apply -f deploy/local/namespace.yaml
openssl rand -hex 24 | tr -d '\n' > "$tmp/admin"
openssl rand -hex 24 | tr -d '\n' > "$tmp/writer"
db create secret generic bootstrap --from-file=admin="$tmp/admin" --from-file=writer="$tmp/writer"
k create secret generic orders-db --from-file=password="$tmp/writer"
rm -f "$tmp/admin" "$tmp/writer"
db create configmap schema --from-file=01-role.sql=deploy/local/role.sql --from-file=02-schema.sql=deploy/schema.sql
db apply -f deploy/local/database.yaml
k apply -f deploy/local/traefik.yaml
db rollout status deployment/postgres --timeout=180s
k rollout status deployment/local-router --timeout=180s
chart install catalog deploy/api --set local=true,image=stockroom-catalog:v1
chart install orders deploy/api --set local=true,image=stockroom-orders:v1,databaseHost=postgres.lab-data
chart install edge deploy/edge --set mode=local,host=shop.local.test
roll() { k rollout status "deployment/$1" --timeout=160s; }
endpoints() {
  local count
  for _ in {1..30}; do
    count=$(k get endpointslice -l "kubernetes.io/service-name=$1" -o json |
      jq '[.items[].endpoints[] | select(.conditions.ready == true)] | length')
    if [[ $count == "$2" ]]; then echo "PASS ready endpoints $1=$2"; return; fi
    sleep 1
  done
  echo "Expected $2 ready endpoints for $1, got $count"; exit 1
}
roll catalog
roll orders
endpoints catalog 2
endpoints orders 2
k exec deploy/orders -- node -e '
  Promise.all(["catalog", "orders"].map(async service => {
    const res = await fetch("http://" + service + "/health")
    if (res.status !== 200 || (await res.json()).service !== service) process.exit(1)
    console.log("PASS internal DNS and health " + service)
  }))'
kubectl --context "$profile" -n stockroom port-forward --address 127.0.0.1 deploy/local-router :8080 >"$tmp/forward" 2>&1 &
pid=$!
for _ in {1..30}; do
  if grep -q 'Forwarding from 127.0.0.1:' "$tmp/forward"; then break; fi
  sleep 1
done
FORWARD_PORT=$(sed -nE 's/^Forwarding from 127.0.0.1:([0-9]+).*/\1/p' "$tmp/forward" | head -1)
test -n "$FORWARD_PORT"
export FORWARD_PORT
python3 ci/client.py v1 initial-10
k scale deployment/orders --replicas=3
roll orders
endpoints orders 3
endpoints catalog 2
python3 ci/client.py race
rows=$(db exec deployment/postgres -- psql -U postgres -d stockroom -Atc "SELECT count(*) FROM orders WHERE request_key = 'retry-key-10'")
test "$rows" = 1
echo 'PASS exactly one PostgreSQL row for retry key'

# Exercise the actual probe while the old replicas remain in service.
k set env deployment/catalog HOLD_READY=true
blocked=
for _ in {1..50}; do
  blocked=$(k get pods -l app=catalog -o json | jq -r '
    .items[] | select(.status.phase=="Running" and
    any(.spec.containers[0].env[]; .name=="HOLD_READY" and .value=="true") and
    .status.containerStatuses[0].ready==false) | .metadata.name' | head -1)
  if [[ -n $blocked ]]; then break; fi
  sleep 1
done
test -n "$blocked"
sleep 4
k exec "$blocked" -- node -e '
  fetch("http://127.0.0.1:8080/ready").then(r => {
    if(r.status !== 503) process.exit(1)
    console.log("PASS held pod returned readiness 503")
  })'
endpoints catalog 2
python3 ci/client.py v1 held-pod-10
k rollout undo deployment/catalog
roll catalog
python3 ci/client.py sample 60 &
sampler=$!
k set image deployment/catalog catalog=stockroom-catalog:v2
roll catalog
python3 ci/client.py v2 upgrade-10
wait "$sampler"
k rollout history deployment/catalog
k rollout undo deployment/catalog
roll catalog
endpoints catalog 2
endpoints orders 3
python3 ci/client.py v1 rollback-10
echo 'PASS catalog v1 -> v2 -> v1 with three orders replicas'
original=$(db exec deployment/postgres -- psql -U postgres -d stockroom -Atc "SELECT id FROM orders WHERE request_key = 'retry-key-10'")
test -n "$original"
k rollout restart deployment/orders
roll orders
endpoints orders 3
k scale deployment/catalog --replicas=0
k wait --for=delete pods -l app=catalog --timeout=90s
endpoints catalog 0
python3 ci/client.py outage "$original"
k scale deployment/catalog --replicas=2
roll catalog
endpoints catalog 2
python3 ci/client.py v1 recovered-10
echo 'PASS new writes recovered after Catalog returned'
kill "$pid"
wait "$pid" || true
unset pid
chart uninstall edge
chart uninstall orders
chart uninstall catalog
kubectl --context "$profile" delete namespace stockroom lab-data --wait --timeout=120s
echo 'PASS ingress, services and temporary database removed'
