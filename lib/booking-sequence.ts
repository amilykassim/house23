// The admin Bookings page's "By calendar" order: bookings by their stay dates,
// and how each stay follows the one before it in the same house.

export interface SequencedBooking {
    id: string
    house: string
    guestName: string
    checkIn: string
    checkOut: string
    status: "pending" | "confirmed" | "cancelled"
}

/** How a stay follows the previous stay in the same house. */
export interface StayLink {
    /** The stay it follows (the one that checks out last before it) */
    previousId: string
    previousGuest: string
    /** Empty nights between the two; 0 is a same-day changeover, negative is nights that overlap */
    gapNights: number
}

const DAY_MS = 24 * 60 * 60 * 1000
const toUtc = (key: string) => Date.parse(`${key}T00:00:00Z`)
const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS)

/** By check-in, then house, check-out and id, so the order is stable. */
export function compareByStay(a: SequencedBooking, b: SequencedBooking): number {
    return (
        a.checkIn.localeCompare(b.checkIn) ||
        a.house.localeCompare(b.house) ||
        a.checkOut.localeCompare(b.checkOut) ||
        a.id.localeCompare(b.id)
    )
}

/**
 * For every pending or confirmed booking, the stay it follows in its house.
 * Worked out over all `bookings` (not a filtered list), so a link names the
 * real previous stay even when that one is hidden by a filter. Cancelled
 * bookings hold no nights: they get no link and are never a previous stay.
 */
export function stayLinks(bookings: SequencedBooking[]): Map<string, StayLink> {
    const links = new Map<string, StayLink>()
    // Per house, the active stay that checks out last so far
    const latest = new Map<string, SequencedBooking>()
    for (const b of bookings.filter((x) => x.status !== "cancelled").sort(compareByStay)) {
        const prev = latest.get(b.house)
        if (prev) links.set(b.id, { previousId: prev.id, previousGuest: prev.guestName, gapNights: daysBetween(prev.checkOut, b.checkIn) })
        if (!prev || b.checkOut > prev.checkOut) latest.set(b.house, b)
    }
    return links
}

/** Index of the first stay in `sorted` that has not ended by `today` (sorted.length if none). */
export function firstCurrentIndex(sorted: Pick<SequencedBooking, "checkOut">[], today: string): number {
    const i = sorted.findIndex((b) => b.checkOut > today)
    return i === -1 ? sorted.length : i
}
