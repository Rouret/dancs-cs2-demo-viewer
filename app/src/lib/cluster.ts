/**
 * DBSCAN, comme sklearn.cluster.DBSCAN (scripts/smokes.py) : un point est « cœur » s'il a au moins
 * `minSamples` voisins à moins de `eps` (lui compris). Les groupes sont numérotés dans l'ordre des
 * points, un point de bord va au premier groupe qui l'atteint, -1 = bruit.
 * shortcut: voisins en O(n²), assez rapide pour quelques milliers de grenades ; passer à une grille au-delà.
 */
export function dbscan(points: [number, number][], eps: number, minSamples: number): number[] {
  const e2 = eps * eps;
  const near = points.map(([x, y]) =>
    points.flatMap(([u, v], j) => ((u - x) ** 2 + (v - y) ** 2 <= e2 ? [j] : [])),
  );
  const labels = points.map(() => -1);
  let k = 0;
  for (let i = 0; i < points.length; i++) {
    if (labels[i] !== -1 || near[i].length < minSamples) continue;
    const stack = [i];
    labels[i] = k;
    while (stack.length) {
      const p = stack.pop()!;
      if (near[p].length < minSamples) continue; // point de bord : n'étend pas le groupe
      for (const q of near[p]) {
        if (labels[q] === -1) {
          labels[q] = k;
          stack.push(q);
        }
      }
    }
    k++;
  }
  return labels;
}
