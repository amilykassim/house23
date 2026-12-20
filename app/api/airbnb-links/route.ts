import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { transaction } from "@/lib/db"
import { houses } from "@/lib/houses"
import { USD_TO_RWF } from "@/lib/currency"
import { isCalendarDate, planStayChange } from "@/lib/booking-dates"
import { eventKey } from "@/lib/calendar-grid"
import { readHouseLinks, withDismissed, withLink, withoutBooking, type HouseLinks } from "@/lib/airbnb-merge"
import { cleanNote, NOTE_MAX } from "@/lib/booking-note"
import { expandDateRange } from "@/lib/airbnb-ical"
import {
    blockDates,
    findGuideAccess,
    getBlockedDates,
    getBookingForUpdate,
    getHouseSettings,
    insertBooking,
    listBookings,
    setBookingDetails,
    setBookingGuest,
    setBookingStay,
    setGuideAccessLabel,
    unblockDates,
    updateHouseSetting,
} from "@/lib/store"

// The admin Calendar resolving Airbnb double bookings (admin only):
//   GET                       every house's links and dismissals
//   POST {action: "merge"}    a booking stands for an Airbnb reservation from now on;
//                             its dates, guest and amount are set as the merge card says
//   POST {action: "details"}  the host's details for an Airbnb reservation: the first time a
//                             booking is recorded for it (Airbnb's dates) and linked to it, then
//                             that booking's name, guests, phone, payout and note are updated
//   POST {action: "unlink"}   undo a merge's link (the booking keeps its details)
//   POST {action: "dismiss" | "undismiss"}  leave "Not available" nights open on the website, or ask again
// Nothing here sends an email, to the guest or to the admin.

export const dynamic = "force-dynamic"

const HOUSE_SLUGS = houses.map((h) => h.slug)
const KEY = "airbnb-links"

function today(): string {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const bad = (error: string, status = 400) => ({ status, json: { error } as Record<string, unknown> })

export async function GET(request: NextRequest) {
    if (!(await isAdminRequest(request))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const stored = await getHouseSettings<unknown>(KEY)
    return NextResponse.json({ houses: Object.fromEntries(HOUSE_SLUGS.map((h) => [h, readHouseLinks(stored[h])])) })
}

export async function POST(request: NextRequest) {
    if (!(await isAdminRequest(request))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 })

    const house = typeof body.house === "string" ? body.house : ""
    if (!HOUSE_SLUGS.includes(house)) return NextResponse.json({ error: "Unknown house" }, { status: 400 })
    const update = (change: (v: HouseLinks) => HouseLinks, tx: Parameters<typeof updateHouseSetting>[3]) =>
        updateHouseSetting<HouseLinks>(KEY, house, (v) => change(readHouseLinks(v)), tx)

    const action = body.action
    let result: { status: number; json: Record<string, unknown> }

    if (action === "merge") {
        result = await merge(body, house, update)
    } else if (action === "details") {
        result = await details(body, house, update)
    } else if (action === "unlink") {
        const bookingId = typeof body.bookingId === "string" ? body.bookingId : ""
        if (!bookingId) return NextResponse.json({ error: "Missing booking id" }, { status: 400 })
        const links = await transaction((tx) => update((v) => withoutBooking(v, bookingId), tx))
        result = { status: 200, json: { house, links } }
    } else if (action === "dismiss" || action === "undismiss") {
        const { start, end } = body
        if (!isCalendarDate(start) || !isCalendarDate(end) || !(end > start)) return NextResponse.json({ error: "Start and end must be dates, end after start" }, { status: 400 })
        const links = await transaction((tx) => update((v) => withDismissed(v, eventKey(start, end), action === "dismiss"), tx))
        result = { status: 200, json: { house, links } }
    } else {
        return NextResponse.json({ error: "Unknown action" }, { status: 400 })
    }
    return NextResponse.json(result.json, { status: result.status })
}

async function merge(
    body: Record<string, unknown>,
    house: string,
    update: (change: (v: HouseLinks) => HouseLinks, tx: Parameters<typeof updateHouseSetting>[3]) => Promise<HouseLinks>
): Promise<{ status: number; json: Record<string, unknown> }> {
    const { start, end, checkIn, checkOut } = body
    const bookingId = typeof body.bookingId === "string" ? body.bookingId : ""
    const guestName = typeof body.guestName === "string" ? body.guestName.trim() : ""
    const guests = Number(body.guests)
    const totalRwf = Number(body.totalRwf)

    if (!bookingId) return bad("Missing booking id")
    if (!isCalendarDate(start) || !isCalendarDate(end) || !(end > start)) return bad("The Airbnb reservation's dates are not valid")
    if (!isCalendarDate(checkIn) || !isCalendarDate(checkOut) || !(checkOut > checkIn)) return bad("Check-out must be after check-in")
    if (!guestName) return bad("The guest's name can't be empty")
    if (!Number.isInteger(guests) || guests < 1) return bad("Guests must be a whole number, 1 or more")
    if (!(Number.isFinite(totalRwf) && totalRwf > 0)) return bad("The total must be more than 0")

    return transaction(async (tx) => {
        const booking = await getBookingForUpdate(bookingId, tx)
        if (!booking) return bad("Booking not found", 404)
        if (booking.house !== house) return bad("The booking is in another house")
        if (booking.status === "cancelled") return bad("A cancelled booking can't be merged", 409)

        let nights = booking.nights
        let freeNights = booking.freeNights ?? 0
        if (checkIn !== booking.checkIn || checkOut !== booking.checkOut) {
            const plan = planStayChange({
                booking,
                checkIn,
                checkOut,
                houseBookings: await listBookings({ house }, tx),
                blocked: await getBlockedDates(house, tx),
                today: today(),
            })
            if (!plan.ok) {
                const { ok, status, ...json } = plan
                return { status, json }
            }
            nights = plan.nights
            freeNights = plan.freeNights
            if (plan.unblock.length > 0) await unblockDates(house, plan.unblock, tx)
            if (plan.block.length > 0) await blockDates(house, plan.block, tx)
        }

        // The amount only changes when a different one is given, as when moving a booking
        const amountChanged = Math.round(totalRwf) !== Math.round(booking.totalRwf)
        await setBookingStay(
            bookingId,
            {
                checkIn,
                checkOut,
                nights,
                freeNights,
                totalRwf: amountChanged ? Math.round(totalRwf) : booking.totalRwf,
                total: amountChanged ? Math.round((totalRwf / USD_TO_RWF) * 100) / 100 : booking.total,
            },
            tx
        )
        const saved = await setBookingGuest(bookingId, { guestName, guests }, tx)

        // The house-guide code this booking added is labelled with the guest's name
        if (guestName !== booking.guestName) {
            const code = booking.guestPhone.replace(/\D/g, "").slice(-4)
            const entry = code.length === 4 ? await findGuideAccess(code, tx) : null
            if (entry && entry.bookingId === bookingId) await setGuideAccessLabel(code, guestName, tx)
        }

        const links = await update((v) => withLink(v, eventKey(start, end), bookingId), tx)
        return { status: 200, json: { booking: saved, house, links } }
    })
}

const MAX_GUESTS = 20
const NAME_MAX = 120
const PHONE_MAX = 40

/**
 * Record or update the guest of an Airbnb reservation (known by its dates,
 * `start` to `end`). The first time, a confirmed booking is added on Airbnb's
 * dates (recorded by hand, as Add booking does: its nights are blocked here)
 * and linked to the reservation, so the Calendar draws one stay. After that,
 * the linked booking's name, guests, phone, payout and note change; its dates
 * never do. All in one transaction with the house's links locked, so sending
 * it twice records one booking. No email goes out.
 */
async function details(
    body: Record<string, unknown>,
    house: string,
    update: (change: (v: HouseLinks) => HouseLinks, tx: Parameters<typeof updateHouseSetting>[3]) => Promise<HouseLinks>
): Promise<{ status: number; json: Record<string, unknown> }> {
    const { start, end } = body
    const guestName = typeof body.guestName === "string" ? body.guestName.trim() : ""
    const guestPhone = body.guestPhone === undefined ? "" : typeof body.guestPhone === "string" ? body.guestPhone.trim() : null
    const guests = Number(body.guests)
    const totalRwf = Number(body.totalRwf)
    const note = body.note === undefined ? "" : cleanNote(body.note)

    if (!isCalendarDate(start) || !isCalendarDate(end) || !(end > start)) return bad("The Airbnb reservation's dates are not valid")
    if (!guestName) return bad("The guest's name can't be empty")
    if (guestName.length > NAME_MAX) return bad(`The guest's name can be at most ${NAME_MAX} characters`)
    if (!Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) return bad(`Guests must be a whole number from 1 to ${MAX_GUESTS}`)
    if (!(Number.isFinite(totalRwf) && totalRwf > 0)) return bad("The payout must be more than 0")
    if (guestPhone === null || guestPhone.length > PHONE_MAX) return bad(`The phone can be at most ${PHONE_MAX} characters`)
    if (note === null) return bad(`The note can be at most ${NOTE_MAX} characters`)

    const key = eventKey(start, end)
    const nights = expandDateRange(start, end)
    const rwf = Math.round(totalRwf)
    const money = {
        totalRwf: rwf,
        total: Math.round((rwf / USD_TO_RWF) * 100) / 100,
        pricePerNight: Math.round((rwf / nights.length / USD_TO_RWF) * 100) / 100,
    }

    // A refusal inside the transaction throws, so it rolls back and writes nothing
    class Refused extends Error {
        constructor(readonly result: { status: number; json: Record<string, unknown> }) {
            super("refused")
        }
    }
    const refuse = (error: string, status: number): never => {
        throw new Refused(bad(error, status))
    }

    return transaction(async (tx) => {
        // Locks the house's links until the end, so two saves at once record one booking
        const current = await update((v) => v, tx)
        const linkedId = current.links[key]
        const linked = linkedId ? await getBookingForUpdate(linkedId, tx) : null

        if (linked && linked.house === house && linked.status !== "cancelled") {
            // Only a booking recorded by hand: a website booking keeps its own guest's details
            if (linked.source !== "manual") refuse("This reservation is merged with a website booking: open the booking to change it", 409)
            // The payout only changes when a different one is given, as when moving a booking
            const same = rwf === Math.round(linked.totalRwf)
            const saved = await setBookingDetails(
                linked.id,
                {
                    guestName,
                    guests,
                    guestPhone,
                    note,
                    ...(same ? { totalRwf: linked.totalRwf, total: linked.total, pricePerNight: linked.pricePerNight } : money),
                },
                tx
            )
            return { status: 200, json: { booking: saved, house, links: current } }
        }

        // Another booking on these nights is a double booking: resolve that first
        const taken = new Set(
            (await listBookings({ house }, tx)).filter((b) => b.status !== "cancelled").flatMap((b) => expandDateRange(b.checkIn, b.checkOut))
        )
        if (nights.some((n) => taken.has(n))) {
            refuse("Another booking holds some of these nights. Resolve the double booking first.", 409)
        }

        const booking = await insertBooking(
            {
                house,
                houseName: houses.find((h) => h.slug === house)?.name ?? house,
                guestName,
                guestEmail: "",
                guestPhone,
                checkIn: start,
                checkOut: end,
                nights: nights.length,
                freeNights: 0,
                guests,
                cleaningFee: 0,
                serviceFee: 0,
                ...money,
                momoTransactionId: "",
                specialRequests: "",
                note,
                status: "confirmed",
                source: "manual",
            },
            tx
        )
        await blockDates(house, nights, tx)
        const links = await update((v) => withLink(v, key, booking.id), tx)
        return { status: 201, json: { booking, house, links } }
    }).catch((e: unknown) => {
        if (e instanceof Refused) return e.result
        throw e
    })
}
