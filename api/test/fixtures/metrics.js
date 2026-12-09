// Shaped like GET /v1/sys/metrics (JSON, in-memory sink) on Vault 2.2.2,
// measured 2026-12-09; values synthetic.
const C = { cluster: 'vault-cluster-synthetic' };
export const metrics = (ts = '2026-12-09 14:54:50 +0000 UTC', n = 4) => ({
  Timestamp: ts,
  Gauges: [
    { Name: 'vault.core.active', Value: 1, Labels: C },
    { Name: 'vault.core.in_flight_requests', Value: 0, Labels: C },
    { Name: 'vault.expire.num_leases', Value: 39, Labels: {} },
    { Name: 'vault.runtime.num_goroutines', Value: 517, Labels: {} },
    { Name: 'vault.runtime.alloc_bytes', Value: 76046240, Labels: {} },
    { Name: 'vault.autopilot.healthy', Value: 1, Labels: {} },
    { Name: 'vault.autopilot.failure_tolerance', Value: 1, Labels: {} },
    { Name: 'vault.token.count.by_policy', Value: 11, Labels: { namespace: 'observatory', policy: 'response-wrapping' } },
    { Name: 'vault.token.count.by_policy', Value: 1, Labels: { namespace: 'root', policy: 'vid-ansible-platform' } },
    { Name: 'vault.identity.entity.count', Value: 4, Labels: { namespace: 'observatory' } },
    { Name: 'vault.identity.entity.count', Value: 0, Labels: { namespace: 'root' } },
  ],
  Counters: [
    { Name: 'vault.core.response_status_code', Count: n, Sum: n, Labels: { ...C, code: '200', type: '2xx' } },
    { Name: 'vault.core.response_status_code', Count: 2, Sum: 2, Labels: { ...C, code: '403', type: '4xx' } },
    { Name: 'vault.raft.apply', Count: 26, Sum: 26, Labels: {} },
    { Name: 'vault.token.creation', Count: 2, Sum: 2, Labels: { auth_method: 'approle', creation_ttl: '+Inf', mount_point: 'auth/approle/', namespace: 'observatory', token_type: 'service' } },
    { Name: 'vault.token.creation', Count: 1, Sum: 1, Labels: { auth_method: 'userpass', creation_ttl: '+Inf', mount_point: 'auth/userpass/', namespace: 'observatory', token_type: 'service' } },
  ],
  Samples: [
    { Name: 'vault.core.handle_request', Count: n, Sum: n * 2.5, Min: 1, Max: 4, Mean: 2.5, Stddev: 1, Labels: {} },
    { Name: 'vault.core.handle_login_request', Count: 1, Sum: 9, Min: 9, Max: 9, Mean: 9, Stddev: 0, Labels: {} },
    { Name: 'vault.audit.log_request', Count: 4, Sum: 0.4, Min: 0.1, Max: 0.1, Mean: 0.1, Stddev: 0, Labels: {} },
    { Name: 'vault.raft.commitTime', Count: 26, Sum: 47.6, Min: 1, Max: 3, Mean: 1.83, Stddev: 0.5, Labels: {} },
  ],
});
