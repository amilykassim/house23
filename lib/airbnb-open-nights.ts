// Nights we sold that are still open on Airbnb, and whether Airbnb is reading
// our calendar link at all. Plain data in, plain data out, so it can be tested
// without a browser.
//
// Why a booking needs proof: Airbnb closes the nights of our calendar link,
// but a host can open them again by hand on Airbnb, and Airbnb's own link never
// lists the nights it closed because of ours. The only nights Airbnb's link
// shows are its reservations ("Reserved") and nights closed by hand on Airbnb
// ("Airbnb (Not available)"). So a night of ours counts as closed on Airbnb
// only when Airbnb's link shows it; any other night may be open there, so the
// host looks on Airbnb and ticks the booking as checked.

import { stayNights } from "./date-ranges"

export interface OpenCheckBooking {
    house: string
    checkIn: string
    checkOut: string
    status: string
}

/** A house's Airbnb calendar as last read. `linked: false`: the house has no Airbnb link. */
export interface AirbnbRead {
    dates: Iterable<string>
    linked?: boolean
}

/**
 * The nights of a booking, from today on, that Airbnb's link doesn't show as
 * taken. Only confirmed bookings hold nights, so only they are checked.
 * Nothing is reported when Airbnb hasn't been read (`null`) or the house has
 * no Airbnb link: then nothing is known.
 */
export function openOnAirbnb(booking: OpenCheckBooking, airbnb: AirbnbRead | null | undefined, today: string): string[] {
    if (booking.status !== "confirmed") return []
    if (!airbnb || airbnb.linked === false) return []
    const taken = new Set(airbnb.dates)
    return stayNights(booking.checkIn, booking.checkOut).filter((n) => n >= today && !taken.has(n))
}

/** The booking's nights from today on. */
export function upcomingNightsOf(booking: OpenCheckBooking, today: string): string[] {
    return stayNights(booking.checkIn, booking.checkOut).filter((n) => n >= today)
}

// --- "Checked on Airbnb": the host's tick, per booking ---
//
// Since Airbnb's link can't show the nights it closed because of ours, the
// host looks on Airbnb and ticks the booking. The tick keeps the dates it was
// given for ("checkIn:checkOut"): when the booking moves, it asks again.

/** Ticks of one house: booking id to the dates ticked, "checkIn:checkOut". */
export type CheckedMap = Record<string, string>

export const checkedKey = (b: { checkIn: string; checkOut: string }) => `${b.checkIn}:${b.checkOut}`

/** A stored value as a CheckedMap; anything malformed is dropped. */
export function readChecked(value: unknown): CheckedMap {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    const out: CheckedMap = {}
    for (const [id, key] of Object.entries(value as Record<string, unknown>)) {
        if (typeof key === "string" && /^\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/.test(key)) out[id] = key
    }
    return out
}

/** The map with a booking ticked for these dates (`key`), or its tick taken away (`null`). */
export function withChecked(map: CheckedMap, bookingId: string, key: string | null): CheckedMap {
    const next = { ...map }
    if (key === null) delete next[bookingId]
    else next[bookingId] = key
    return next
}

/**
 * Whether a booking asks to be checked on Airbnb: confirmed, with nights from
 * today on, its house's Airbnb link read, some of those nights not shown on
 * Airbnb (nights Airbnb shows are proof enough), and no tick for its current
 * dates. Unknown (Airbnb not read yet, no Airbnb link): it doesn't ask.
 */
export function needsAirbnbCheck(booking: OpenCheckBooking & { id: string }, airbnb: AirbnbRead | null | undefined, checked: CheckedMap, today: string): boolean {
    if (openOnAirbnb(booking, airbnb, today).length === 0) return false
    return checked[booking.id] !== checkedKey(booking)
}

/** One download of our calendar link, as recorded by the link itself. */
export interface FeedReadLike {
    at: string
    userAgent: string
}

/** Airbnb reads the link about every hour; this long without a read is worth a warning. */
export const FEED_SILENCE_HOURS = 4

/**
 * How long Airbnb has gone without reading a house's calendar link, when that
 * is too long. Null when all is well or nothing is known (the reads couldn't
 * be loaded). `hours: null`: no read by Airbnb is among those kept.
 */
export function feedSilence(reads: FeedReadLike[] | null | undefined, now: number, limitHours = FEED_SILENCE_HOURS): { hours: number | null } | null {
    if (!reads) return null
    const times = reads.filter((r) => /airbnb/i.test(r.userAgent)).map((r) => Date.parse(r.at)).filter((t) => !Number.isNaN(t))
    if (times.length === 0) return { hours: null }
    const hours = Math.floor((now - Math.max(...times)) / 3_600_000)
    return hours >= limitHours ? { hours } : null
}

/** "Airbnb hasn't read your calendar for 7 hours" (or days, past two days). */
export function silenceTitle(s: { hours: number | null }): string {
    if (s.hours === null) return "Airbnb hasn't read your calendar lately"
    if (s.hours >= 48) return `Airbnb hasn't read your calendar for ${Math.floor(s.hours / 24)} days`
    return `Airbnb hasn't read your calendar for ${s.hours} hours`
}
