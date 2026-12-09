#!/usr/bin/env bash
# scripts/vault-upgrade.sh <X.Y.Z-ent> (make upgrade VERSION=): rolling
# upgrade of every Vault node to a newer Vault Enterprise image (from
# vault_dance, without its ceremony, plugin and HSM steps).
#
#   1. Refuse a downgrade (Raft data is not downgrade-safe); a minor or
#      major jump needs CONFIRM=yes.
#   2. Pull the arm64 image and check its architecture.
#   3. Gate: a throwaway dev-mode container (vid-upgrade_gate, no network,
#      in memory) on the candidate must report the version and a licence
#      that still lists Namespaces and Agentic IAM. GATE_ONLY=1 stops here,
#      so the gate can be proven without touching the lab.
#   4. make backup.
#   5. vault-1..3 one at a time: followers first, each must come back
#      unsealed on the new version with three voters; then the leader steps
#      down and is upgraded last.
#   6. vault-s last: its restart seals it, and scripts/vault-unseal.sh opens
#      it with the saved key. The cluster keeps serving meanwhile; it needs
#      vault-s again when a node starts or seals a value.
#   7. Re-pin VAULT_ENT_IMAGE in config/defaults.conf.
set -euo pipefail
umask 077
# shellcheck source=scripts/common.sh
source "$(dirname -- "$0")/common.sh"
cd "$VID_ROOT"
S="$VID_ROOT/scripts"

version=${1:-}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-ent$ ]] || {
  echo "Usage: make upgrade VERSION=X.Y.Z-ent (make update shows the newest)" >&2
  exit 64
}
pinned=$(vid_conf VAULT_ENT_IMAGE)
cur=${pinned##*:}
new="${pinned%:*}:$version"
want="${version%-ent}+ent"
if [ "$(printf '%s\n%s\n' "$cur" "$version" | sort -V | tail -1)" != "$version" ]; then
  echo "upgrade: $version is older than the pinned $cur. Raft data is not downgrade-safe; restore a backup instead." >&2
  exit 1
fi
IFS=. read -r a1 b1 _ <<<"${cur%-ent}"
IFS=. read -r a2 b2 _ <<<"${version%-ent}"
if { [ "$a1" != "$a2" ] || [ "$b1" != "$b2" ]; } && [ "${CONFIRM:-}" != yes ]; then
  echo "upgrade: $cur to $version is a minor or major jump. Read the upgrade notes, then CONFIRM=yes." >&2
  exit 1
fi
if grep -qE '^VAULT_ENT_IMAGE=' .env 2>/dev/null; then
  echo "upgrade: .env overrides VAULT_ENT_IMAGE; remove that line first so the pin in config/defaults.conf rules." >&2
  exit 1
fi
[ -s "$VID_STATE/vault.hclic" ] || {
  echo "upgrade: no licence installed (make license)" >&2
  exit 1
}

echo "== pull $new (arm64)"
podman pull -q --platform linux/arm64 "$new" >/dev/null
[ "$(podman image inspect "$new" --format '{{.Architecture}}')" = arm64 ] || {
  echo "upgrade: $new is not arm64 here; it would run emulated" >&2
  exit 1
}

echo "== gate: $version starts and the licence still covers this lab"
GATE=vid-upgrade_gate
gate() {
  local tok info _
  tok=$(openssl rand -hex 16) # the throwaway dev server's root token, never printed
  podman rm -f "$GATE" >/dev/null 2>&1 || true
  podman run -d --name "$GATE" --network none --platform linux/arm64 \
    -e VAULT_LICENSE_PATH=/vault/config/vault.hclic -e VAULT_DEV_ROOT_TOKEN_ID="$tok" \
    -v "$VID_STATE/vault.hclic:/vault/config/vault.hclic:ro" \
    "$new" server -dev -dev-listen-address=127.0.0.1:8200 >/dev/null
  for _ in $(seq 1 30); do
    # The token arrives on stdin, never in an argument.
    info=$(printf '%s\n' "$tok" | podman exec -i -e VAULT_ADDR=http://127.0.0.1:8200 "$GATE" \
      sh -c 'read -r VAULT_TOKEN; export VAULT_TOKEN; vault status -format=json; vault read -format=json sys/license/status' 2>/dev/null | jq -s . 2>/dev/null) && break
    info=""
    sleep 1
  done
  unset tok
  [ -n "$info" ] || {
    echo "upgrade: $version did not start with this licence:" >&2
    podman logs --tail 15 "$GATE" >&2 || true
    return 1
  }
  jq -e --arg v "$want" '.[0].version == $v' <<<"$info" >/dev/null || {
    echo "upgrade: the candidate reports $(jq -r '.[0].version' <<<"$info"), not $want" >&2
    return 1
  }
  for f in Namespaces "Agentic IAM"; do
    jq -e --arg f "$f" '.[1].data | (.autoloaded.features // .features // []) | index($f)' <<<"$info" >/dev/null || {
      echo "upgrade: the licence on $version does not list $f; this lab needs it" >&2
      return 1
    }
  done
  echo "upgrade: gate passed: $want starts, the licence lists Namespaces and Agentic IAM"
}
rc=0
gate || rc=$?
podman rm -f "$GATE" >/dev/null 2>&1 || true
[ "$rc" = 0 ] || {
  echo "upgrade: the gate failed on $version; nothing in the lab was changed" >&2
  exit 1
}
if [ "${GATE_ONLY:-}" = 1 ]; then
  echo "upgrade: GATE_ONLY=1, stopping before the lab"
  exit 0
fi

echo "== backup"
"$S/backup.sh"

# Same tag, rebuilt image (make update says so): recreate every node anyway.
same=false
[ "$version" = "$cur" ] && same=true
node_on() { # <node>: unsealed on the new version
  vault_node "$1"
  vault_json 2>/dev/null | jq -e --arg v "$want" '.sealed == false and .version == $v' >/dev/null
}
done_already() { [ "$same" = false ] && node_on "$1"; }
three_voters() {
  local rc=0
  vault_cluster
  vault_token ansible-platform
  vault operator raft list-peers -format=json 2>/dev/null | jq -e '[.data.config.servers[] | select(.voter)] | length == 3' >/dev/null || rc=$?
  unset VAULT_TOKEN
  return "$rc"
}
upgrade_node() { # <node>
  local _
  echo "== $1"
  VAULT_ENT_IMAGE="$new" "$S/compose.sh" vault up -d --no-deps --force-recreate "$1" >/dev/null
  for _ in $(seq 1 60); do
    node_on "$1" && three_voters && {
      echo "upgrade: $1 on $want, three voters"
      return 0
    }
    sleep 3
  done
  echo "upgrade: $1 did not come back on $want with three voters. Stop here: make vault-status." >&2
  echo "         Roll this node back: ./scripts/compose.sh vault up -d --no-deps --force-recreate $1 (pinned image)" >&2
  return 1
}
leader() {
  local n
  for n in $VID_CLUSTER_NODES; do
    vault_node "$n"
    curl -sf --cacert "$VAULT_CACERT" "$VAULT_ADDR/v1/sys/leader" | jq -e '.is_self' >/dev/null 2>&1 && {
      echo "$n"
      return 0
    }
  done
  return 1
}

first=$(leader) || {
  echo "upgrade: no active node; make up first" >&2
  exit 1
}
for n in $VID_CLUSTER_NODES; do
  [ "$n" = "$first" ] || done_already "$n" || upgrade_node "$n"
done
if ! done_already "$first"; then
  "$S/vault-stepdown.sh"
  upgrade_node "$first"
fi

echo "== vault-s"
VAULT_ENT_IMAGE="$new" "$S/compose.sh" seal up -d --no-deps --force-recreate vault-s >/dev/null
"$S/vault-unseal.sh"
node_on vault-s || {
  echo "upgrade: vault-s is not unsealed on $want" >&2
  exit 1
}

sed -i '' "s|^VAULT_ENT_IMAGE=.*|VAULT_ENT_IMAGE=$new|" config/defaults.conf
echo "upgrade: every node on $want; config/defaults.conf now pins $version"
echo "next: make clock-sync && make verify && make probe && make test-ui"
