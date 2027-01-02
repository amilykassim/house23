// One photo travelling from one box to another: the homepage card into the
// house's page, and the house's photo into the head of the booking sheet.
import { between, type Box, LEAD, type Spot, spotIn, step } from "@/lib/photo-bloom"

export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

export const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
}

/** Boxes are on the screen, as boxOf gives them. Resolves when it has landed, a frame before it is taken away. */
export function flyPhoto(into: HTMLElement, src: string, tall: number, from: Box, fromRound: number, to: Box, toRound: number, z: number): Promise<void> {
    if (calm()) return Promise.resolve()
    const w0 = Math.max(to.w, to.h / tall, from.w, from.h / tall)
    const el = document.createElement("div")
    el.setAttribute("aria-hidden", "true")
    el.dataset.fly = ""
    el.style.cssText = `position:fixed;left:0;top:0;z-index:${z};width:${w0}px;height:${w0 * tall}px;transform-origin:0 0;will-change:transform;pointer-events:none`
    const img = document.createElement("img")
    img.alt = ""
    img.src = src
    img.style.cssText = "display:block;width:100%;height:100%;max-width:none"
    el.append(img)
    const a = spotIn(from, tall, w0, fromRound)
    const b = spotIn(to, tall, w0, toRound)
    const put = (f: Spot) => {
        el.style.transform = `translate3d(${f.x.toFixed(2)}px,${f.y.toFixed(2)}px,0) scale(${f.s.toFixed(5)})`
        el.style.clipPath = `inset(${[f.t, f.r, f.b, f.l].map((n) => `${Math.max(0, n).toFixed(2)}px`).join(" ")} round ${Math.max(0, f.round).toFixed(2)}px)`
    }
    put(a)
    into.append(el)
    return new Promise((done) => {
        const spring = { x: 0, v: 0, goal: 1, wait: 0 }
        let last = 0
        const frame = (t: number) => {
            const dt = last ? Math.min(0.034, (t - last) / 1000) : 1 / 60
            last = t
            const busy = step(spring, dt, LEAD[0], LEAD[1])
            put(between(a, b, spring.x))
            if (busy && el.isConnected) return void requestAnimationFrame(frame)
            done()
            requestAnimationFrame(() => el.remove())
        }
        requestAnimationFrame(frame)
    })
}

// ---------- the card tapped on the homepage ----------

interface Card {
    slug: string
    /** the photo's path in the house's list, and the file the browser is showing */
    photo: string
    shown: string
    box: Box
    at: number
}
let tapped: Card | null = null

/** Called as a homepage card is tapped, so that its photo can carry on into the house's page. */
export function rememberCard(slug: string, photo: string, link: Element) {
    const img = link.querySelector("img")
    if (img?.currentSrc) tapped = { slug, photo, shown: img.currentSrc, box: boxOf(link), at: Date.now() }
}
/** The card that led here, once, and only if that was a moment ago. */
export function takeCard(slug: string): Card | null {
    const card = tapped
    tapped = null
    return card && card.slug === slug && Date.now() - card.at < 6000 ? card : null
}
