// The admin Calendar's month grid, worked out from plain data so it can be
// tested without a browser: which stays to draw, the lanes they stack in,
// the bars of each week, double-booked nights, and the "Coming up" list.
//
// Dates are "yyyy-MM-dd". A stay holds the nights [checkIn, checkOut): the
// checkout day is not one of its nights.

import { stayNights, upcomingBlockedRuns, type BlockedRun } from "./date-ranges"

const DAY_MS = 24 * 60 * 60 * 1000
const toUtc = (key: string) => Date.parse(`${key}T00:00:00Z`)
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const addDays = (key: string, n: number) => fromUtc(toUtc(key) + n * DAY_MS)
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS)

/** A booking as the calendar needs it. */
export interface CalendarBooking {
    id: string
    house: string
    guestName: string
    guests?: number
    checkIn: string
    checkOut: string
    status: string
}

/** One event of a house's Airbnb calendar link: dates and a summary only. */
export interface AirbnbEvent {
    start: string
    /** Exclusive, like a checkout day */
    end: string
    summary: string
}

/**
 * website: a booking (confirmed or pending). reserved: an Airbnb guest.
 * closed: nights closed on Airbnb, no guest.
 */
export type StayKind = "website" | "reserved" | "closed"

export interface CalendarStay {
    /** The booking id, or "airbnb:<house>:<start>:<end>" */
    id: string
    house: string
    kind: StayKind
    checkIn: string
    checkOut: string
    /** Website stays: "confirmed" or "pending". Airbnb: "reserved" or "closed". */
    status: string
    guestName: string | null
    guests: number | null
}

/** "Airbnb (Not available)" closes nights; anything else ("Reserved") is a guest. */
export function airbnbKind(summary: string): "reserved" | "closed" {
    return /not available/i.test(summary) ? "closed" : "reserved"
}

/**
 * Every stay to draw for these houses. Cancelled bookings are left out.
 * An Airbnb "Not available" event whose nights are all blocked here already
 * (our own export link, sent back by Airbnb) is left out too, so a website
 * stay doesn't get a grey twin; one with any night we didn't block stays.
 */
export function buildStays(args: {
    bookings: CalendarBooking[]
    airbnb: Record<string, AirbnbEvent[]>
    blocked: Record<string, Iterable<string>>
    houses: string[]
}): CalendarStay[] {
    const stays: CalendarStay[] = []
    for (const b of args.bookings) {
        if (!args.houses.includes(b.house)) continue
        if (b.status !== "confirmed" && b.status !== "pending") continue
        if (!(b.checkOut > b.checkIn)) continue
        stays.push({
            id: b.id,
            house: b.house,
            kind: "website",
            checkIn: b.checkIn,
            checkOut: b.checkOut,
            status: b.status,
            guestName: b.guestName,
            guests: typeof b.guests === "number" ? b.guests : null,
        })
    }
    for (const house of args.houses) {
        const blocked = new Set(args.blocked[house] ?? [])
        const seen = new Set<string>()
        for (const e of args.airbnb[house] ?? []) {
            if (!(e.end > e.start)) continue
            const kind = airbnbKind(e.summary)
            const id = `airbnb:${house}:${e.start}:${e.end}`
            if (seen.has(id)) continue
            seen.add(id)
            if (kind === "closed" && stayNights(e.start, e.end).every((n) => blocked.has(n))) continue
            stays.push({ id, house, kind, checkIn: e.start, checkOut: e.end, status: kind, guestName: null, guests: null })
        }
    }
    return stays.sort(compareStays)
}

export function compareStays(a: CalendarStay, b: CalendarStay): number {
    if (a.checkIn !== b.checkIn) return a.checkIn < b.checkIn ? -1 : 1
    if (a.checkOut !== b.checkOut) return a.checkOut < b.checkOut ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Whether a stay means a guest is there. Closed nights have no guest. */
export const hasGuest = (s: CalendarStay) => s.kind !== "closed"

/**
 * What a double booking is made of: website bookings, confirmed or pending.
 * Airbnb stays never count: a guest who booked on Airbnb is often also
 * entered here by hand, so an Airbnb "Reserved" stay on the same nights is
 * the same guest, not a second one.
 */
export const countsForDoubleBooking = (s: CalendarStay) => s.kind === "website"

/** Whether a stay keeps the nights from other guests: confirmed bookings and Airbnb. Pending bookings don't. */
export const holdsNights = (s: CalendarStay) => s.kind !== "website" || s.status === "confirmed"

/**
 * The lane of each stay within its house, so stays that overlap don't cover
 * each other. A stay takes the first lane free by its check-in; a same-day
 * changeover shares the lane.
 */
export function assignLanes(stays: CalendarStay[]): Map<string, number> {
    const lanes = new Map<string, number>()
    const byHouse = new Map<string, CalendarStay[]>()
    for (const s of stays) byHouse.set(s.house, [...(byHouse.get(s.house) ?? []), s])
    for (const list of Array.from(byHouse.values())) {
        const ends: string[] = []
        for (const s of [...list].sort(compareStays)) {
            let k = ends.findIndex((end) => end <= s.checkIn)
            if (k < 0) {
                k = ends.length
                ends.push(s.checkOut)
            }
            ends[k] = s.checkOut
            lanes.set(s.id, k)
        }
    }
    return lanes
}

export interface DoubleBooking {
    house: string
    first: CalendarStay
    second: CalendarStay
    /** First shared night */
    from: string
    /** The day after the last shared night */
    to: string
    nights: number
}

/** Pairs of website bookings that share a night in the same house. */
export function doubleBookings(stays: CalendarStay[]): DoubleBooking[] {
    const out: DoubleBooking[] = []
    const guests = stays.filter(countsForDoubleBooking).sort(compareStays)
    for (let i = 0; i < guests.length; i++) {
        for (let j = i + 1; j < guests.length; j++) {
            const a = guests[i]
            const b = guests[j]
            if (a.house !== b.house) continue
            const from = a.checkIn > b.checkIn ? a.checkIn : b.checkIn
            const to = a.checkOut < b.checkOut ? a.checkOut : b.checkOut
            if (from < to) out.push({ house: a.house, first: a, second: b, from, to, nights: daysBetween(from, to) })
        }
    }
    return out
}

/** How many website bookings each night has in a house, for nights with two or more. */
export function clashNights(stays: CalendarStay[], house: string): Map<string, number> {
    const count = new Map<string, number>()
    for (const s of stays) {
        if (s.house !== house || !countsForDoubleBooking(s)) continue
        for (const n of stayNights(s.checkIn, s.checkOut)) count.set(n, (count.get(n) ?? 0) + 1)
    }
    return new Map(Array.from(count).filter(([, c]) => c > 1))
}

/** The weeks (Sunday first) that show `month` ("yyyy-MM"). */
export function monthWeeks(month: string): { day: string; inMonth: boolean }[][] {
    const first = `${month}-01`
    const start = addDays(first, -new Date(toUtc(first)).getUTCDay())
    const nextMonth = fromUtc(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))
    const weeks: { day: string; inMonth: boolean }[][] = []
    for (let w = start; w < nextMonth; w = addDays(w, 7)) {
        weeks.push(Array.from({ length: 7 }, (_, i) => {
            const day = addDays(w, i)
            return { day, inMonth: day.slice(0, 7) === month }
        }))
    }
    return weeks
}

export interface WeekBar {
    stay: CalendarStay
    /** Row within the week, 0 first */
    slot: number
    /** Left edge and width, in days from the week's Sunday (0 to 7) */
    left: number
    width: number
    roundLeft: boolean
    roundRight: boolean
    /** Set when the stay runs past the month: its checkout day */
    continuesTo: string | null
}

/**
 * The bars of one week. A bar runs from the middle of the check-in day to the
 * middle of the checkout day. It stops square where the week or the month
 * ends; past the month's end it also says where it continues to.
 * `houseOrder` puts one house's lanes above the other's.
 */
export function weekBars(args: {
    week: { day: string; inMonth: boolean }[]
    month: string
    stays: CalendarStay[]
    lanes: Map<string, number>
    houseOrder: string[]
}): { bars: WeekBar[]; slots: number } {
    const sunday = args.week[0].day
    const pos = (key: string) => daysBetween(sunday, key)
    const monthFirst = `${args.month}-01`
    const monthEnd = fromUtc(Date.UTC(Number(args.month.slice(0, 4)), Number(args.month.slice(5, 7)), 1))
    // Where the month's days begin and end in this week, in days from Sunday
    const lo = Math.max(0, pos(monthFirst))
    const hi = Math.min(7, pos(monthEnd))
    const placed: Omit<WeekBar, "slot">[] = []
    for (const stay of args.stays) {
        const p0 = pos(stay.checkIn) + 0.5
        const p1 = pos(stay.checkOut) + 0.5
        const a = Math.max(p0, lo)
        const b = Math.min(p1, hi)
        if (!(b > a)) continue
        placed.push({
            stay,
            left: a,
            width: b - a,
            roundLeft: p0 >= lo,
            roundRight: p1 <= hi,
            continuesTo: stay.checkOut >= monthEnd && b === hi && hi === pos(monthEnd) ? stay.checkOut : null,
        })
    }
    const key = (s: CalendarStay) => Math.max(0, args.houseOrder.indexOf(s.house)) * 1000 + (args.lanes.get(s.id) ?? 0)
    const keys = Array.from(new Set(placed.map((p) => key(p.stay)))).sort((x, y) => x - y)
    return { bars: placed.map((p) => ({ ...p, slot: keys.indexOf(key(p.stay)) })), slots: keys.length }
}

export interface ComingUpRow {
    kind: "stay" | "blocked"
    house: string
    /** First night shown: today for a stay or run already under way */
    start: string
    /** Day after the last night */
    end: string
    /** Nights from `start` on */
    nights: number
    /** Under way today */
    now: boolean
    stay: CalendarStay | null
    run: BlockedRun | null
}

/**
 * From today on: confirmed bookings, Airbnb stays and runs blocked by hand,
 * earliest first. Nights a confirmed booking holds are its stay's row, not a
 * blocked run. Pending bookings are left out: they don't hold nights.
 */
export function comingUp(args: { stays: CalendarStay[]; blocked: Record<string, Iterable<string>>; houses: string[]; today: string }): ComingUpRow[] {
    const rows: ComingUpRow[] = []
    for (const house of args.houses) {
        const owner = new Map<string, string>()
        for (const s of args.stays) {
            if (s.house !== house || !holdsNights(s)) continue
            if (s.checkOut > args.today) {
                const start = s.checkIn > args.today ? s.checkIn : args.today
                rows.push({ kind: "stay", house, start, end: s.checkOut, nights: daysBetween(start, s.checkOut), now: s.checkIn <= args.today, stay: s, run: null })
            }
            if (s.kind === "website") for (const n of stayNights(s.checkIn, s.checkOut)) owner.set(n, s.id)
        }
        for (const run of upcomingBlockedRuns(args.blocked[house] ?? [], args.today, (night) => owner.get(night) ?? null)) {
            if (run.owner !== null) continue
            rows.push({ kind: "blocked", house, start: run.start, end: addDays(run.end, 1), nights: run.days, now: run.start <= args.today, stay: null, run })
        }
    }
    return rows.sort((x, y) => (x.start !== y.start ? (x.start < y.start ? -1 : 1) : args.houses.indexOf(x.house) - args.houses.indexOf(y.house)))
}

/** "Now", "Tomorrow" or "in N days", for a row starting on `start`. */
export function whenText(start: string, today: string): string {
    const until = daysBetween(today, start)
    if (until <= 0) return "Now"
    if (until === 1) return "Tomorrow"
    return `in ${until} days`
}

/** The stay with a guest that ends last on or before `stay` begins, in the same house. */
export function previousStay(stay: CalendarStay, stays: CalendarStay[]): CalendarStay | null {
    let best: CalendarStay | null = null
    for (const s of stays) {
        if (s.id === stay.id || s.house !== stay.house || !hasGuest(s) || !holdsNights(s)) continue
        if (s.checkOut > stay.checkIn) continue
        if (!best || s.checkOut > best.checkOut) best = s
    }
    return best
}

/** The stay to show first: one under way today, else the next to arrive, else the latest. */
export function defaultStay(stays: CalendarStay[], today: string): CalendarStay | null {
    const shown = stays.filter((s) => s.kind !== "closed")
    return (
        shown.find((s) => s.checkIn <= today && s.checkOut > today) ??
        shown.find((s) => s.checkIn > today) ??
        shown[shown.length - 1] ??
        null
    )
}

/** Nights of `month` a house can't sell: blocked here (bookings included) or taken on Airbnb. */
export function nightsTaken(month: string, blocked: Iterable<string>, airbnbDates: Iterable<string>): number {
    const taken = new Set<string>()
    for (const d of Array.from(blocked).concat(Array.from(airbnbDates))) if (d.slice(0, 7) === month) taken.add(d)
    return taken.size
}

export const daysInMonth = (month: string) =>
    daysBetween(`${month}-01`, fromUtc(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)))

/** The nights picked in Block dates mode, split by what pressing each button would do. */
export function splitPicked(picked: Iterable<string>, blocked: ReadonlySet<string>): { toBlock: string[]; toUnblock: string[] } {
    const days = Array.from(new Set(picked)).sort()
    return { toBlock: days.filter((d) => !blocked.has(d)), toUnblock: days.filter((d) => blocked.has(d)) }
}

/**
 * Whether a night can be picked in Block dates mode: in the month shown, not
 * past, not taken on Airbnb, and not held by a confirmed booking (its nights
 * move with the booking, from the booking itself).
 */
export function isPickable(day: string, args: { month: string; today: string; airbnbDates: ReadonlySet<string>; heldByBooking: ReadonlySet<string> }): boolean {
    return day.slice(0, 7) === args.month && day >= args.today && !args.airbnbDates.has(day) && !args.heldByBooking.has(day)
}

/** Nights of confirmed bookings in a house. */
export function bookedNights(stays: CalendarStay[], house: string): Set<string> {
    const nights = new Set<string>()
    for (const s of stays) if (s.house === house && s.kind === "website" && s.status === "confirmed") stayNights(s.checkIn, s.checkOut).forEach((n) => nights.add(n))
    return nights
}

/** Hand-blocked nights of a month, from today on, that are not a confirmed booking's: what "Select all blocked" picks. */
export function blockedByHandInMonth(month: string, today: string, blocked: Iterable<string>, held: ReadonlySet<string>): string[] {
    return Array.from(new Set(blocked)).filter((d) => d.slice(0, 7) === month && d >= today && !held.has(d)).sort()
}
