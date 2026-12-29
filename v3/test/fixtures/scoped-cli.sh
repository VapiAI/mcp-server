#!/bin/sh
if [ -f "$0.url" ]; then
  export HOME="" XDG_CONFIG_HOME="" VAPI_PROFILE="" FERN_CLI_CREDENTIAL_STORE=file
  export VAPI_BASE_URL="$(cat "$0.url")" VAPI_TOKEN=fixture-only
  exec vapi "$@"
fi
case "$*" in
  --version) printf '%s\n' 'vapi 1.0.1'; exit ;;
  --schema|'--alpha --schema') cat "$0.schema"; exit ;;
  --spec|'--alpha --spec') cat "$0.spec"; exit ;;
esac
prefix=''
if [ "$1" = '--alpha' ]; then
  prefix='--alpha '
  shift
fi
printf '%s%s %s\n' "$prefix" "$1" "$2" >> "$0.log"
case "$1 $2" in
  'skills list') printf '%s\n' '[{"id":"fixture-skill"}]' ;;
  'widgets list') printf '%s\n' '[]' ;;
  'assistants get') printf '%s\n' '{"id":"fixture-assistant","orgId":"fixture-org","latestVersion":"v1"}' ;;
  'assistants get-version') printf '%s\n' '{"assistantId":"fixture-assistant","orgId":"fixture-org","version":"v1"}' ;;
  *) exit 2 ;;
esac
