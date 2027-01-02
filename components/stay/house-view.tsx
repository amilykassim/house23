"use client"

// A house's page: its photos, what it is like, and booking it (booking-flow.tsx).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
    ArrowLeft,
    ArrowUpRight,
    BedDouble,
    ArrowRight,
    BookOpen,
    CalendarDays,
    Car,
    ChevronRight,
    Clock,
    CookingPot,
    Croissant,
    Footprints,
    Gamepad2,
    KeyRound,
    Landmark,
    Laptop,
    Leaf,
    Lock,
    MapPin,
    Medal,
    MessageCircle,
    Plane,
    Share,
    ShoppingBasket,
    Sparkles,
    Star,
    Trees,
    Tv,
    UtensilsCrossed,
    Wifi,
} from "lucide-react"
import { houses, type HouseData, type HousePhoto } from "@/lib/houses"
import { NOT_INCLUDED, amenitiesFor, amenityCount } from "@/lib/amenities"
import { reviewsFor, voicesFor, type Voice } from "@/lib/reviews"
import { savingsPercent } from "@/lib/pricing"
import { tallOf } from "@/lib/photo-sizes"
import { usePolling } from "@/lib/use-polling"
import { usePrices } from "@/lib/use-prices"
import { CHECK_IN_TIME, CHECKOUT_TIME } from "@/lib/stay-times"
import { billFor, dayKey, EMPTY_FORM, type GuestForm, shortSpan, stayClashes, type StayDates, stayFromSearch, WHATSAPP_NUMBER } from "@/lib/guest-stay"
import { BookingFlow, type Outcome } from "./booking-flow"
import { Roll, Sheet, Toast, useSaid, Words } from "./bits"
import { boxOf, calm, flyPhoto, takeCard } from "./fly"
import { stayFonts } from "./fonts"
import PhotoBloom, { PHOTO_SIZES, type PhotoBloomHandle } from "./photo-bloom"
import Voices from "./voices"
import s from "./stay.module.css"

const WHY_ICONS = { sparkle: KeyRound, location: MapPin, calendar: CalendarDays, lock: Lock, workspace: Laptop, gamepad: Gamepad2 }
const NEAR_ICONS = { bed: BedDouble, bakery: Croissant, basket: ShoppingBasket, food: UtensilsCrossed, events: Landmark, plane: Plane }
/** Each house as the other one's page shows it: an upright photo for phones, a wide one from 900px */
const OTHER_PHOTOS: Record<string, { tall: string; wide: string }> = {
    "house-23": { tall: "/images/EMMA9964.jpg", wide: "/images/EMMA9952.JPG" },
    "house-22": { tall: "/images/AXX_9516.JPG", wide: "/images/AXX_9571.JPG" },
}
const REVIEWS_ON_AIRBNB = "https://www.airbnb.com/rooms/1386016117652787910/reviews"
const HOST_REVIEWS = houses.find((h) => h.slug === "house-23")!.reviewCount

const Laurel = ({ flip }: { flip?: boolean }) => (
    <svg className={flip ? s.flip : undefined} viewBox="0 0 24 44" width="22" height="40" fill="currentColor" aria-hidden="true">
        <path d="M19 42C10 38 6 29 8 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M9 17C5 13 6 7 11 3c3 5 2 11-2 14ZM7 25C2 24 0 19 1 14c5 1 8 6 6 11ZM10 24c0-5 4-8 9-8 0 5-4 9-9 8ZM9 33c-5 1-8-2-9-7 5-1 9 2 9 7ZM12 31c1-5 5-7 9-6-1 5-4 8-9 6ZM15 40c-5 2-9 0-11-4 5-2 9 0 11 4Z" />
    </svg>
)

/** Addresses whose dates were already used. Next.js keeps the address a page first opened with, and would bring
 *  "?book=1" back each time the same house is opened again from the homepage. */
const used = new Set<string>()

const inSight = (el: Element | null | undefined): el is HTMLElement => !!el && (el as HTMLElement).offsetParent !== null

export function HouseView({ house, photos }: { house: HouseData; photos: HousePhoto[] }) {
    const router = useRouter()
    const other = houses.find((h) => h.slug !== house.slug)
    const N = photos.length

    const [today, setToday] = useState<string | null>(null)
    const [dates, setDates] = useState<StayDates>({ from: null, to: null })
    const [guests, setGuests] = useState(Math.min(2, house.guests))
    const [form, setForm] = useState<GuestForm>(EMPTY_FORM)
    const [step, setStep] = useState(0)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
    const [otherTaken, setOtherTaken] = useState<ReadonlySet<string> | null>(null)

    const [booking, setBooking] = useState(false)
    const [bloom, setBloom] = useState<{ start: number } | null>(null)
    const [list, setList] = useState<"amenities" | "reviews" | null>(null)
    const [voice, setVoice] = useState<Voice | null>(null)
    const [at, setAt] = useState(0)
    const [solid, setSolid] = useState(false)
    const [leaf, setLeaf] = useState(false)
    const [said, say] = useSaid()
    /** which photo each small frame shows: one may come back from the photo page as another */
    const [tiles, setTiles] = useState([0, 1, 2, 3, 4])
    const [fan, setFan] = useState([1, 2, 3])

    const stage = useRef<HTMLDivElement>(null)
    const hero = useRef<HTMLDivElement>(null)
    const rail = useRef<HTMLDivElement>(null)
    const sheet = useRef<HTMLDivElement>(null)
    const bar = useRef<HTMLDivElement>(null)
    const marks = useRef<(HTMLElement | null)[]>([])
    const tileEls = useRef<(HTMLButtonElement | null)[]>([])
    const fanEls = useRef<(HTMLButtonElement | null)[]>([])
    const bloomPage = useRef<PhotoBloomHandle>(null)
    const closeFlow = useRef<(() => void) | null>(null)

    // ---------- money and free nights ----------
    const prices = usePrices()
    const rates = prices?.[house.slug] ?? house
    const saving = prices ? savingsPercent(prices[house.slug]) : null
    const bill = billFor(dates, rates)
    const clash = stayClashes(dates, taken)
    const ready = bill !== null && !clash

    const loadTaken = useCallback(async () => {
        try {
            const res = await fetch(`/api/availability?house=${house.slug}`)
            if (!res.ok) return
            const data = await res.json()
            setTaken(new Set<string>(data.dates || []))
        } catch {
            // keep what is known; the server looks again when the booking is sent
        }
    }, [house.slug])
    useEffect(() => void loadTaken(), [loadTaken])
    // While the guest is booking, and until it is sent, nights taken elsewhere show by themselves
    usePolling(loadTaken, 30_000, booking && !outcome, true)

    useEffect(() => {
        if (!clash || !other) return
        let gone = false
        fetch(`/api/availability?house=${other.slug}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => !gone && data && setOtherTaken(new Set<string>(data.dates || [])))
            .catch(() => {})
        return () => void (gone = true)
    }, [clash, other])
    const elsewhere =
        clash && other && otherTaken && !stayClashes(dates, otherTaken)
            ? { name: other.name, href: `/house/${other.slug}?checkIn=${dates.from}&checkOut=${dates.to}&guests=${guests}&book=1` }
            : null

    // ---------- the phone's own Back closes what lies over the page ----------
    const pushed = useRef(false)
    const over = () => {
        if (pushed.current) return
        pushed.current = true
        window.history.pushState(null, "")
    }
    const stepBack = () => {
        if (!pushed.current) return
        pushed.current = false
        window.history.back()
    }
    useEffect(() => {
        const onPop = () => {
            if (!pushed.current) return
            pushed.current = false
            bloomPage.current?.close()
            closeFlow.current?.()
        }
        window.addEventListener("popstate", onPop)
        return () => window.removeEventListener("popstate", onPop)
    }, [])
    // The page behind stays where it is
    const covered = booking || !!bloom || !!list || !!voice
    useEffect(() => {
        if (!covered) return
        const html = document.documentElement
        const gap = window.innerWidth - html.clientWidth
        html.style.overflow = "hidden"
        if (gap > 0) document.body.style.paddingRight = `${gap}px`
        return () => {
            html.style.overflow = ""
            document.body.style.paddingRight = ""
        }
    }, [covered])

    const book = (from: number) => {
        over()
        setStep(from)
        setBooking(true)
    }
    const reserve = () => book(ready ? step : 0)

    // ---------- arriving ----------
    useEffect(() => {
        const now = dayKey(new Date())
        setToday(now)
        const { search, pathname } = window.location
        if (!search) return
        window.history.replaceState(null, "", pathname)
        if (used.has(pathname + search)) return
        used.add(pathname + search)
        const stay = stayFromSearch(search, now, house.guests)
        if (stay.from) setDates({ from: stay.from, to: stay.to })
        if (stay.guests) setGuests(stay.guests)
        if (new URLSearchParams(search).has("book")) book(0)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
    }, [])

    // The homepage card's photo becomes this page's photo, and the page comes up under it
    useLayoutEffect(() => {
        const card = takeCard(house.slug)
        if (!card || card.photo !== photos[0].src || calm()) return
        window.scrollTo({ top: 0, behavior: "instant" })
        const phone = inSight(hero.current)
        const to = phone ? hero.current! : tileEls.current[0]
        if (!to) return
        const ease = "cubic-bezier(.22,1,.36,1)"
        const rise = (el: Element | null, from: Keyframe, duration: number, delay = 0) => el?.animate([from, { transform: "none", opacity: 1 }], { duration, delay, easing: ease, fill: "backwards" })
        to.style.opacity = "0"
        if (phone) {
            rise(sheet.current, { transform: "translateY(60vh)" }, 900)
            rise(bar.current, { transform: "translateY(130%)" }, 800, 260)
        } else rise(bar.current, { opacity: 0, transform: "translateY(26px)" }, 760, 240)
        ;[...sheet.current!.children].slice(0, 5).forEach((k, i) => rise(k, { opacity: 0, transform: "translateY(26px)" }, 760, 180 + i * 60))
        void flyPhoto(stage.current!, card.shown, tallOf(card.photo), card.box, 16, boxOf(to), phone ? 0 : 20, 0).then(() => {
            to.style.opacity = ""
            if (phone) for (const m of marks.current) m?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380 })
        })
        return () => void (to.style.opacity = "")
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
    }, [])

    // The first time, the photos turn a page by themselves, as Andiko's do
    useEffect(() => {
        if (N < 2 || calm() || sessionStorage.getItem("stay-leaf")) return
        let end = 0
        const start = window.setTimeout(() => {
            if (!inSight(hero.current) || rail.current!.scrollLeft > 4 || window.scrollY > 40 || pushed.current) return
            sessionStorage.setItem("stay-leaf", "1")
            setLeaf(true)
            end = window.setTimeout(() => setLeaf(false), 2500)
        }, 1700)
        return () => {
            clearTimeout(start)
            clearTimeout(end)
        }
    }, [N])

    useEffect(() => {
        const onScroll = () => {
            const h = hero.current
            if (!inSight(h)) return
            const tall = h.offsetHeight
            setSolid(window.scrollY > tall - 88)
            if (!calm()) rail.current!.style.transform = window.scrollY > 0 ? `scale(${1 + Math.min(0.12, (window.scrollY / tall) * 0.14)})` : ""
        }
        onScroll()
        window.addEventListener("scroll", onScroll, { passive: true })
        return () => window.removeEventListener("scroll", onScroll)
    }, [])

    // ---------- the photos ----------
    /** the frame on the page the photo page opened from, and folds back into */
    const origin = useRef<{ kind: "rail" } | { kind: "tile" | "fan"; n: number }>({ kind: "rail" })
    const openPhotos = (from: typeof origin.current, start: number) => {
        if (bloom || booking) return
        setLeaf(false)
        origin.current = from
        over()
        setBloom({ start })
    }
    const bloomHero = () => {
        const o = origin.current
        if (o.kind === "rail") {
            const r = boxOf(hero.current!)
            const top = boxOf(sheet.current!).y
            return {
                el: hero.current!,
                round: 0,
                covered: Math.max(0, r.y + r.h - top),
                img: (i: number) => rail.current!.children[i]?.querySelector("img") ?? null,
                marks: marks.current.filter((m): m is HTMLElement => !!m),
            }
        }
        const el = (o.kind === "tile" ? tileEls : fanEls).current[o.n]!
        return { el, round: o.kind === "tile" ? 20 : 18, covered: 0, img: () => el.querySelector("img"), marks: [] }
    }
    const photoHome = (i: number) => {
        const o = origin.current
        if (o.kind === "rail") return void (rail.current!.scrollLeft = i * rail.current!.clientWidth)
        const [now, set] = o.kind === "tile" ? [tiles, setTiles] : [fan, setFan]
        const there = now.indexOf(i)
        if (there >= 0) origin.current = { kind: o.kind, n: there }
        else flushSync(() => set(now.map((p, n) => (n === o.n ? i : p))))
    }

    const share = async () => {
        const url = window.location.origin + window.location.pathname
        if (navigator.share && window.matchMedia("(pointer: coarse)").matches) return void navigator.share({ title: `Velstays ${house.name}`, url }).catch(() => {})
        await navigator.clipboard?.writeText(url).then(() => say("Link copied", true), () => {})
    }

    // ---------- the words ----------
    const reviews = reviewsFor(house.slug)
    const mine = house.slug === "house-23"
    const offers = [
        { icon: CookingPot, label: "Full kitchen" },
        { icon: Wifi, label: "Wi-Fi" },
        mine ? { icon: Laptop, label: "Dedicated workspace" } : { icon: Gamepad2, label: "Game room" },
        { icon: Car, label: "Free parking for 2 cars" },
        { icon: Tv, label: "55-inch smart TV" },
        { icon: Trees, label: "Backyard" },
    ]
    const know = [
        { icon: Clock, title: "Check-in and check-out", text: `Check in from ${CHECK_IN_TIME} and check out by ${CHECKOUT_TIME}.`, href: "/check-in-check-out" },
        { icon: Leaf, title: "A quiet house", text: "No parties, no smoking inside, quiet from 10:00 PM.", href: "/house-rules" },
        { icon: CalendarDays, title: "Free cancellation up to 7 days before", text: "Half comes back up to 3 days before.", href: "/cancellation-policy" },
        { icon: BookOpen, title: "The house guide", text: "The Wi-Fi, the TV, the oven and the rest.", href: "/house-guide" },
    ]
    const word = !bill ? "Choose dates" : clash ? "Change dates" : "Reserve"
    const shownPhoto = photos[inSight(hero.current) ? at : tiles[0]] ?? photos[0]

    return (
        <div className={`${s.tokens} ${stayFonts} ${s.page}`}>
            <div ref={stage} className={s.stage} inert={!!bloom}>
                <div ref={hero} className={s.hero}>
                    <div
                        ref={rail}
                        className={leaf ? `${s.rail} ${s.leaf}` : s.rail}
                        onPointerDown={() => setLeaf(false)}
                        onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
                        onClick={() => openPhotos({ kind: "rail" }, at)}
                    >
                        {photos.map((p, i) => (
                            <figure key={p.src}>
                                <Image src={p.src} alt={p.alt} fill sizes={PHOTO_SIZES} priority={i === 0} loading={i ? "lazy" : undefined} draggable={false} />
                            </figure>
                        ))}
                    </div>
                    <div ref={(el) => void (marks.current[0] = el)} className={s.discs}>
                        <Link href="/" aria-label="Back to the homes">
                            <ArrowLeft size={20} />
                        </Link>
                        <button type="button" onClick={share} aria-label="Share this house">
                            <Share size={19} />
                        </button>
                    </div>
                    <button ref={(el) => void (marks.current[1] = el)} type="button" className={s.count} onClick={() => openPhotos({ kind: "rail" }, at)} aria-label={`See all ${N} photos`}>
                        {at + 1} / {N}
                    </button>
                </div>

                <div className={s.mosaic}>
                    {tiles.slice(0, N).map((p, n) => (
                        <button key={n} ref={(el) => void (tileEls.current[n] = el)} type="button" onClick={() => openPhotos({ kind: "tile", n }, p)} aria-label={`Photo ${p + 1} of ${N}, see them all`}>
                            <Image src={photos[p].src} alt={photos[p].alt} fill sizes={PHOTO_SIZES} loading={n ? "lazy" : "eager"} draggable={false} />
                        </button>
                    ))}
                    <button type="button" className={s.allPhotos} onClick={() => openPhotos({ kind: "tile", n: 0 }, tiles[0])}>
                        See all {N} photos
                    </button>
                </div>

                <div ref={sheet} className={s.sheet}>
                    <h1>{house.name}</h1>
                    <p className={s.sub}>
                        Entire home in Kicukiro, Kigali
                        <br />
                        {house.guests} guests · {house.bedrooms} bedrooms · {house.beds} beds · {house.bathrooms} baths
                    </p>
                    <div className={s.stats}>
                        <div>
                            <b>{house.rating}</b>
                            <span className={s.stars} aria-hidden="true">
                                {[1, 2, 3, 4, 5].map((i) => (
                                    <Star key={i} size={11} fill="currentColor" />
                                ))}
                            </span>
                        </div>
                        <div className={s.mid}>
                            <Laurel />
                            <b>
                                Superhost
                                <br />
                                2+ years
                            </b>
                            <Laurel flip />
                        </div>
                        <a href="#reviews">
                            <b>{house.reviewCount}</b>
                            <span>Reviews</span>
                        </a>
                    </div>

                    <section id="photos" className={s.fanSection}>
                        <h2>Take a look around</h2>
                        <div className={s.fan}>
                            {fan.map(
                                (p, n) =>
                                    photos[p] && (
                                        <button key={n} ref={(el) => void (fanEls.current[n] = el)} type="button" onClick={() => openPhotos({ kind: "fan", n }, p)} aria-label={`See all ${N} photos`}>
                                            <Image src={photos[p].src} alt={photos[p].alt} width={154} height={205} sizes={PHOTO_SIZES} draggable={false} />
                                        </button>
                                    )
                            )}
                        </div>
                        <button type="button" className={s.soft} onClick={() => openPhotos({ kind: "fan", n: 1 }, fan[1])}>
                            See all {N} photos
                        </button>
                    </section>

                    <ul className={s.why}>
                        {house.highlights.map((h) => {
                            const Icon = WHY_ICONS[h.icon]
                            return (
                                <li key={h.title}>
                                    <Icon size={26} strokeWidth={1.6} />
                                    <div>
                                        <b>{h.title}</b>
                                        <p>{h.description}</p>
                                    </div>
                                </li>
                            )
                        })}
                    </ul>

                    <section id="amenities">
                        <h2>What this place offers</h2>
                        <ul className={s.offers}>
                            {offers.map((o) => (
                                <li key={o.label}>
                                    <o.icon size={25} strokeWidth={1.6} />
                                    {o.label}
                                </li>
                            ))}
                        </ul>
                        <button type="button" className={s.soft} onClick={() => setList("amenities")}>
                            Show all {amenityCount(house.slug)} amenities
                        </button>
                    </section>

                    <section id="reviews" className={s.said}>
                        {mine && (
                            <div className={s.fiveStars} aria-hidden="true">
                                {[1, 2, 3, 4, 5].map((n) => (
                                    <Star key={n} size={18} fill="currentColor" />
                                ))}
                            </div>
                        )}
                        <h2>{mine ? `${house.rating} · ${house.reviewCount} reviews` : "What Deborah’s guests say"}</h2>
                        <Voices voices={voicesFor(house.slug)} onRead={setVoice} />
                        {mine ? (
                            <a className={s.airbnb} href={REVIEWS_ON_AIRBNB} target="_blank" rel="noopener noreferrer">
                                Verify our reviews on Airbnb <ArrowUpRight size={18} strokeWidth={2.2} aria-hidden="true" />
                            </a>
                        ) : (
                            // the Airbnb page is House 23's, so this house keeps its list here
                            <button type="button" className={s.soft} onClick={() => setList("reviews")}>
                                Show all reviews
                            </button>
                        )}
                    </section>

                    <section id="location">
                        <h2>Where you’ll be</h2>
                        <p className={s.body}>{house.location}</p>
                        <div className={s.map}>
                            <iframe title={`Map of ${house.name}`} loading="lazy" allowFullScreen referrerPolicy="no-referrer-when-downgrade" src={house.mapEmbed} />
                        </div>
                        <ul className={s.near}>
                            {house.nearbyPlaces.map((p) => {
                                const Icon = NEAR_ICONS[p.icon]
                                const Going = p.type === "walk" ? Footprints : Car
                                return (
                                    <li key={p.name}>
                                        <i>
                                            <Icon size={23} strokeWidth={1.6} />
                                        </i>
                                        <div>
                                            <b>{p.name}</b>
                                            <small>{p.about}</small>
                                        </div>
                                        <span>
                                            <Going size={16} strokeWidth={1.7} />
                                            <em>{p.minutes}</em> min<span className="sr-only"> {p.type}</span>
                                        </span>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>

                    <section>
                        <h2>Meet your host</h2>
                        <div className={s.meet}>
                            <div>
                                <span className={s.face}>
                                    D
                                    <i>
                                        <Medal size={17} />
                                    </i>
                                </span>
                                <strong>Deborah</strong>
                                <small>Superhost</small>
                            </div>
                            <dl>
                                <div>
                                    <dd>{HOST_REVIEWS}</dd>
                                    <dt>Reviews</dt>
                                </div>
                                <div>
                                    <dd>
                                        4.95 <Star size={15} fill="currentColor" />
                                    </dd>
                                    <dt>Rating</dt>
                                </div>
                                <div>
                                    <dd>2+</dd>
                                    <dt>Years hosting</dt>
                                </div>
                            </dl>
                        </div>
                        <p className={`${s.body} ${s.hostWords}`}>
                            “I’m always available by message for any question. For anything urgent you can call me, and a caretaker nearby can help at the house.”
                        </p>
                        <a className={s.soft} href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer">
                            <MessageCircle size={19} /> Message Deborah
                        </a>
                    </section>

                    <section>
                        <h2>Good to know</h2>
                        <ul className={s.know}>
                            {know.map((k) => (
                                <li key={k.href}>
                                    <Link href={k.href}>
                                        <k.icon size={23} strokeWidth={1.6} />
                                        <div>
                                            <b>{k.title}</b>
                                            <p>{k.text}</p>
                                        </div>
                                        <ChevronRight size={20} />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </section>

                    {other && (
                        <section>
                            <h2>Our other home</h2>
                            <Link href={`/house/${other.slug}`} className={s.other}>
                                <Image className={s.tall} src={OTHER_PHOTOS[other.slug].tall} alt="" fill sizes="(min-width: 700px) 700px, 100vw" />
                                <Image className={s.wide} src={OTHER_PHOTOS[other.slug].wide} alt="" fill sizes="700px" />
                                <div>
                                    <strong>{other.name}</strong>
                                    <p>
                                        <Star size={14} fill="currentColor" /> {other.rating} · {other.reviewCount} reviews
                                    </p>
                                    <p>
                                        <b>${prices?.[other.slug]?.pricePerNight ?? other.pricePerNight}</b> a night
                                    </p>
                                </div>
                                <i>
                                    <ArrowRight size={20} strokeWidth={1.8} />
                                </i>
                            </Link>
                        </section>
                    )}
                </div>

                <header className={solid ? `${s.solid} ${s.shown}` : s.solid} inert={!solid}>
                    <Link href="/" className={s.icon} aria-label="Back to the homes">
                        <ArrowLeft size={22} />
                    </Link>
                    <b>{house.name}</b>
                    <button type="button" className={s.icon} onClick={share} aria-label="Share this house">
                        <Share size={20} />
                    </button>
                </header>

                <div id="booking" className={s.barPlace}>
                    <div ref={bar} className={s.bar}>
                        {saving !== null && (
                            <p className={s.strip}>
                                <Sparkles size={16} /> {saving}% less than on Airbnb when you book here
                            </p>
                        )}
                        <div>
                            <button type="button" className={s.when} onClick={() => book(0)} disabled={!today}>
                                <small>{bill ? "Dates" : `$${rates.pricePerNight} a night`}</small>
                                <b>{dates.from && dates.to ? shortSpan(dates.from, dates.to) : "Add dates"}</b>
                            </button>
                            <button type="button" className={s.main} onClick={reserve} disabled={!today}>
                                <Words>{word}</Words>
                                {ready && (
                                    <span className={s.price}>
                                        <Roll>{`$${bill.total}`}</Roll>
                                    </span>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
                {!booking && !bloom && <Toast said={said} />}
            </div>

            {bloom && (
                <PhotoBloom
                    ref={bloomPage}
                    className={`${s.tokens} ${stayFonts}`}
                    name={house.name}
                    photos={photos}
                    start={bloom.start}
                    hero={bloomHero}
                    onHome={photoHome}
                    onShare={share}
                    said={said?.text ?? null}
                    cta="Book this house"
                    onCta={reserve}
                    onClose={(cta) => !cta && stepBack()}
                    onClosed={() => setBloom(null)}
                />
            )}

            {list === "amenities" && (
                <Sheet label="What this place offers" tall onClosed={() => setList(null)}>
                    {amenitiesFor(house.slug).map((c) => (
                        <div key={c.name} className={c.name === NOT_INCLUDED ? `${s.plain} ${s.without}` : s.plain}>
                            <h3>{c.name}</h3>
                            <ul>
                                {c.items.map((i) => (
                                    <li key={i}>{i}</li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </Sheet>
            )}
            {list === "reviews" && (
                <Sheet label="What Deborah’s guests say" tall onClosed={() => setList(null)}>
                    <div className={s.allReviews}>
                        {reviews.map((r) => (
                            <ReviewCard key={r.id} r={r} />
                        ))}
                    </div>
                </Sheet>
            )}
            {voice && (
                <Sheet label={voice.name} onClosed={() => setVoice(null)}>
                    <p className={s.voiceFrom}>
                        {voice.location} · {voice.date}
                    </p>
                    <p className={s.body}>{voice.text}</p>
                </Sheet>
            )}

            {booking && today && (
                <BookingFlow
                    key={outcome ? "sent" : "book"}
                    house={house}
                    photos={photos}
                    photo={shownPhoto}
                    photoOnPage={() => {
                        const el = inSight(hero.current) ? hero.current : tileEls.current[0]
                        const img = inSight(hero.current) ? rail.current!.children[at]?.querySelector("img") : el?.querySelector("img")
                        return el && img?.currentSrc ? { el, round: inSight(hero.current) ? 0 : 20, src: img.currentSrc } : null
                    }}
                    dates={dates}
                    guests={guests}
                    form={form}
                    rates={rates}
                    taken={taken}
                    today={today}
                    step={step}
                    outcome={outcome}
                    elsewhere={elsewhere}
                    closeRef={closeFlow}
                    onDates={setDates}
                    onGuests={setGuests}
                    onForm={setForm}
                    onStep={setStep}
                    onTaken={(nights) => setTaken((t) => new Set([...t, ...nights]))}
                    onOutcome={setOutcome}
                    onAskClose={() => {
                        stepBack()
                        closeFlow.current?.()
                    }}
                    onClosed={() => {
                        setBooking(false)
                        // a stay that was sent is not offered again with the same payment
                        if (outcome) {
                            setOutcome(null)
                            setStep(0)
                            setDates({ from: null, to: null })
                            setForm((f) => ({ ...f, tx: "", requests: "" }))
                        }
                    }}
                    onHome={() => router.push("/")}
                />
            )}
        </div>
    )
}

function ReviewCard({ r }: { r: { name: string; avatar: string; location: string; date: string; text: string } }) {
    return (
        <article className={s.review}>
            <p>{r.text}</p>
            <footer>
                <span aria-hidden="true">{r.avatar}</span>
                <div>
                    <b>{r.name}</b>
                    <small>
                        {r.location} · {r.date}
                    </small>
                </div>
            </footer>
        </article>
    )
}
