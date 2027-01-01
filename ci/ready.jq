# A zero-replica Service can have a slice with "endpoints": null.
[.items[] | (.endpoints // [])[] | select(.conditions.ready == true)] | length
