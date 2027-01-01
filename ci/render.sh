#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
digest=$(printf '%064d' 0)
for name in catalog orders; do
  image="000000000000.dkr.ecr.us-east-1.amazonaws.com/$name@sha256:$digest"
  helm template "$name" deploy/api --set "image=$image,databaseHost=private.example.invalid" > /dev/null
  if helm template "$name" deploy/api --set image=mutable:latest,databaseHost=unused >/dev/null 2>&1; then
    echo 'mutable cloud image accepted'; exit 1
  fi
done
test -z "$(helm template edge deploy/edge)"
alb=$(helm template edge deploy/edge --set mode=alb,host=orders.example.invalid,certificateArn=example)
for line in 'ingressClassName: alb' 'scheme: internal' 'target-type: ip' 'healthcheck-path: /ready' 'path: /catalog' 'path: /orders'; do
  grep -Fq "$line" <<<"$alb"
done
echo 'PASS two ECR renders, mutable images rejected, ALB opt-in and both paths'
test "$(jq -f ci/ready.jq <<< '{"items":[{"endpoints":null}]}')" = 0
test "$(jq -f ci/ready.jq <<< '{"items":[{"endpoints":null},{"endpoints":[{"conditions":{"ready":true}},{"conditions":{"ready":false}}]}]}')" = 1
echo 'PASS empty and mixed EndpointSlices'
