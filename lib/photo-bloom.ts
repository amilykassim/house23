// A house's photos, all on one page: a tap on the photo over the house's page opens them, the tapped one moving to its
// place and the others opening out from behind it, and folding back in behind it on the way out. The sums only, so the
// tests can read them; components/stay/photo-bloom.tsx moves things. Brought over from Andiko Flora's photo page.

export type Box = { x: number; y: number; w: number; h: number }

/** The photos after the big one, in rows: two side by side, then three (a large one with two stacked beside it), and so
 *  on; never one left alone, unless it is the only one. `flip`: the large one stands on the right. */
export type Row = { from: number; n: 1 | 2 | 3; flip: boolean }
export function rowsOf(photos: number): Row[] {
  const rows: Row[] = []
  let left = Math.max(0, photos - 1)
  let threes = 0
  while (left > 0) {
    let n = rows.length % 2 ? 3 : 2
    if (left - n === 1) n = n === 2 ? 3 : 2
    n = Math.min(n, left)
    rows.push({ from: photos - left, n: n as Row['n'], flip: n === 3 && threes++ % 2 === 1 })
    left -= n
  }
  return rows
}

/**
 * Where the whole photo lies so that it fills a box: moved and scaled as one piece and trimmed at the edges, so it is
 * never stretched on its way from one shape to another. `s` is of its own size (`w0` wide); `t r b l`, what is trimmed,
 * and `round`, the corners, are in its own measure too.
 */
export type Spot = { x: number; y: number; s: number; t: number; r: number; b: number; l: number; round: number }
export function spotIn(box: Box, /** height over width */ tall: number, w0: number, round: number, /** which part of it shows, from its top: 0 to 1 */ part = 0.5, /** all of it, with room to spare */ whole = false): Spot {
  const w = whole ? Math.min(box.w, box.h / tall) : Math.max(box.w, box.h / tall)
  const [overX, overY] = [w - box.w, w * tall - box.h]
  const [x, y] = [overX / 2, overY * (whole ? 0.5 : part)]
  const s = w / w0
  const cut = (n: number) => Math.max(0, n) / s
  return { x: box.x - x, y: box.y - y, s, t: cut(y), b: cut(overY - y), l: cut(x), r: cut(overX - x), round: round / s }
}
export function between(a: Spot, b: Spot, q: number): Spot {
  const out = { ...a }
  for (const k of Object.keys(a) as (keyof Spot)[]) out[k] = a[k] + (b[k] - a[k]) * q
  return out
}
/** The middle of what shows of it. */
export const middle = (f: Spot, w0: number, tall: number) => ({ x: f.x + (f.l + (w0 - f.l - f.r) / 2) * f.s, y: f.y + (f.t + (w0 * tall - f.t - f.b) / 2) * f.s })

/** A spring from 0 (the page's photo) to 1 (its place on the page). It keeps its speed when `goal` changes, so a tap
 *  back halfway turns the photos round where they are. */
export type Spring = { x: number; v: number; goal: number; /** seconds until it sets off */ wait: number }
/** One step of `dt` seconds. True while it still moves. */
export function step(p: Spring, dt: number, pull: number, damp: number): boolean {
  if (p.wait > 0) {
    p.wait -= dt
    return true
  }
  const drag = 2 * damp * Math.sqrt(pull)
  for (let i = 0; i < 6; i++) {
    p.v += ((-pull * (p.x - p.goal) - drag * p.v) * dt) / 6
    p.x += (p.v * dt) / 6
  }
  return Math.abs(p.x - p.goal) > 0.0006 || Math.abs(p.v) > 0.006
}
/** Pull and damping: of the tapped photo, of the others as they open, and of one photo shown whole. */
export const LEAD = [120, 0.86] as const
export const PETAL = [105, 0.74] as const
export const ALONE = [210, 0.9] as const
/** Each photo sets off this long after the one nearer the tapped photo; the folding in is quicker, the far ones first. */
export const LAG = 0.018
export const waitOf = (rank: number, count: number, goal: number) => (goal ? rank * LAG : (count - 1 - rank) * LAG * 0.45)

const within = (n: number) => Math.max(0, Math.min(1, n))
/** Where one of the others is, from its own place, at `p` of its way out from behind the tapped photo's middle `c`. */
export function petal(c: { x: number; y: number }, home: { x: number; y: number }, p: number, i: number): { x: number; y: number; turn: number; k: number } {
  const side = home.x < c.x - 1 ? -1 : 1
  const bow = Math.sin(Math.PI * within(p)) * 46 * side
  return { x: (c.x - home.x) * (1 - p) + bow, y: (c.y - home.y) * (1 - p), turn: side * (i % 2 ? 26 : 15.6) * (1 - p), k: 1 - 0.62 * (1 - p) }
}

/** One photo, whole, pulled down: it stays under the
 *  finger that took it at `from`, a little smaller the further down, its corners rounding, and the paper behind it thins
 *  (`shade`) so that the others show. */
export function pulled(whole: Spot, from: { x: number; y: number }, dx: number, dy: number, round: number): { spot: Spot; shade: number } {
  const down = Math.max(0, dy)
  const k = Math.max(0.55, 1 - down / 850)
  const s = whole.s * k
  return { spot: { ...whole, x: from.x + dx - (from.x - whole.x) * k, y: from.y + dy - (from.y - whole.y) * k, s, round: Math.min(round, down / 5) / s }, shade: within(1 - down / 260) }
}
/** The last moments of a pull, for the speed it is let go at, in pixels a millisecond; held still first, it has none. */
export type Trail = { at: number; y: number }[]
export function speedOf(trail: Trail, now: number): number {
  const [a, z] = [trail[0], trail[trail.length - 1]]
  return a && z.at > a.at && now - z.at < 90 ? (z.y - a.y) / (z.at - a.at) : 0
}
/** Let go there, does it go back to the others? Far enough down and not on its way up again, or with a flick. */
export const goesBack = (dy: number, speed: number) => (dy > 110 && speed > -0.3) || (dy > 24 && speed > 0.45)
