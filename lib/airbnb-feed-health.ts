// Whether Airbnb is reading our calendar link: the "Airbnb hasn't read your
// calendar" warning on the admin Calendar. Plain data in, plain data out, so it
// can be tested without a browser.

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

/** A booking as far as Airbnb's calendar cares: which nights it holds. */
export interface HeldStay {
    status: string
    checkIn: string
    checkOut: string
}

// The nights from today on that a booking closes on Airbnb (through our
// calendar link): only a confirmed booking blocks nights.
function heldFromToday(stay: HeldStay | null | undefined, today: string): string {
    if (!stay || stay.status !== "confirmed" || stay.checkOut <= today) return ""
    return `${stay.checkIn < today ? today : stay.checkIn}|${stay.checkOut}`
}

/**
 * Whether a change to a booking opens or closes nights on Airbnb, so it is
 * worth asking the host to sync there now. `before` null: the booking was just
 * added; `after` null: it was deleted. Past nights don't count.
 */
export function changesAirbnbNights(before: HeldStay | null | undefined, after: HeldStay | null | undefined, today: string): boolean {
    return heldFromToday(before, today) !== heldFromToday(after, today)
}
