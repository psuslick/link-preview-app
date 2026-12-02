// Public-host reachability classification. A request timeout, TLS failure or
// temporary transport error is not evidence that the host itself is gone.
// Root confirmation is reserved for hard DNS/connect failures only.
export function isHardHostUnreachableError(value) {
  const text = String(value || '').toLowerCase();
  return /(?:enotfound|econnrefused|enetunreach|ehostunreach|name[_ -]?not[_ -]?resolved|no such host)/.test(text);
}

export function shouldProbeHostRoots(triggerResult) {
  return triggerResult?.status === 0 && isHardHostUnreachableError(triggerResult.error);
}
