// "Zo vlak mogelijk": plan a few routes and keep the one with the least climbing.
import { ascentOf } from './stats.js';
import { flattest, withHeights } from './planner.js';

/**
 * makers: functions that each plan one route (a plan may carry .others, more ways to the same end).
 * heights: the openrouteservice profile to look up heights with, for routes over the junction network
 * (they have none of their own); null when the plans already have heights or none can be had.
 * Returns the flattest plan with { ascentM, compared, steepestM }, or null when no maker found a route.
 * ascentM is null when the climbing is not known.
 */
export async function planFlat(makers, { targetM = 0, heights = null, network = false } = {}, fetchImpl = fetch) {
  const got = await Promise.allSettled(makers.map((m) => m()));
  const seen = new Set(), plans = [];
  for (const g of got) {
    if (g.status !== 'fulfilled' || !g.value) continue;
    const { others = [], ...plan } = g.value;
    for (const p of [plan, ...others]) {
      const mid = p.points[p.points.length >> 1];
      const key = `${Math.round(p.distanceM / 20)}:${mid[0].toFixed(3)},${mid[1].toFixed(3)}`;
      if (!seen.has(key)) { seen.add(key); plans.push(p); }
    }
  }
  if (!plans.length) {
    const failed = got.find((g) => g.status === 'rejected');
    if (failed) throw failed.reason;
    return null;
  }
  const known = await Promise.all(plans.map(async (p) => {
    if (!network) return { ...p, ascentM: ascentOf(p.points.map((q) => q[2])) };
    const points = heights ? await withHeights(p, heights, fetchImpl).catch(() => null) : null;
    return points ? { ...p, points, ascentM: ascentOf(points.map((q) => q[2])) } : { ...p, ascentM: null };
  }));
  const best = flattest(known, targetM);
  const climbs = known.map((p) => p.ascentM).filter((a) => a !== null);
  return { ...best, compared: climbs.length, steepestM: climbs.length ? Math.max(...climbs) : null };
}
