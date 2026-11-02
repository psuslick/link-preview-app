// Visual comparison is corroborating evidence, not a new discovery filter.
// Keep all candidates in RAM and preserve their original order within tiers.
function visualTier(candidate) {
  const comparison = candidate?.comparison;
  if (comparison?.state !== 'ready' || !comparison.result) return 2;
  if (comparison.result.verified === true) return 0;
  if (comparison.result.possible === true) return 1;
  return 3;
}

export function orderFinderByVisualEvidence(candidates = []) {
  return [...candidates].sort((a, b) => visualTier(a) - visualTier(b));
}

export function finderVisibleGroups(job = {}) {
  const primary = [...(job.results || [])];
  const secondary = [];
  for (const candidate of job.lowRelevanceResults || []) {
    if (candidate.comparison?.state === 'ready' && candidate.comparison.result?.verified === true) {
      primary.push(candidate);
    } else {
      secondary.push(candidate);
    }
  }
  return {
    primary: orderFinderByVisualEvidence(primary),
    secondary: orderFinderByVisualEvidence(secondary)
  };
}
