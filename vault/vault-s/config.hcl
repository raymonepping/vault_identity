# vault-s: the Transit auto-unseal provider. Shamir seal (1-of-1): the one node
# `make unseal` unseals after every cold start. Vault Enterprise (the lab runs
# Enterprise everywhere); it holds only the Transit key `autounseal`.
ui            = false
disable_mlock = true

api_addr     = "https://vault-s:8200"
cluster_addr = "https://vault-s:8201"

default_lease_ttl = "1h"
max_lease_ttl     = "2160h"

listener "tcp" {
  address         = "0.0.0.0:8200"
  tls_cert_file   = "/vault/config/tls/vault.crt"
  tls_key_file    = "/vault/config/tls/vault.key"
  tls_min_version = "tls13"

  # The console's Stats page reads /v1/sys/metrics without a token (prompt
  # 11): operational numbers, no secret; a lab choice, docs/security-model.md.
  telemetry {
    unauthenticated_metrics_access = true
  }
}

# Vault's in-memory metrics (JSON on /v1/sys/metrics, 10 s intervals), and the
# usage gauges (tokens, entities, leases) every minute instead of ten.
telemetry {
  disable_hostname   = true
  usage_gauge_period = "1m"
}

storage "raft" {
  path    = "/vault/file"
  node_id = "vault-s"
}

log_level = "warn"
