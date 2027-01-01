"""Exercise both Ingress paths through the actual local controller."""
import concurrent.futures
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:" + os.environ["FORWARD_PORT"]


def request(path, quantity=None, key="retry-key-10"):
    headers = {"Host": "shop.local.test", "Connection": "close"}
    data = None
    if quantity is not None:
        headers.update({"Idempotency-Key": key, "Content-Type": "application/json"})
        data = json.dumps({"sku": "USB-C-1M", "quantity": quantity}).encode()
    req = urllib.request.Request(BASE + path, data, headers)
    try:
        result = urllib.request.urlopen(req, timeout=8)
    except urllib.error.HTTPError as error:
        result = error
    with result:
        payload = result.read()
        return result.status, result.headers.get("X-Release"), json.loads(payload)


def version(expected):
    for _ in range(30):
        try:
            code, release, body = request("/catalog")
            if code == 200 and release == expected and body["items"][0]["unitPaisa"] == 65000:
                return
        except (OSError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError("ingress did not return " + expected)


def race():
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(lambda _: request("/orders", 2), range(12)))
    codes = [r[0] for r in results]
    assert sorted(codes) == [200] * 11 + [201], codes
    original = results[0][2]
    assert all(r[1] == "v1" and r[2] == original for r in results)
    assert original["totalPaisa"] == 130000
    assert request("/orders/" + original["id"]) == (200, "v1", original)
    assert request("/orders", 3)[0] == 409
    print("PASS 12 concurrent requests, 1 create, 11 replays, same ID, conflict 409")


def sample(count):
    for _ in range(count):
        code, release, _ = request("/catalog")
        assert code == 200 and release in ("v1", "v2")
        time.sleep(0.25)
    print(f"PASS {count} catalog samples returned HTTP 200")


if __name__ == "__main__":
    if sys.argv[1] == "race":
        race()
    elif sys.argv[1] == "outage":
        recorded = sys.argv[2]
        status, release, row = request("/orders", 2)
        assert status == 200 and release == "v1" and row["id"] == recorded
        assert request("/orders/" + recorded) == (200, "v1", row)
        assert request("/orders", 2, "new-in-outage")[0] == 503
        print("PASS after restart with Catalog down, replay 200, read 200, new order 503")
    elif sys.argv[1] == "sample":
        sample(int(sys.argv[2]))
    else:
        version(sys.argv[1])
        status, release, row = request("/orders", 2, sys.argv[2])
        assert status == 201 and row["totalPaisa"] == 130000 and release == "v1"
        print(f"PASS ingress catalog={sys.argv[1]} orders=v1 new order total=130000 paisa")
