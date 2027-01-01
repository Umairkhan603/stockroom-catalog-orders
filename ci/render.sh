undefined
test "$(jq -f ci/ready.jq <<< '{"items":[{"endpoints":null}]}')" = 0
test "$(jq -f ci/ready.jq <<< '{"items":[{"endpoints":null},{"endpoints":[{"conditions":{"ready":true}},{"conditions":{"ready":false}}]}]}')" = 1
echo 'PASS empty and mixed EndpointSlices'
