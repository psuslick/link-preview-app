// Shared, side-effect-free request scheduling and passive-preview decisions.
// Public page metadata is always preferred to launching a browser.
export function passiveBrowserNeeded({ challenge = false, verification = false, approvedSession = false, restrictedStatus = false, httpOk = false, hasImage = false } = {}) {
  if (hasImage) return false;
  if (challenge) return Boolean(approvedSession);
  if (verification && !approvedSession) return false;
  return Boolean(restrictedStatus || httpOk);
}

export function outboundRequestSpacingMs(pressure = 'normal') {
  if (pressure === 'throttled') return 1800;
  if (pressure === 'elevated') return 900;
  return 500;
}

// A fresh connection to the same source receives extra spacing.  These limits
// apply to all backend request kinds, including thumbnails and Finder requests.
export function perHostRequestSpacingMs(pressure = 'normal') {
  if (pressure === 'throttled') return 4500;
  if (pressure === 'elevated') return 3000;
  return 1750;
}
