// Recording a booking by hand from the Calendar: which nights it cannot take,
// and the check that its nights reached the feed Airbnb reads.

import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns"

const key = (d: Date) => format(d, "yyyy-MM-dd")

/** The night after `day` ("yyyy-MM-dd"). */
export const nextDay = (day: string) => key(addDays(parseISO(day), 1))

/**
 * Nights a booking added by hand cannot take in a house: the same ones
 * POST /api/bookings refuses. Every night of a booking that is not cancelled
 * (pending ones too), and nights blocked by hand from today on. Airbnb nights
 * are not in it: recording an Airbnb or WhatsApp stay is what this is for.
 */
export function takenForNewBooking(args: {
    house: string
    bookings: { house: string; checkIn: string; checkOut: string; status: string }[]
    blocked: Iterable<string>
    today: string
}): Set<string> {
    const taken = new Set<string>()
    for (const d of args.blocked) if (d >= args.today) taken.add(d)
    for (const b of args.bookings) {
        if (b.house !== args.house || b.status === "cancelled") continue
        const nights = differenceInCalendarDays(parseISO(b.checkOut), parseISO(b.checkIn))
        for (let i = 0; i < nights; i++) taken.add(key(addDays(parseISO(b.checkIn), i)))
    }
    return taken
}

/** Every night covered by the events of an iCal feed (DTEND is exclusive). */
export function nightsInICal(ical: string): Set<string> {
    const nights = new Set<string>()
    const toKey = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
    for (const block of ical.split("BEGIN:VEVENT").slice(1)) {
        const start = block.match(/DTSTART[^:]*:(\d{8})/)
        const end = block.match(/DTEND[^:]*:(\d{8})/)
        if (!start || !end) continue
        const first = parseISO(toKey(start[1]))
        const count = differenceInCalendarDays(parseISO(toKey(end[1])), first)
        for (let i = 0; i < count; i++) nights.add(key(addDays(first, i)))
    }
    return nights
}
