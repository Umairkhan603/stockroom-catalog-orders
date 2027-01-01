# Operating the two services

## Where the order lives

Catalog is a read-only price list. Prices are integer paisa, one hundredth of a Pakistani rupee. Orders accepts only the SKU and quantity, so a caller cannot choose a price. The order writer can select and insert rows in one table. It does not own the schema.

A request key belongs to one logical attempt. The writer checks for an existing result before asking Catalog for a price. With simultaneous calls that first lookup can miss on more than one replica. The unique constraint on `request_key` arbitrates the inserts. The losing request reads the winning row in a separate statement after the insert completes. A reused key with different inputs returns 409. Retrying a committed request also works through a Catalog outage.

This is a single-tenant exercise. It has no authentication, payments, inventory reservation, refund handling or key-expiration policy. Before exposing it, authenticate callers, scope both the unique key and read queries by tenant, authorize every order read, and agree a retry retention window with clients. If payment or messaging is added, a unique row alone cannot guarantee once-only effects outside this database.

## Trace the first failing hop

Run these examples **only inside the disposable test**, before the final uninstall. In `ci/cluster.sh`, `k` fixes both the namespace and context. Pause inside the script on a local machine if you want an interactive session. Never print the Secret or the environment.

```bash
k get deploy,pods,svc,ingress
k get endpointslice -l kubernetes.io/service-name=catalog -o wide
k describe ingress stockroom
k rollout history deployment/catalog
k logs deployment/orders --tail=20
k get events --field-selector type=Warning
```

| Symptom | Where to look | What to do |
| --- | --- | --- |
| Ingress 404 | Host, path and controller | Send `Host: shop.local.test` through the local router. Check both prefix paths. The only local controller watches classless routes in stockroom. The cloud template selects the alb class. |
| 502 or no targets | Service selector, named container port and EndpointSlices | Compare `app` labels. Service port 80 targets named port `http` on 8080. Inspect the probe before changing traffic. |
| New orders return 503 | Orders logs, Catalog DNS, price response and DB | Check the order key first. Retry with the same key after recovery. Never trust a client-supplied price. |
| Orders never becomes Ready | Database host, mounted files, schema and login grants | Test the private route and verify the migration completed. Do not grant admin access to fix a read failure. |
| CrashLoopBackOff | `k logs POD --previous`, ConfigMap and events | Correct missing config or wrong versions. Do not expose secret values in logs. |
| Stalled update | New pod readiness, resource quota and image | Verify the old endpoints, then restore the last known good revision. Ensure one spare pod can be scheduled. |

Liveness checks only the process. Readiness checks the orders table but deliberately excludes Catalog. A customer can still fetch existing orders when new pricing is unavailable. Requests use a bounded Catalog timeout. Logs contain a request ID, status and timing without request bodies or idempotency keys.

## Rolling back

The test uses `kubectl set image` and `kubectl rollout undo` to demonstrate Kubernetes revision history. The two Catalog tags expose different release markers while preserving pricing. A separate readiness fault exercises failure handling. Those drills are outside Helm's release history. For normal releases, manage changes through the same delivery system that owns the deployment, reconcile replica settings, and roll back the correct release. A pod rollback does not undo database changes. Use backwards-compatible migrations and verify the stored data independently.

## EKS deployment review

The cloud template is intentionally disconnected from CI. The reference file [release.sh.example](../deploy/eks/release.sh.example) exits before any cloud command. Do not run the commands below that guard in this exercise.

1. **Identity.** Approve the target account, region and cluster independently. Use short-lived CI identity with push rights limited to the selected ECR repository and namespace-scoped release permissions. Verify that the kubeconfig context resolves to the approved endpoint. Node image-pull rights, the load balancer controller's IAM role and application identities are separate concerns.
2. **Images.** Build one target per change and use the Git SHA for the ECR tag. Require immutable tags, vulnerability review and digest verification. The chart rejects a cloud image lacking an ECR digest. Application service accounts do not mount Kubernetes tokens and need no AWS API permissions. If a future service needs AWS, bind a separate least-privileged role to its own service account using a reviewed workload identity association.
3. **Storage.** Use a private PostgreSQL endpoint and a protected migration job. Provision the `stockroom` database and `order_writer` login before applying [schema.sql](../deploy/schema.sql). In namespace `stockroom`, provision Secret `orders-db` containing `password` and `ca.crt` via an approved secret manager. Verify TLS hostname and CA, private routing, access restrictions, backup and restore. Restart workers after credential rotation. The pool caps each pod at five connections. Allow headroom for surge replicas.
4. **Routing.** Review private subnets, controller identity and an internal certificate with the platform team. The optional ALB uses IP targets, HTTPS and `/ready`. Verify both target groups, DNS, ingress restrictions and end-user authentication. A ClusterIP alone does not limit every in-cluster caller. Enforce traffic policy in a supported network layer.
5. **Teardown.** In a separately funded environment, remove the shared Ingress while the controller is still running. Confirm that the ALB, target groups and controller-created security groups actually disappear. Retire application releases after draining traffic. Retain or dispose of the database according to an approved retention decision. Never delete shared infrastructure as part of this lab.

## Local teardown

The disposable test creates random credentials, uses a private temporary kubeconfig, and deletes the local Ingress before its services and database. PostgreSQL uses `emptyDir`. Deleting its pod destroys all its rows. The local router can read Secrets in the disposable application namespace and should not be installed in a shared cluster.

An exit trap removes the profile even after a failed check. If the machine shuts down abruptly, use `minikube profile list` to identify the exact `store10-...` test profile. Delete only that profile with `minikube delete -p PROFILE`. Docker may retain the three test image tags and cached layers. Remove only lab images no longer in use. No cloud cleanup is needed for the tested workflow.

## References

- [Kubernetes Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)
- [Kubernetes probes](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/)
- [Traefik Kubernetes Ingress provider](https://doc.traefik.io/traefik/v3.6/reference/install-configuration/providers/kubernetes/kubernetes-ingress/)
- [AWS Load Balancer Controller annotations](https://kubernetes-sigs.github.io/aws-load-balancer-controller/latest/guide/ingress/annotations/)
- [PostgreSQL INSERT and ON CONFLICT](https://www.postgresql.org/docs/17/sql-insert.html)
