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
    /** Airbnb stays: the event's own dates as "start:end", also when a closed event is drawn in pieces */
    eventKey?: string
    /** Website stays merged with an Airbnb reservation: that event's "start:end" */
    linkedEvent?: string
}

/** How an Airbnb event is named in links and dismissals: its dates, "start:end". */
export const eventKey = (start: string, end: string) => `${start}:${end}`

/** "Airbnb (Not available)" closes nights; anything else ("Reserved") is a guest. */
export function airbnbKind(summary: string): "reserved" | "closed" {
    return /not available/i.test(summary) ? "closed" : "reserved"
}

/**
 * Every stay to draw for these houses. Cancelled bookings are left out.
 *
 * An Airbnb "Not available" event is drawn only on its nights that are open
 * here: nights blocked here or held by a confirmed booking are left out (our
 * own export link, sent back by Airbnb), so a stay never gets a grey twin.
 * What is left may be one piece or several; an event with nothing left is
 * not drawn.
 *
 * An Airbnb "Reserved" event merged with a booking (`links`: event key to
 * booking id, per house) is not drawn: the booking stands for it and carries
 * `linkedEvent`. A link to a booking that is not drawn (cancelled, deleted,
 * another house) is ignored, so the event shows again.
 */
export function buildStays(args: {
    bookings: CalendarBooking[]
    airbnb: Record<string, AirbnbEvent[]>
    blocked: Record<string, Iterable<string>>
    houses: string[]
    links?: Record<string, Record<string, string>>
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
        // Nights already ours: blocked here, or held by a confirmed booking
        const ours = new Set(args.blocked[house] ?? [])
        for (const s of stays) if (s.house === house && s.kind === "website" && s.status === "confirmed") stayNights(s.checkIn, s.checkOut).forEach((n) => ours.add(n))
        const houseLinks = args.links?.[house] ?? {}
        const seen = new Set<string>()
        for (const e of args.airbnb[house] ?? []) {
            if (!(e.end > e.start)) continue
            const kind = airbnbKind(e.summary)
            const key = eventKey(e.start, e.end)
            if (seen.has(key)) continue
            seen.add(key)
            if (kind === "reserved") {
                const linked = houseLinks[key] ? stays.find((s) => s.id === houseLinks[key] && s.house === house && s.kind === "website") : undefined
                if (linked) {
                    linked.linkedEvent = key
                    continue
                }
                stays.push({ id: `airbnb:${house}:${e.start}:${e.end}`, house, kind, checkIn: e.start, checkOut: e.end, status: kind, guestName: null, guests: null, eventKey: key })
                continue
            }
            for (const [start, end] of openRuns(stayNights(e.start, e.end), ours)) {
                const id = `airbnb:${house}:${start}:${end}`
                if (stays.some((s) => s.id === id)) continue
                stays.push({ id, house, kind, checkIn: start, checkOut: end, status: kind, guestName: null, guests: null, eventKey: key })
            }
        }
    }
    return stays.sort(compareStays)
}

/** Runs of consecutive nights not in `taken`, as [first night, day after the last]. */
function openRuns(nights: string[], taken: ReadonlySet<string>): [string, string][] {
    const runs: [string, string][] = []
    for (const n of nights) {
        if (taken.has(n)) continue
        const last = runs[runs.length - 1]
        if (last && last[1] === n) last[1] = addDays(n, 1)
        else runs.push([n, addDays(n, 1)])
    }
    return runs
}

export function compareStays(a: CalendarStay, b: CalendarStay): number {
    if (a.checkIn !== b.checkIn) return a.checkIn < b.checkIn ? -1 : 1
    if (a.checkOut !== b.checkOut) return a.checkOut < b.checkOut ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Whether a stay means a guest is there. Closed nights have no guest. */
export const hasGuest = (s: CalendarStay) => s.kind !== "closed"

/**
 * What a double booking is made of: website bookings (confirmed or pending)
 * and Airbnb "Reserved" stays not merged with a booking. "Not available"
 * nights never count: nobody is staying. Two Airbnb stays together don't
 * count either (see doubleBookings).
 */
export const countsForDoubleBooking = (s: CalendarStay) => s.kind === "website" || s.kind === "reserved"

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

/**
 * Pairs of stays that share a night in the same house: two website bookings,
 * or a website booking and an Airbnb reservation not merged with it.
 */
export function doubleBookings(stays: CalendarStay[]): DoubleBooking[] {
    const out: DoubleBooking[] = []
    const guests = stays.filter(countsForDoubleBooking).sort(compareStays)
    for (let i = 0; i < guests.length; i++) {
        for (let j = i + 1; j < guests.length; j++) {
            const a = guests[i]
            const b = guests[j]
            if (a.house !== b.house) continue
            // Airbnb doesn't sell a night twice; two of its events together are not ours to resolve
            if (a.kind === "reserved" && b.kind === "reserved") continue
            const from = a.checkIn > b.checkIn ? a.checkIn : b.checkIn
            const to = a.checkOut < b.checkOut ? a.checkOut : b.checkOut
            if (from < to) out.push({ house: a.house, first: a, second: b, from, to, nights: daysBetween(from, to) })
        }
    }
    return out
}

/** How many stays each double-booked night of a house has, for nights with two or more. */
export function clashNights(stays: CalendarStay[], house: string): Map<string, number> {
    const who = new Map<string, Set<string>>()
    for (const c of doubleBookings(stays)) {
        if (c.house !== house) continue
        for (const n of stayNights(c.from, c.to)) who.set(n, new Set([...Array.from(who.get(n) ?? []), c.first.id, c.second.id]))
    }
    return new Map(Array.from(who).map(([n, ids]) => [n, ids.size]))
}

/** A double booking that is a website booking and an Airbnb reservation: one the merge card can resolve. */
export function mergePair(c: DoubleBooking): { booking: CalendarStay; event: CalendarStay } | null {
    if (c.first.kind === "website" && c.second.kind === "reserved") return { booking: c.first, event: c.second }
    if (c.first.kind === "reserved" && c.second.kind === "website") return { booking: c.second, event: c.first }
    return null
}

/**
 * Whether a "Not available" piece needs a look: nights closed on Airbnb that
 * the website still sells (every piece drawn is such nights), from today on,
 * unless the event was left open on purpose (`dismissed` event keys).
 */
export function needsLook(stay: CalendarStay, today: string, dismissed: ReadonlySet<string>): boolean {
    return stay.kind === "closed" && stay.checkOut > today && !pastBookingWindow(stay, today) && !dismissed.has(stay.eventKey ?? eventKey(stay.checkIn, stay.checkOut))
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
/** A "Not available" stretch running this many days or more past today is Airbnb's booking window, not a stay. */
export const BOOKING_WINDOW_DAYS = 365

/**
 * Airbnb closes every night past the host's booking window (often 9 to 12
 * months ahead) as one "Not available" event running to the end of its feed,
 * about two years out. Nobody booked those nights: they are left out of
 * Coming up and never asked about. Judged on the event's own end, so every
 * piece of that stretch counts, even when our nights split it.
 */
export function pastBookingWindow(stay: CalendarStay, today: string): boolean {
    if (stay.kind !== "closed") return false
    const end = stay.eventKey?.split(":")[1] || stay.checkOut
    return daysBetween(today, end) >= BOOKING_WINDOW_DAYS
}

export function comingUp(args: { stays: CalendarStay[]; blocked: Record<string, Iterable<string>>; houses: string[]; today: string }): ComingUpRow[] {
    const rows: ComingUpRow[] = []
    for (const house of args.houses) {
        const owner = new Map<string, string>()
        for (const s of args.stays) {
            if (s.house !== house || !holdsNights(s) || pastBookingWindow(s, args.today)) continue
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

/**
 * Nights of `month` a house can't sell: blocked, taken on Airbnb, or held by a
 * confirmed booking. The booking's own nights count even when a blocked-dates
 * row for them has gone missing, so the count always agrees with the bars.
 */
export function takenNightsOf(month: string, blocked: Iterable<string>, airbnbDates: Iterable<string>, held: Iterable<string> = []): Set<string> {
    const taken = new Set<string>()
    for (const d of Array.from(blocked).concat(Array.from(airbnbDates), Array.from(held))) if (d.slice(0, 7) === month) taken.add(d)
    return taken
}

/**
 * One night of the month grid across the houses shown. Taken: every house
 * counts it taken (the line through a past day). Free: no house has it taken
 * or a stay drawn on it (a pending booking is not taken, but not free either).
 */
export function nightState(day: string, houses: string[], takenOf: Record<string, ReadonlySet<string>>, stays: CalendarStay[]): { taken: boolean; free: boolean } {
    const drawn = (h: string) => stays.some((s) => s.house === h && s.checkIn <= day && s.checkOut > day)
    return {
        taken: houses.every((h) => takenOf[h]?.has(day) ?? false),
        free: houses.every((h) => !(takenOf[h]?.has(day) ?? false) && !drawn(h)),
    }
}

export function nightsTaken(month: string, blocked: Iterable<string>, airbnbDates: Iterable<string>, held: Iterable<string> = []): number {
    return takenNightsOf(month, blocked, airbnbDates, held).size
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
