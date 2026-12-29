#!/bin/sh

stable='{"operation":"assistants.list","httpMethod":"GET","path":"/assistant"}'
create='{"operation":"widgets.create","httpMethod":"POST","path":"/widgets"}'
list='{"operation":"widgets.list","httpMethod":"GET","path":"/widgets"}'
inspect='{"operation":"widgets.inspect","httpMethod":"GET","path":"/widgets/inspect"}'
stable_paths='"/assistant":{"get":{"summary":"List assistants","operationId":"listFixtureAssistants","x-fern-availability":"beta"}}'
alpha_list='{"operationId":"listFixtureWidgets","x-fern-availability":"alpha"}'
alpha_inspect='{"operationId":"inspectFixtureWidget","x-fern-availability":"alpha"}'
alpha_body='{"operationId":"createFixtureWidget","x-fern-availability":"alpha","requestBody":{"required":true,"content":{"application/json":{"schema":{"$ref":"#/components/schemas/FixtureWidget"}}}}}'
alpha_components='{"schemas":{"FixtureWidget":{"type":"object","properties":{"label":{"type":"string"}}}}}'

case "$*" in
  --version) printf '%s\n' 'vapi 0.0.0-fixture'; exit ;;
  --schema) printf '{"operations":[%s]}\n' "$stable"; exit ;;
  --spec) printf '{"paths":{%s}}\n' "$stable_paths"; exit ;;
  '--alpha --schema') printf '{"operations":[%s,%s,%s,%s]}\n' "$stable" "$create" "$list" "$inspect"; exit ;;
  '--alpha --spec')
    printf '{"paths":{%s,"/widgets":{"post":%s,"get":%s},"/widgets/inspect":{"get":%s}},"components":%s}\n' \
      "$stable_paths" "$alpha_body" "$alpha_list" "$alpha_inspect" "$alpha_components"
    exit ;;
esac

case "$1 $2 $3" in
  '--alpha assistants list') printf '%s\n' '[]' ;;
  '--alpha widgets create') /bin/cat >/dev/null; printf '%s\n' '{"id":"fixture-widget"}' ;;
  *) exit 2 ;;
esac
