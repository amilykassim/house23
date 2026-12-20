// Nights we sold that are still open on Airbnb, and whether Airbnb is reading
// our calendar link at all. Plain data in, plain data out, so it can be tested
// without a browser.
//
// Why a booking needs proof: Airbnb closes the nights of our calendar link,
// but a host can open them again by hand on Airbnb, and Airbnb's own link never
// lists the nights it closed because of ours. The only nights Airbnb's link
// shows are its reservations ("Reserved") and nights closed by hand on Airbnb
// ("Airbnb (Not available)"). So a night of ours counts as closed on Airbnb
// only when Airbnb's link shows it; any other night may be open there.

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

/** The booking's nights still to come: what "1 of 2 nights" counts against. */
export function upcomingNights(booking: OpenCheckBooking, today: string): number {
    return stayNights(booking.checkIn, booking.checkOut).filter((n) => n >= today).length
}

/** "1 of 2 nights is open on Airbnb", "Both nights are open on Airbnb", ... */
export function openTitle(open: number, upcoming: number): string {
    if (open >= upcoming) {
        if (upcoming === 1) return "This night is open on Airbnb"
        if (upcoming === 2) return "Both nights are open on Airbnb"
        return `All ${upcoming} nights are open on Airbnb`
    }
    return `${open} of ${upcoming} nights ${open === 1 ? "is" : "are"} open on Airbnb`
}

/** Consecutive nights as runs: first night and last night (not the checkout day). */
export function nightRuns(nights: string[]): { first: string; last: string }[] {
    const runs: { first: string; last: string }[] = []
    for (const n of [...nights].sort()) {
        const run = runs[runs.length - 1]
        if (run && stayNights(run.last, n).length === 1) run.last = n
        else runs.push({ first: n, last: n })
    }
    return runs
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
