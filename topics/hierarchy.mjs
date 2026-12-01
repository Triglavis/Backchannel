export const STORYLINE_JOIN = 0.8;
export const THEME_JOIN = 0.65;
export const HIERARCHY_STORIES_PER_RUN = 600;
export const RELIABLE_MIN_PAGES = 3;
export const RELIABLE_MIN_DOMAINS = 3;

export function centroid(vectors) {
  if (!vectors.length) throw new Error("No vectors to average");
  const sum = new Float64Array(vectors[0].length);
  for (const vector of vectors) for (let index = 0; index < sum.length; index++) sum[index] += vector[index];
  let magnitude = 0;
  for (const value of sum) magnitude += value * value;
  magnitude = Math.sqrt(magnitude);
  return Float32Array.from(sum, (value) => (magnitude ? value / magnitude : 0));
}

export function cosine(a, b) {
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    left += a[index] * a[index];
    right += b[index] * b[index];
  }
  return left && right ? dot / Math.sqrt(left * right) : 0;
}

export function linkClusters(items, threshold) {
  const sorted = items.toSorted((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const count = sorted.length;
  const scores = new Float32Array(count * count);
  const pairs = [];
  for (let left = 0; left < count; left++) for (let right = left + 1; right < count; right++) {
    const score = cosine(sorted[left].vector, sorted[right].vector);
    scores[left * count + right] = scores[right * count + left] = score;
    if (score >= threshold) pairs.push({ left, right, score });
  }
  pairs.sort((a, b) => b.score - a.score || a.left - b.left || a.right - b.right);
  const clusters = sorted.map((_item, index) => [index]);
  for (const { left, right } of pairs) {
    const first = clusters[left];
    const second = clusters[right];
    if (first === second || first.some((a) => second.some((b) => scores[a * count + b] < threshold))) continue;
    const merged = [...first, ...second];
    for (const index of merged) clusters[index] = merged;
  }
  return [...new Set(clusters)]
    .map((cluster) => cluster.toSorted((a, b) => a - b).map((index) => sorted[index].id))
    .sort((left, right) => (left[0] < right[0] ? -1 : 1));
}

export function nearestNode(vector, nodes, threshold) {
  let best = null;
  let bestScore = -Infinity;
  for (const { id, centroid: center } of nodes) {
    const score = cosine(vector, center);
    if (score >= threshold && (score > bestScore || (score === bestScore && id < best))) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

export function nearestInterest(vector, centroids) {
  let best = null;
  let bestScore = -Infinity;
  for (const [id, center] of centroids) {
    const score = cosine(vector, center);
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

export function isReliable(pages) {
  return pages.length >= RELIABLE_MIN_PAGES && new Set(pages.map(({ domain }) => domain)).size >= RELIABLE_MIN_DOMAINS;
}
