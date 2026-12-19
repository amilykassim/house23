import { stayNights } from "@/lib/date-ranges"

// Moving an existing booking to other dates from the admin Bookings page
// (PATCH /api/bookings with checkIn and checkOut). Kept apart from the route
// so the rules can be tested without a database.

export interface StayBooking {
    id: string
    house: string
    checkIn: string
    checkOut: string
    status: "pending" | "confirmed" | "cancelled"
    freeNights?: number
}

export type StayChangePlan =
    | { ok: false; status: number; error: string; unavailableDates?: string[] }
    | {
        ok: true
        nights: number
        freeNights: number
        /** Nights to block on the calendar (confirmed bookings only) */
        block: string[]
        /** Nights to give back to the calendar (confirmed bookings only) */
        unblock: string[]
    }

/** A real calendar day written yyyy-MM-dd (not 2026-02-30). */
export function isCalendarDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const time = Date.parse(`${value}T00:00:00Z`)
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}

/**
 * The nights `booking` cannot be moved onto: every night of the house's other
 * bookings that are confirmed or pending, and, from `today` on, every blocked
 * night except the booking's own (a confirmed booking blocks its own nights).
 * Shared by the server check and the admin calendar that crosses them out.
 */
export function takenNightsForMove(args: {
    booking: Pick<StayBooking, "id" | "checkIn" | "checkOut" | "status">
    houseBookings: Pick<StayBooking, "id" | "checkIn" | "checkOut" | "status">[]
    blocked: Iterable<string>
    today: string
}): Set<string> {
    const { booking, today } = args
    const taken = new Set<string>()
    for (const other of args.houseBookings) {
        if (other.id === booking.id || other.status === "cancelled") continue
        for (const night of stayNights(other.checkIn, other.checkOut)) taken.add(night)
    }
    const own = new Set(booking.status === "confirmed" ? stayNights(booking.checkIn, booking.checkOut) : [])
    for (const day of args.blocked) {
        if (day >= today && !own.has(day)) taken.add(day)
    }
    return taken
}

/**
 * What moving `booking` to [checkIn, checkOut) takes, or why it cannot move.
 *
 * The same rules as recording a booking by hand: the new nights may not
 * overlap another booking that is confirmed or pending, nor, from `today` on,
 * a night blocked on the calendar. The booking's own nights are not counted
 * against it (a confirmed booking's nights are blocked by the booking itself).
 * Airbnb holds are not checked, as for bookings recorded by hand.
 *
 * A confirmed booking blocks its new nights and gives back the old ones that
 * no other confirmed booking still covers. Pending bookings never block.
 * Free nights are kept, but a stay keeps at least one paid night.
 */
export function planStayChange(args: {
    booking: StayBooking
    checkIn: string
    checkOut: string
    /** Every booking of the booking's house; the booking itself is ignored */
    houseBookings: Pick<StayBooking, "id" | "checkIn" | "checkOut" | "status">[]
    /** Blocked nights of the booking's house */
    blocked: Iterable<string>
    today: string
}): StayChangePlan {
    const { booking, checkIn, checkOut, houseBookings, today } = args

    if (booking.status === "cancelled") {
        return { ok: false, status: 409, error: "A cancelled booking cannot be moved" }
    }
    if (!isCalendarDate(checkIn) || !isCalendarDate(checkOut)) {
        return { ok: false, status: 400, error: "Check-in and check-out must be dates" }
    }
    const nights = stayNights(checkIn, checkOut)
    if (nights.length === 0) {
        return { ok: false, status: 400, error: "Check-out must be after check-in" }
    }

    const others = houseBookings.filter((b) => b.id !== booking.id && b.status !== "cancelled")
    const oldNights = stayNights(booking.checkIn, booking.checkOut)
    const taken = takenNightsForMove({ booking, houseBookings, blocked: args.blocked, today })

    const conflicts = nights.filter((d) => taken.has(d))
    if (conflicts.length > 0) {
        return { ok: false, status: 409, error: "Some of the selected dates are not available", unavailableDates: conflicts }
    }

    const freeNights = Math.min(Math.max(booking.freeNights ?? 0, 0), nights.length - 1)

    if (booking.status !== "confirmed") {
        return { ok: true, nights: nights.length, freeNights, block: [], unblock: [] }
    }

    const newSet = new Set(nights)
    const stillConfirmed = new Set(
        others.filter((b) => b.status === "confirmed").flatMap((b) => stayNights(b.checkIn, b.checkOut))
    )
    return {
        ok: true,
        nights: nights.length,
        freeNights,
        block: nights,
        unblock: oldNights.filter((d) => !newSet.has(d) && !stillConfirmed.has(d)),
    }
}
