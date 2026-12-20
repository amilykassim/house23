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
