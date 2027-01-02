"use client"

import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Image from 'next/image'
import type { HousePhoto } from '@/lib/houses'
import { tallOf } from '@/lib/photo-sizes'
import { ALONE, between, type Box, goesBack, LEAD, middle, PETAL, petal, pulled, rowsOf, speedOf, type Spot, spotIn, type Spring, step, type Trail, waitOf } from '@/lib/photo-bloom'
import p from './photo-bloom.module.css'

/** The same everywhere a house's photo is shown on its page or here, so each is fetched once and is ready to move. */
export const PHOTO_SIZES = '(min-width: 900px) 720px, 100vw'
const ROUND = 16

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const within = (n: number) => Math.max(0, Math.min(1, n))
const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
/** iPhone draws a picture a moment after it is put there: wait for it, but never long. */
const ready = (img: HTMLImageElement | null | undefined, ms: number) => Promise.race([img ? img.decode().catch(() => {}) : null, new Promise((r) => setTimeout(r, ms))])
const Mark = ({ d, size = 22 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export type PhotoBloomHandle = { close: () => void }

/**
 * All of a house's photos on one page, as on Andiko Flora. The photo tapped on the house's page moves to its place and
 * the others open out from behind it; the way back folds them in behind it again. A tap on one shows it whole; pulled
 * down, that one goes back as its × sends it. Only `transform`, `opacity` and one trimmed layer move, on springs that
 * keep their speed, so a change of mind halfway turns everything round where it is.
 */
export default function PhotoBloom({ ref, className, name, photos, start, hero, onHome, onShare, said, cta, onCta, onClose, onClosed }: {
  ref?: Ref<PhotoBloomHandle>
  /** the page's colours and fonts: this lies outside it */
  className: string
  name: string
  photos: HousePhoto[]
  /** the photo tapped */
  start: number
  /** the photo on the page: its box, its corners, how much of its foot is covered, the picture of one, and what stands on it */
  hero: () => { el: HTMLElement; round: number; covered: number; img: (i: number) => HTMLImageElement | null; marks: Element[] } | null
  /** on the way back: the photo to show there, before it lands on it */
  onHome: (i: number) => void
  onShare?: () => void
  said: string | null
  cta: string
  /** the button at the foot, once the photos have folded in again */
  onCta: () => void
  /** it starts to leave; `cta`: by that button */
  onClose: (cta: boolean) => void
  onClosed: () => void
}) {
  const [leaving, setLeaving] = useState(false)
  /** the photo shown whole, and whether it is on its way back */
  const [look, setLook] = useState<{ i: number; back: boolean } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const ground = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  const alone = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const fly = useRef<HTMLDivElement>(null)
  const over = useRef<HTMLDivElement>(null)
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  /** what the parent wants now: the effects below run once */
  const says = useRef({ hero, onHome, onClosed })
  useLayoutEffect(
    () =>
      void (says.current = {
        hero,
        onHome,
        onClosed: () => {
          onClosed()
          if (thenCta.current) onCta()
        },
      }),
  )

  /** All that moves, outside React: it is drawn once a frame. */
  const [m] = useState(() => {
    let raf = 0
    let last = 0
    let at = start
    /** a wait for a picture belongs to the move it was started for */
    let turn = 0
    let what: 'page' | 'alone' | 'pull' | '' = ''
    let holding = false
    /** on the way out */
    let gone = false
    let w0 = 1
    let tall = 1
    // the page
    let q: Spring[] = []
    let base: Box[] = []
    let rank: number[] = []
    /** only the photos in sight, or near it, fan out: a house can have sixty */
    let live: boolean[] = []
    let fanned = 0
    let from: Spot | null = null
    let to: Spot | null = null
    let top0 = 0
    // one photo whole
    let one: Spring | null = null
    let a: Spot | null = null
    let b: Spot | null = null
    /** pulled down: where the finger has it, and how much of the paper behind it is left (1: all) */
    let held: Spot | null = null
    let shade = 1
    /** let go too soon: on its way back up */
    let up = false

    const cell = (i: number) => cells.current[i]!
    const box = (el: Element): Box => {
      const o = root.current!.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }
    }
    const seat = (i: number) => spotIn(box(cell(i)), tall, w0, ROUND)

    /** The travelling layer takes this photo, at the size it has on the page. */
    const load = (i: number, img: HTMLImageElement | null) => {
      tall = tallOf(photos[i].src)
      const wide = Math.min(box(root.current!).w, 720)
      w0 = Math.max(wide, (wide * 0.9) / tall)
      const el = fly.current!
      el.style.width = `${w0}px`
      el.style.height = `${w0 * tall}px`
      const pic = el.firstElementChild as HTMLImageElement
      const src = img?.currentSrc || img?.src || cell(i).querySelector('img')?.currentSrc || photos[i].src
      if (pic.src !== src) pic.src = src
      return pic
    }
    const place = (f: Spot) => {
      const el = fly.current!
      el.style.transform = `translate3d(${f.x.toFixed(2)}px, ${f.y.toFixed(2)}px, 0) scale(${f.s.toFixed(5)})`
      el.style.clipPath = `inset(${[f.t, f.r, f.b, f.l].map((n) => `${Math.max(0, n).toFixed(2)}px`).join(' ')} round ${Math.max(0, f.round).toFixed(2)}px)`
    }
    /** A photo on the page to the middle of the screen; the first one, to the top of the page. */
    const bringUp = (i: number) => {
      const s = scroll.current!
      if (i === 0) return void (s.scrollTop = 0)
      const [c, v] = [box(cell(i)), box(s)]
      s.scrollTop += c.y - v.y - Math.max(12, (v.h - 90 - c.h) / 2)
    }

    // ---------- between the two pages ----------
    /** Where everything goes from and to, with photo `i` leading; `x` is where they all stand now. */
    const lay = (i: number, x: 0 | 1) => {
      at = i
      base = photos.map((_, j) => box(cell(j)))
      top0 = scroll.current!.scrollTop
      const h = says.current.hero()
      const pic = load(i, x ? cell(i).querySelector('img') : h?.img(i) ?? null)
      to = seat(i)
      const r = h ? box(h.el) : base[i]
      from = spotIn(r, tall, w0, h?.round ?? 0)
      from.b += (h?.covered ?? 0) / from.s
      const c = mid(base[i])
      const far = base.map((k, j) => (j === i ? -1 : Math.hypot(mid(k).x - c.x, mid(k).y - c.y)))
      const view = box(root.current!).h
      live = base.map((k, j) => j === i || (k.y + k.h > -0.25 * view && k.y < 1.25 * view))
      fanned = live.filter(Boolean).length
      const order = far.map((_, j) => j).sort((k, l) => Number(live[l]) - Number(live[k]) || far[k] - far[l])
      rank = far.map((_, j) => order.indexOf(j))
      q = far.map(() => ({ x, v: 0, goal: x, wait: 0 }))
      // the discs and the count of the page's photo, to fade with it: they lie under this page
      const o = over.current!
      Object.assign(o.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` })
      o.replaceChildren(...(h?.marks ?? []).map((k) => k.cloneNode(true)))
      return pic
    }
    const take = () => {
      photos.forEach((_, j) => live[j] && (cell(j).style.willChange = 'transform'))
      cell(at).style.opacity = '0'
      fly.current!.style.visibility = 'visible'
    }
    const paint = () => {
      if (!from || !to || !q.length) return
      const x = q[at].x
      // the page can be scrolled while the last of the movement dies away
      const slip = top0 - scroll.current!.scrollTop
      const f = between(from, { ...to, y: to.y + slip }, x)
      place(f)
      const c = middle(f, w0, tall)
      photos.forEach((_, j) => {
        if (j === at || !live[j]) return
        const home = mid(base[j])
        const g = petal(c, { x: home.x, y: home.y + slip }, q[j].x, j)
        const el = cell(j)
        el.style.transform = `translate3d(${g.x.toFixed(2)}px, ${g.y.toFixed(2)}px, 0) rotate(${g.turn.toFixed(2)}deg) scale(${g.k.toFixed(4)})`
        el.style.zIndex = String(photos.length - rank[j])
      })
      const paper = within(x / 0.42)
      const late = within((x - 0.45) / 0.5)
      ground.current!.style.opacity = String(paper)
      head.current!.style.opacity = String(paper)
      head.current!.style.transform = `translateY(${(-14 * (1 - within(x))).toFixed(2)}px)`
      foot.current!.style.opacity = String(late)
      foot.current!.style.transform = `translateY(${(56 * (1 - late)).toFixed(2)}px)`
      over.current!.style.opacity = String(within(1 - x * 5))
    }
    const aim = (goal: 0 | 1) => {
      q.forEach((k, j) => {
        k.goal = goal
        k.wait = j === at ? 0 : waitOf(rank[j], fanned, goal)
        if (!live[j]) Object.assign(k, { x: goal, v: 0, wait: 0 })
      })
      if (!holding) run('page')
    }
    const rest = () => {
      if (!q[at].goal) return says.current.onClosed()
      q.forEach((k) => ((k.x = 1), (k.v = 0)))
      paint()
      fly.current!.style.visibility = 'hidden'
      over.current!.replaceChildren()
      for (const el of cells.current) if (el) for (const k of ['transform', 'opacity', 'zIndex', 'willChange'] as const) el.style[k] = ''
      head.current!.style.transform = foot.current!.style.transform = ''
      q = []
      what = ''
    }

    // ---------- one photo, whole ----------
    const paintAlone = () => {
      if (!one || !a || !b) return
      place(between(a, b, one.x))
      if (alone.current) alone.current.style.opacity = String(up ? shade + (1 - shade) * within(one.x) : shade * within(one.x * 1.4))
    }
    const restAlone = () => {
      const back = !one?.goal
      if (one) one.x = one.goal
      paintAlone()
      if (rail.current) rail.current.style.opacity = ''
      fly.current!.style.visibility = 'hidden'
      cell(at).style.opacity = ''
      one = held = null
      shade = 1
      up = false
      what = ''
      if (back) setLook(null)
    }
    /** From one photo whole back to the page: its place there is in sight, and the travelling picture is that photo. */
    const homeward = (i: number) => {
      const [c, v] = [box(cell(i)), box(scroll.current!)]
      if (c.y < v.y || c.y + c.h > v.y + v.h - 90) bringUp(i)
      const pic = load(i, rail.current?.children[i]?.querySelector('img') ?? null)
      a = seat(i)
      b = spotIn(box(rail.current!), tall, w0, 0, 0.5, true)
      return pic
    }
    /** From where it is now, wherever the finger left it, to its place on the page. */
    const sendHome = (f: Spot) => {
      a = seat(at)
      b = f
      up = false
      one = { x: 1, v: 0, goal: 0, wait: 0 }
      setLook({ i: at, back: true })
      if (rail.current) rail.current.style.opacity = '0'
      run('alone')
    }

    // ---------- the frames ----------
    const settle = () => (what === 'page' ? rest() : what === 'alone' ? restAlone() : undefined)
    /** It has arrived: the real photo takes over from the travelling one once it is drawn. */
    const land = () => {
      const mine = ++turn
      const img = what === 'page' ? cell(at).querySelector('img') : one?.goal ? rail.current?.children[at]?.querySelector('img') : cell(at).querySelector('img')
      if (what === 'page' && !q[at].goal) return settle()
      if (what === 'alone' && rail.current && one?.goal) rail.current.style.opacity = '0.001' // drawn, not yet seen
      void ready(img, 250).then(() => mine === turn && settle())
    }
    const frame = (t: number) => {
      const dt = last ? Math.min(0.034, (t - last) / 1000) : 1 / 60
      last = t
      raf = 0
      let busy = false
      if (what === 'alone' && one) {
        busy = step(one, dt, ALONE[0], ALONE[1])
        paintAlone()
      } else if (what === 'page') {
        q.forEach((k, j) => {
          const [pull, damp] = j === at ? LEAD : PETAL
          if (step(k, dt, pull, k.goal ? damp : 1)) busy = true
        })
        paint()
      }
      if (busy) raf = requestAnimationFrame(frame)
      else land()
    }
    const run = (kind: 'page' | 'alone') => {
      what = kind
      turn++
      if (calm()) return settle()
      if (!raf) {
        last = 0
        raf = requestAnimationFrame(frame)
      }
    }
    /** Whatever is still on its way is put in its place at once. */
    const finish = () => {
      turn++
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      holding = false
      settle()
    }
    /** Sets off once the travelling picture is there to be seen. */
    const when = (pic: HTMLImageElement, go: () => void) => {
      if (calm()) return go()
      const mine = ++turn
      holding = true
      void ready(pic, 120).then(() => {
        if (mine !== turn) return
        holding = false
        go()
      })
    }

    return {
      open() {
        bringUp(start)
        const pic = lay(start, 0)
        paint()
        what = 'page'
        root.current!.style.visibility = 'hidden'
        when(pic, () => {
          root.current!.style.visibility = ''
          take()
          aim(gone ? 0 : 1)
        })
      },
      close() {
        gone = true
        if (what === 'page' && q.length) return aim(0)
        finish()
        const seen = (i: number) => {
          const [c, v] = [box(cell(i)), box(scroll.current!)]
          return c.y + c.h > v.y + 30 && c.y < v.y + v.h - 100
        }
        // the last one looked at goes back, or, that one scrolled away, the first one in sight
        const i = seen(at) ? at : Math.max(0, photos.findIndex((_, j) => seen(j)))
        says.current.onHome(i)
        const pic = lay(i, 1)
        what = 'page'
        when(pic, () => {
          paint()
          take()
          aim(gone ? 0 : 1)
        })
      },
      look(i: number) {
        finish()
        at = i
        one = { x: 0, v: 0, goal: 1, wait: 0 }
        setLook({ i, back: false })
      },
      /** the page of one photo is there: the photo sets off into it */
      looked() {
        const i = at
        const r = rail.current!
        r.scrollLeft = i * r.clientWidth
        const pic = load(i, cell(i).querySelector('img'))
        a = seat(i)
        b = spotIn(box(r), tall, w0, 0, 0.5, true)
        what = 'alone'
        r.style.opacity = '0'
        paintAlone()
        when(pic, () => {
          cell(i).style.opacity = '0'
          fly.current!.style.visibility = 'visible'
          run('alone')
        })
      },
      unlook() {
        if (what === 'pull' && held) return sendHome(held)
        if (what === 'alone' && one && up && a && b) {
          shade = shade + (1 - shade) * within(one.x)
          return sendHome(between(a, b, one.x))
        }
        if (what === 'alone' && one) {
          one.goal = 0
          setLook({ i: at, back: true })
          if (rail.current) rail.current.style.opacity = '0'
          if (!holding) run('alone')
          return
        }
        finish()
        const i = at
        const pic = homeward(i)
        one = { x: 1, v: 0, goal: 0, wait: 0 }
        what = 'alone'
        setLook({ i, back: true })
        when(pic, () => {
          paintAlone()
          cell(i).style.opacity = '0'
          rail.current!.style.opacity = '0'
          fly.current!.style.visibility = 'visible'
          run('alone')
        })
      },
      /** A finger takes the photo down with it. False while it is still flying in, or already on its way back. */
      pull() {
        if (what === 'alone' && one?.goal && one.x > 0.9) finish()
        const r = rail.current
        if (what || !r) return false
        this.swiped()
        r.scrollLeft = at * r.clientWidth
        const pic = homeward(at)
        what = 'pull'
        held = b
        place(b!)
        cell(at).style.opacity = '0'
        fly.current!.style.visibility = 'visible'
        const mine = ++turn
        void ready(pic, 120).then(() => {
          if (mine === turn && what === 'pull') r.style.opacity = '0'
        })
        return true
      },
      /** `x`, `y`: where on the screen the finger took it; `dx`, `dy`: how far it has gone since */
      pulling(x: number, y: number, dx: number, dy: number) {
        if (what !== 'pull' || !b) return
        const o = root.current!.getBoundingClientRect()
        const g = pulled(b, { x: x - o.left, y: y - o.top }, dx, dy, ROUND)
        held = g.spot
        shade = g.shade
        place(held)
        alone.current!.style.opacity = String(shade)
      },
      /** let go: back to its place on the page, or up again */
      letGo(away: boolean, speed: number) {
        if (what !== 'pull' || !held) return
        if (away) return sendHome(held)
        a = held
        up = true
        one = { x: 0, v: Math.min(4, Math.max(0, -speed * 4)), goal: 1, wait: 0 }
        if (rail.current) rail.current.style.opacity = '0'
        run('alone')
      },
      /** swiped to another one */
      swiped() {
        const r = rail.current
        if (!r || what) return
        const i = Math.min(photos.length - 1, Math.max(0, Math.round(r.scrollLeft / r.clientWidth)))
        if (i === at) return
        at = i
        setLook({ i, back: false })
      },
      stop() {
        turn++
        if (raf) cancelAnimationFrame(raf)
        raf = 0
      },
    }
  })

  useLayoutEffect(() => {
    m.open()
    root.current?.focus({ preventScroll: true })
    return m.stop
  }, [m])
  const looking = look !== null
  useLayoutEffect(() => {
    if (looking) m.looked()
  }, [looking, m])
  // One photo pulled down goes back to the others, as its × does. Sideways it is still swiped, and
  // two fingers still zoom.
  useEffect(() => {
    const el = alone.current
    if (!looking || !el) return
    let mode: 'idle' | 'watch' | 'pull' = 'idle'
    let from = { x: 0, y: 0 }
    let dy = 0
    let trail: Trail = []
    const drop = () => {
      if (mode === 'pull') m.letGo(false, 0)
      mode = 'idle'
    }
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1.01) return drop()
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      mode = 'watch'
    }
    const onMove = (e: TouchEvent) => {
      if (mode === 'idle') return
      const now = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      if (mode === 'watch') {
        const [x, y] = [Math.abs(now.x - from.x), now.y - from.y]
        if (x < 8 && Math.abs(y) < 8) return
        // sideways or up, or the swipe already has it: not a pull
        if (y < x * 1.2 || !e.cancelable) return void (mode = 'idle')
        if (!m.pull()) return
        mode = 'pull'
        from = now // from here on, so that it does not jump under the finger
        trail = []
      }
      if (e.cancelable) e.preventDefault()
      dy = now.y - from.y
      const at = performance.now()
      trail = [...trail.filter((t) => at - t.at < 90), { at, y: dy }]
      m.pulling(from.x, from.y, now.x - from.x, dy)
    }
    const onEnd = () => {
      if (mode === 'pull') {
        const speed = speedOf(trail, performance.now())
        m.letGo(goesBack(dy, speed), speed)
      }
      mode = 'idle'
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', drop)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', drop)
    }
  }, [looking, m])

  const gone = useRef(false)
  const thenCta = useRef(false)
  const close = (cta = false) => {
    if (gone.current) return
    gone.current = true
    thenCta.current = cta
    setLeaving(true)
    onClose(cta)
    m.close()
  }
  useImperativeHandle(ref, () => ({ close: () => close() }))
  // Escape steps back from one photo first, then from the page
  const back = useRef(() => close())
  useLayoutEffect(() => void (back.current = looking ? m.unlook : () => close()))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      back.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const cellOf = (i: number, big = false) => (
    <button key={photos[i].src} type="button" ref={(el) => void (cells.current[i] = el)} className={big ? `${p.cell} ${p.big}` : p.cell} onClick={() => m.look(i)} aria-label={`Photo ${i + 1} of ${photos.length}, see it larger`}>
      <Image src={photos[i].src} alt={photos[i].alt} fill sizes={PHOTO_SIZES} loading={i < 8 || Math.abs(i - start) < 5 ? 'eager' : 'lazy'} draggable={false} />
    </button>
  )

  return createPortal(
    <div ref={root} className={leaving ? `${className} ${p.root} ${p.leaving}` : `${className} ${p.root}`} role="dialog" aria-modal="true" aria-label={`${name}, all ${photos.length} photos`} tabIndex={-1}>
      <div ref={ground} className={p.ground} />
      <div className={p.page} inert={looking}>
        <header ref={head} className={p.head}>
          <button type="button" className={p.icon} onClick={() => close()} aria-label="Back to the house">
            <Mark d="M19 12H5M11 6l-6 6 6 6" />
          </button>
          <h2 className={p.name}>{name}</h2>
          {onShare && (
            <button type="button" className={p.icon} onClick={onShare} aria-label="Share this house">
              <Mark d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" size={21} />
            </button>
          )}
        </header>
        <div ref={scroll} className={p.scroll}>
          <div className={p.wall}>
            {cellOf(0, true)}
            {rowsOf(photos.length).map((r) =>
              r.n === 3 ? (
                <div key={r.from} className={`${p.row} ${r.flip ? p.flip : p.three}`}>
                  {cellOf(r.from)}
                  <div className={p.side}>
                    <div className={p.pile}>
                      {cellOf(r.from + 1)}
                      {cellOf(r.from + 2)}
                    </div>
                  </div>
                </div>
              ) : (
                <div key={r.from} className={r.n === 2 ? `${p.row} ${p.two}` : p.row}>
                  {cellOf(r.from)}
                  {r.n === 2 && cellOf(r.from + 1)}
                </div>
              ),
            )}
          </div>
        </div>
        <div ref={foot} className={p.foot}>
          <button type="button" className={p.choose} onClick={() => close(true)}>
            {cta}
          </button>
        </div>
        {said && (
          <span className={p.said} role="status">
            {said}
          </span>
        )}
      </div>
      {look && (
        <div ref={alone} className={look.back ? `${p.alone} ${p.leaving}` : p.alone}>
          <div ref={rail} className={p.rail} onScroll={m.swiped}>
            {photos.map((x, i) => (
              <figure key={x.src} className={p.slide}>
                <Image src={x.src} alt={x.alt} fill sizes={PHOTO_SIZES} loading={Math.abs(i - look.i) < 3 ? 'eager' : 'lazy'} draggable={false} />
              </figure>
            ))}
          </div>
          <button type="button" className={`${p.icon} ${p.shut}`} onClick={m.unlook} aria-label="Back to all the photos">
            <Mark d="M6 6 18 18M18 6 6 18" size={20} />
          </button>
          <p className={p.count} aria-live="polite">
            {look.i + 1} / {photos.length}
          </p>
        </div>
      )}
      <div ref={fly} className={p.fly} aria-hidden>
        {/* it borrows the address of a photo already on the screen */}
        <img alt="" decoding="sync" draggable={false} />
      </div>
      <div ref={over} className={p.over} aria-hidden />
    </div>,
    document.body,
  )
}
