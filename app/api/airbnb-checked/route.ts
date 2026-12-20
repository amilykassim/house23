import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { transaction } from "@/lib/db"
import { houses } from "@/lib/houses"
import { checkedKey, readChecked, withChecked } from "@/lib/airbnb-open-nights"
import { getBookingForUpdate, getHouseSettings, updateHouseSetting } from "@/lib/store"

// "Checked on Airbnb" ticks on bookings (admin only):
//   GET                              every house's ticks: booking id to the dates ticked
//   POST {bookingId, checked: true}  tick the booking for its dates as stored now
//   POST {bookingId, checked: false} take the tick away
// The dates come from the booking itself, never from the request, so a tick
// always matches what the booking holds; when it moves, the Calendar asks again.
// Nothing here changes a booking or sends an email.

export const dynamic = "force-dynamic"

const HOUSE_SLUGS = houses.map((h) => h.slug)
const KEY = "airbnb-checked"

export async function GET(request: NextRequest) {
    if (!(await isAdminRequest(request))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const stored = await getHouseSettings<unknown>(KEY)
    return NextResponse.json({ houses: Object.fromEntries(HOUSE_SLUGS.map((h) => [h, readChecked(stored[h])])) })
}

export async function POST(request: NextRequest) {
    if (!(await isAdminRequest(request))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const bookingId = typeof body?.bookingId === "string" ? body.bookingId : ""
    if (!bookingId || typeof body?.checked !== "boolean") {
        return NextResponse.json({ error: "Expected {bookingId, checked: true | false}" }, { status: 400 })
    }
    const checked = body.checked

    const result = await transaction(async (tx) => {
        const booking = await getBookingForUpdate(bookingId, tx)
        if (!booking) return { status: 404, json: { error: "Booking not found" } as Record<string, unknown> }
        if (!HOUSE_SLUGS.includes(booking.house)) return { status: 400, json: { error: "Unknown house" } as Record<string, unknown> }
        const map = await updateHouseSetting<unknown>(KEY, booking.house, (value) => withChecked(readChecked(value), booking.id, checked ? checkedKey(booking) : null), tx)
        return { status: 200, json: { house: booking.house, checked: readChecked(map) } as Record<string, unknown> }
    })
    return NextResponse.json(result.json, { status: result.status })
}
