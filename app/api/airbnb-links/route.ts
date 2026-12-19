import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { transaction } from "@/lib/db"
import { houses } from "@/lib/houses"
import { USD_TO_RWF } from "@/lib/currency"
import { isCalendarDate, planStayChange } from "@/lib/booking-dates"
import { eventKey } from "@/lib/calendar-grid"
import { readHouseLinks, withDismissed, withLink, withoutBooking, type HouseLinks } from "@/lib/airbnb-merge"
import {
    blockDates,
    findGuideAccess,
    getBlockedDates,
    getBookingForUpdate,
    getHouseSettings,
    listBookings,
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
