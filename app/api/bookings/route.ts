import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { expandDateRange, getUnavailableDates } from "@/lib/airbnb-ical"
import { sendBookingAcknowledgment, sendBookingConfirmation, sendBookingCancellation, sendAdminNewBookingNotification } from "@/lib/email"
import { transaction, type Db } from "@/lib/db"
import {
    addGuideAccess,
    blockDates,
    deleteBooking,
    deleteGuideAccessOfBooking,
    findGuideAccess,
    getBlockedDates,
    getBookingForUpdate,
    getHouseSetting,
    insertBooking,
    listBookings,
    setBookingContact,
    setBookingGuest,
    setBookingNote,
    setBookingStatus,
    setBookingStay,
    setGuideAccessLabel,
    unblockDates,
} from "@/lib/store"
import { USD_TO_RWF } from "@/lib/currency"
import { planStayChange } from "@/lib/booking-dates"
import { isLinked, readHouseLinks } from "@/lib/airbnb-merge"
import { cleanNote, NOTE_MAX } from "@/lib/booking-note"
import { notify } from "@/lib/notify"
import { bookingRequestNotice } from "@/lib/notifications"

export const dynamic = "force-dynamic"

export interface Booking {
    id: string
    house: string
    houseName: string
    guestName: string
    guestEmail: string
    guestPhone: string
    checkIn: string
    checkOut: string
    nights: number
    // Nights of the stay given for free; counted in `nights`
    freeNights?: number
    guests: number
    pricePerNight: number
    cleaningFee: number
    serviceFee: number
    total: number
    totalRwf: number
    momoTransactionId: string
    specialRequests: string
    // The host's own note (admin only); never sent to the guest
    note?: string
    status: "pending" | "confirmed" | "cancelled"
    createdAt: string
    // "manual" = recorded by hand in the admin panel; absent on website bookings
    source?: "website" | "manual"
}

function extractLast4(phone: string): string {
    return phone.replace(/\D/g, "").slice(-4)
}

async function addGuideAccessForBooking(booking: Booking, tx: Db): Promise<void> {
    const code = extractLast4(booking.guestPhone)
    if (code.length !== 4) return

    // Does nothing when the code already exists
    await addGuideAccess({ code, label: booking.guestName, source: "booking", bookingId: booking.id }, tx)
}

async function removeGuideAccessForBooking(booking: Booking, tx: Db): Promise<void> {
    const code = extractLast4(booking.guestPhone)
    if (code.length !== 4) return

    // Only remove if this was the booking that added it
    await deleteGuideAccessOfBooking(code, booking.id, tx)
}

const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)

// Every booking with the guest's contact details: admin only.
export async function GET(request: NextRequest) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const { searchParams } = new URL(request.url)
    const house = searchParams.get("house")
    const status = searchParams.get("status")

    console.log(`[bookings GET] Fetching bookings, house=${house}, status=${status}`)

    try {
        // Newest first
        const bookings = await listBookings({ house, status })

        console.log(`[bookings GET] Returning ${bookings.length} bookings`)
        return NextResponse.json({ bookings })
    } catch (error) {
        console.error(`[bookings GET] ERROR:`, error)
        return NextResponse.json({ bookings: [], error: String(error) }, { status: 500 })
    }
}

// [today, tomorrow] as local "yyyy-MM-dd" strings
function todayAndTomorrow(): [string, string] {
    const fmt = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const now = new Date()
    const next = new Date(now)
    next.setDate(now.getDate() + 1)
    return [fmt(now), fmt(next)]
}

// Record a booking by hand from the admin panel: confirmed straight away,
// dates blocked. With a phone, its last four digits become the guest's House
// Guide code, as when a booking is confirmed. The guest is emailed their
// confirmation only when `emailGuest` is true and an email is given; the
// answer's `guestEmail` says "sent", "failed" or "not-asked".
async function createManualBooking(request: NextRequest, body: Record<string, unknown>) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const house = typeof body.house === "string" ? body.house : ""
    const checkIn = typeof body.checkIn === "string" ? body.checkIn : ""
    const checkOut = typeof body.checkOut === "string" ? body.checkOut : ""
    // The admin form records the amount in RWF; USD is derived from it.
    const paidRwf = Number(body.totalRwf)
    const total = paidRwf > 0 ? Math.round((paidRwf / USD_TO_RWF) * 100) / 100 : Number(body.total)

    if (!house || !isDate(checkIn) || !isDate(checkOut) || !(total > 0)) {
        return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const stayDates = expandDateRange(checkIn, checkOut)
    if (stayDates.length === 0) {
        return NextResponse.json({ error: "Check-out must be after check-in" }, { status: 400 })
    }

    // The host's note, optional
    const note = body.note === undefined ? "" : cleanNote(body.note)
    if (note === null) {
        return NextResponse.json({ error: `The note can be at most ${NOTE_MAX} characters` }, { status: 400 })
    }

    // The guest's phone and email, both optional
    const guestPhone = typeof body.guestPhone === "string" ? body.guestPhone.trim() : ""
    const guestEmail = typeof body.guestEmail === "string" ? body.guestEmail.trim() : ""
    if (guestPhone.length > PHONE_MAX) {
        return NextResponse.json({ error: `The phone can be at most ${PHONE_MAX} characters` }, { status: 400 })
    }
    if (guestEmail && (guestEmail.length > EMAIL_MAX || !EMAIL_RE.test(guestEmail))) {
        return NextResponse.json({ error: "That email doesn't look right" }, { status: 400 })
    }

    // At least one night is paid for
    const freeNights = Math.min(Math.max(Math.round(Number(body.freeNights)) || 0, 0), stayDates.length - 1)

    // Conflicts are other bookings (confirmed, or pending from the website) and,
    // from today on, admin blocks. Airbnb holds don't stand in the way: this is
    // how an Airbnb stay gets recorded. Past nights ignore admin blocks so a
    // stay that already happened can be recorded late.
    const active = (await listBookings({ house })).filter((b) => b.status !== "cancelled")
    const booked = new Set(active.flatMap((b) => expandDateRange(b.checkIn, b.checkOut)))
    const blocked = new Set(await getBlockedDates(house))
    const [today] = todayAndTomorrow()
    const conflicts = stayDates.filter((d) => booked.has(d) || (d >= today && blocked.has(d)))
    if (conflicts.length > 0) {
        return NextResponse.json(
            {
                error: "Some of the selected dates are no longer available",
                unavailableDates: conflicts,
            },
            { status: 409 }
        )
    }

    const newBooking = await transaction(async (tx) => {
        const booking = await insertBooking({
            house,
            houseName: typeof body.houseName === "string" && body.houseName ? body.houseName : house,
            guestName: typeof body.guestName === "string" && body.guestName ? body.guestName : "Added by hand",
            guestEmail,
            guestPhone,
            checkIn,
            checkOut,
            nights: stayDates.length,
            freeNights,
            guests: Math.round(Number(body.guests)) || 1,
            pricePerNight: Number(body.pricePerNight) || 0,
            cleaningFee: Number(body.cleaningFee) || 0,
            serviceFee: 0,
            total,
            totalRwf: paidRwf > 0 ? Math.round(paidRwf) : Math.round(total * USD_TO_RWF),
            momoTransactionId: "",
            specialRequests: "",
            note,
            status: "confirmed",
            source: "manual",
        }, tx)
        await blockDates(house, stayDates, tx)
        // Does nothing without a phone of 4+ digits, or when the code is taken
        await addGuideAccessForBooking(booking, tx)
        return booking
    })

    // Sent after the booking is saved, and awaited so the form can say whether
    // it went. A failed email never undoes the booking.
    let emailOutcome: "sent" | "failed" | "not-asked" = "not-asked"
    if (body.emailGuest === true && newBooking.guestEmail) {
        const sent = await sendBookingConfirmation({
            guestName: newBooking.guestName,
            guestEmail: newBooking.guestEmail,
            guestPhone: newBooking.guestPhone,
            houseName: newBooking.houseName,
            checkIn: newBooking.checkIn,
            checkOut: newBooking.checkOut,
            nights: newBooking.nights,
            guests: newBooking.guests,
            total: newBooking.total,
            totalRwf: newBooking.totalRwf,
            momoTransactionId: newBooking.momoTransactionId,
            specialRequests: newBooking.specialRequests,
            bookingId: newBooking.id,
        })
        emailOutcome = sent ? "sent" : "failed"
    }

    return NextResponse.json({ booking: newBooking, guestEmail: emailOutcome }, { status: 201 })
}

export async function POST(request: NextRequest) {
    const body = await request.json()
    if (body.manual === true) {
        return createManualBooking(request, body)
    }
    const {
        house,
        houseName,
        guestName,
        guestEmail,
        guestPhone,
        checkIn,
        checkOut,
        nights,
        guests,
        pricePerNight,
        cleaningFee,
        serviceFee,
        total,
        totalRwf,
        momoTransactionId,
        specialRequests,
    } = body

    if (!house || !guestName || !isDate(checkIn) || !isDate(checkOut)) {
        return NextResponse.json(
            { error: "Missing required fields" },
            { status: 400 }
        )
    }

    // Re-check availability at submission time so a night that was taken
    // (on Airbnb or blocked by the admin) while the guest was booking is refused.
    const unavailable = await getUnavailableDates(house)
    const conflicts = expandDateRange(checkIn, checkOut).filter((d) => unavailable.has(d))
    if (conflicts.length > 0) {
        return NextResponse.json(
            {
                error: "Some of the selected dates are no longer available",
                unavailableDates: conflicts,
            },
            { status: 409 }
        )
    }

    const newBooking = await insertBooking({
        house,
        houseName: houseName || house,
        guestName,
        guestEmail: guestEmail || "",
        guestPhone: guestPhone || "",
        checkIn,
        checkOut,
        nights: Math.round(Number(nights)) || 0,
        guests: Math.round(Number(guests)) || 1,
        pricePerNight: Number(pricePerNight) || 0,
        cleaningFee: Number(cleaningFee) || 0,
        serviceFee: Number(serviceFee) || 0,
        total: Number(total) || 0,
        totalRwf: Number(totalRwf) || 0,
        momoTransactionId: momoTransactionId || "",
        specialRequests: specialRequests || "",
        status: "pending",
    })

    // Send emails (non-blocking)
    const emailData = {
        guestName: newBooking.guestName,
        guestEmail: newBooking.guestEmail,
        guestPhone: newBooking.guestPhone,
        houseName: newBooking.houseName,
        checkIn: newBooking.checkIn,
        checkOut: newBooking.checkOut,
        nights: newBooking.nights,
        guests: newBooking.guests,
        total: newBooking.total,
        totalRwf: newBooking.totalRwf,
        momoTransactionId: newBooking.momoTransactionId,
        specialRequests: newBooking.specialRequests,
        bookingId: newBooking.id,
    }
    if (newBooking.guestEmail) {
        sendBookingAcknowledgment(emailData).catch(() => { })
    }
    sendAdminNewBookingNotification(emailData).catch(() => { })
    // The bell in the back office; never fails the booking (lib/notify.ts)
    await notify(bookingRequestNotice(newBooking))

    return NextResponse.json({ booking: newBooking }, { status: 201 })
}

const MAX_GUESTS = 20
const NAME_MAX = 120
const PHONE_MAX = 40
const EMAIL_MAX = 200
// The same check as Edit booking's
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Outcome = { status: number; json: Record<string, unknown> }

/** A new amount paid and head count from a request; each undefined when not given. */
function readStayAmounts(body: Record<string, unknown>): { error: string } | { newRwf?: number; newGuests?: number } {
    const newRwf = body.totalRwf === undefined ? undefined : Number(body.totalRwf)
    if (newRwf !== undefined && !(Number.isFinite(newRwf) && newRwf > 0)) {
        return { error: "The amount paid must be more than 0" }
    }
    // Guests, when given, is a new head count (the same limit as Add booking)
    const newGuests = body.guests === undefined ? undefined : Number(body.guests)
    if (newGuests !== undefined && !(Number.isInteger(newGuests) && newGuests >= 1 && newGuests <= MAX_GUESTS)) {
        return { error: `Guests must be a whole number from 1 to ${MAX_GUESTS}` }
    }
    return { newRwf, newGuests }
}

/**
 * Inside a transaction, with the booking locked: move it to checkIn..checkOut,
 * and set a new amount and head count when different ones are given. A
 * confirmed booking's blocks move with it. A refusal writes nothing. A
 * booking merged with an Airbnb reservation keeps its dates (409).
 */
async function applyStayChange(
    tx: Db,
    booking: Booking,
    change: { checkIn: string; checkOut: string; newRwf?: number; newGuests?: number },
    today: string
): Promise<{ ok: true; booking: Booking | null } | { ok: false; outcome: Outcome }> {
    const { id } = booking
    const { checkIn, checkOut, newRwf, newGuests } = change
    // Merged with an Airbnb reservation: its dates are Airbnb's. Guests and total still change.
    if (checkIn !== booking.checkIn || checkOut !== booking.checkOut) {
        if (isLinked(readHouseLinks(await getHouseSetting("airbnb-links", booking.house, tx)), id)) {
            return {
                ok: false,
                outcome: {
                    status: 409,
                    json: { error: "This booking is merged with an Airbnb reservation, so its dates are Airbnb's. Unlink it first to move it.", linked: true },
                },
            }
        }
    }
    const plan = planStayChange({
        booking,
        checkIn,
        checkOut,
        houseBookings: await listBookings({ house: booking.house }, tx),
        blocked: await getBlockedDates(booking.house, tx),
        today,
    })
    if (!plan.ok) {
        const { ok, status, ...json } = plan
        return { ok: false, outcome: { status, json } }
    }

    // The amount only changes when a different one is given
    const amountChanged = newRwf !== undefined && Math.round(newRwf) !== Math.round(booking.totalRwf)
    const updated = await setBookingStay(
        id,
        {
            checkIn,
            checkOut,
            nights: plan.nights,
            freeNights: plan.freeNights,
            totalRwf: amountChanged ? Math.round(newRwf) : booking.totalRwf,
            total: amountChanged ? Math.round((newRwf / USD_TO_RWF) * 100) / 100 : booking.total,
        },
        tx
    )
    if (plan.unblock.length > 0) await unblockDates(booking.house, plan.unblock, tx)
    if (plan.block.length > 0) await blockDates(booking.house, plan.block, tx)
    // The guest count only changes when a different one is given
    if (updated && newGuests !== undefined && newGuests !== booking.guests) {
        const withGuests = await setBookingGuest(id, { guestName: booking.guestName, guests: newGuests }, tx)
        return { ok: true, booking: withGuests }
    }
    return { ok: true, booking: updated }
}

// Move a booking to other dates (admin only). Sent as PATCH with checkIn and
// checkOut and no status; `totalRwf`, when given, sets a new amount paid,
// and `guests` a new head count.
// A confirmed booking's calendar blocks move with it. No email is sent.
async function changeBookingDates(request: NextRequest, body: Record<string, unknown>) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const id = typeof body.id === "string" ? body.id : ""
    if (!id) {
        return NextResponse.json({ error: "Missing booking id" }, { status: 400 })
    }
    const amounts = readStayAmounts(body)
    if ("error" in amounts) {
        return NextResponse.json({ error: amounts.error }, { status: 400 })
    }
    const checkIn = body.checkIn as string
    const checkOut = body.checkOut as string
    const [today] = todayAndTomorrow()

    const result: Outcome = await transaction(async (tx) => {
        const booking = await getBookingForUpdate(id, tx)
        if (!booking) return { status: 404, json: { error: "Booking not found" } }
        const done = await applyStayChange(tx, booking, { checkIn, checkOut, ...amounts }, today)
        return done.ok ? { status: 200, json: { booking: done.booking } } : done.outcome
    })

    return NextResponse.json(result.json, { status: result.status })
}

// Edit a booking from the Calendar (admin only): sent as PATCH with no status
// and any of guestName, guestPhone, guestEmail (each left out = kept). Also
// takes note, and checkIn with checkOut (with totalRwf and guests, as when
// moving a booking). All in one transaction: a refusal changes nothing.
// A confirmed booking's House Guide code follows the phone, and its label the
// name. No email is sent to the guest.
async function editBooking(body: Record<string, unknown>) {
    const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
    const id = typeof body.id === "string" ? body.id : ""
    if (!id) return bad("Missing booking id")

    const text = (v: unknown) => (v === undefined ? undefined : typeof v === "string" ? v.trim() : null)
    const guestName = text(body.guestName)
    const guestPhone = text(body.guestPhone)
    const guestEmail = text(body.guestEmail)
    if (guestName === null || guestName === "") return bad("The guest's name can't be empty")
    if (guestName !== undefined && guestName.length > NAME_MAX) return bad(`The guest's name can be at most ${NAME_MAX} characters`)
    if (guestPhone === null || (guestPhone !== undefined && guestPhone.length > PHONE_MAX)) {
        return bad(`The phone can be at most ${PHONE_MAX} characters`)
    }
    if (guestEmail === null || (guestEmail && (guestEmail.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)))) {
        return bad("That email doesn't look right")
    }
    const note = body.note === undefined ? undefined : cleanNote(body.note)
    if (note === null) return bad(`The note can be at most ${NOTE_MAX} characters`)

    // The stay changes only with both dates; the total and guests come with them
    const moving = body.checkIn !== undefined || body.checkOut !== undefined
    if (!moving && (body.totalRwf !== undefined || body.guests !== undefined)) {
        return bad("Send the dates with the total or guests")
    }
    const amounts = moving ? readStayAmounts(body) : {}
    if ("error" in amounts) return bad(amounts.error)
    const [today] = todayAndTomorrow()

    const result: Outcome = await transaction(async (tx) => {
        const booking = await getBookingForUpdate(id, tx)
        if (!booking) return { status: 404, json: { error: "Booking not found" } }

        let saved: Booking | null = booking
        if (moving) {
            const done = await applyStayChange(
                tx,
                booking,
                { checkIn: body.checkIn as string, checkOut: body.checkOut as string, ...amounts },
                today
            )
            if (!done.ok) return done.outcome
            saved = done.booking
        }
        const contact = {
            guestName: guestName ?? booking.guestName,
            guestPhone: guestPhone ?? booking.guestPhone,
            guestEmail: guestEmail ?? booking.guestEmail,
        }
        if (
            contact.guestName !== booking.guestName ||
            contact.guestPhone !== booking.guestPhone ||
            contact.guestEmail !== booking.guestEmail
        ) {
            saved = await setBookingContact(id, contact, tx)
        }
        if (note !== undefined && note !== (booking.note ?? "")) saved = await setBookingNote(id, note, tx)

        // A confirmed guest's House Guide code is the phone's last four digits
        if (booking.status === "confirmed" && saved) {
            if (extractLast4(contact.guestPhone) !== extractLast4(booking.guestPhone)) {
                await removeGuideAccessForBooking(booking, tx)
                await addGuideAccessForBooking(saved, tx)
            } else if (contact.guestName !== booking.guestName) {
                const code = extractLast4(booking.guestPhone)
                const entry = code.length === 4 ? await findGuideAccess(code, tx) : null
                if (entry && entry.bookingId === id) await setGuideAccessLabel(code, contact.guestName, tx)
            }
        }
        return { status: 200, json: { booking: saved } }
    })

    return NextResponse.json(result.json, { status: result.status })
}

// Set the host's note on a booking (admin only). Sent as PATCH with id and
// note and nothing else. Nothing but the note changes; no email is sent.
async function changeBookingNote(body: Record<string, unknown>) {
    const id = typeof body.id === "string" ? body.id : ""
    if (!id) {
        return NextResponse.json({ error: "Missing booking id" }, { status: 400 })
    }
    const note = cleanNote(body.note)
    if (note === null) {
        return NextResponse.json({ error: `The note can be at most ${NOTE_MAX} characters` }, { status: 400 })
    }
    const booking = await setBookingNote(id, note)
    if (!booking) {
        return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }
    return NextResponse.json({ booking })
}

// Admin only: changing a status blocks or frees nights and emails the guest.
export async function PATCH(request: NextRequest) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const body = await request.json()
    // The Calendar's Edit booking sends the guest's details (with anything else it changes)
    if (
        body &&
        body.status === undefined &&
        (body.guestName !== undefined || body.guestPhone !== undefined || body.guestEmail !== undefined)
    ) {
        return editBooking(body)
    }
    if (body && body.status === undefined && (body.checkIn !== undefined || body.checkOut !== undefined)) {
        return changeBookingDates(request, body)
    }
    if (body && body.status === undefined && body.note !== undefined) {
        return changeBookingNote(body)
    }
    const { id, status, rejectionReason } = body as { id: string; status: Booking["status"]; rejectionReason?: string }
    // silent: no email to the guest (the Calendar resolving an Airbnb double booking).
    const silent = body?.silent === true

    if (!id || !["pending", "confirmed", "cancelled"].includes(status)) {
        return NextResponse.json(
            { error: "Missing id or status" },
            { status: 400 }
        )
    }

    const booking = await transaction(async (tx) => {
        const updated = await setBookingStatus(id, status, tx)
        if (!updated) return null
        const { booking, previousStatus } = updated

        // Auto-block dates when confirming, unblock when moving away from confirmed
        const stayDates = expandDateRange(booking.checkIn, booking.checkOut)
        if (status === "confirmed" && previousStatus !== "confirmed") {
            await blockDates(booking.house, stayDates, tx)
            // Auto-add guest phone to house guide access
            await addGuideAccessForBooking(booking, tx)
        } else if (status !== "confirmed" && previousStatus === "confirmed") {
            // Free the nights, except any still covered by another confirmed booking
            // (this booking is no longer confirmed, so it is not among them)
            const others = await listBookings({ house: booking.house, status: "confirmed" }, tx)
            const stillBooked = new Set(others.flatMap((b) => expandDateRange(b.checkIn, b.checkOut)))
            const freed = stayDates.filter((d) => !stillBooked.has(d))
            if (freed.length > 0) await unblockDates(booking.house, freed, tx)
            // Remove guest phone from house guide access
            await removeGuideAccessForBooking(booking, tx)
        }
        return booking
    })

    if (!booking) {
        return NextResponse.json(
            { error: "Booking not found" },
            { status: 404 }
        )
    }

    // Send email notifications (non-blocking)
    if (booking.guestEmail && !silent) {
        const emailData = {
            guestName: booking.guestName,
            guestEmail: booking.guestEmail,
            guestPhone: booking.guestPhone,
            houseName: booking.houseName,
            checkIn: booking.checkIn,
            checkOut: booking.checkOut,
            nights: booking.nights,
            guests: booking.guests,
            total: booking.total,
            totalRwf: booking.totalRwf,
            momoTransactionId: booking.momoTransactionId,
            specialRequests: booking.specialRequests,
            bookingId: booking.id,
        }
        if (status === "confirmed") {
            sendBookingConfirmation(emailData).catch(() => { })
        } else if (status === "cancelled") {
            sendBookingCancellation({ ...emailData, rejectionReason: rejectionReason as any }).catch(() => { })
        }
    }

    return NextResponse.json({ booking })
}

// Permanently remove a booking (admin only). A confirmed booking also gives
// back its dates and its house-guide access; no email is sent to the guest.
export async function DELETE(request: NextRequest) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get("id")

    if (!id) {
        return NextResponse.json(
            { error: "Missing booking id" },
            { status: 400 }
        )
    }

    const removed = await transaction(async (tx) => {
        const removed = await deleteBooking(id, tx)
        if (removed?.status === "confirmed") {
            // Free the nights, except any still covered by another confirmed booking
            const others = await listBookings({ house: removed.house, status: "confirmed" }, tx)
            const stillBooked = new Set(others.flatMap((b) => expandDateRange(b.checkIn, b.checkOut)))
            const freed = expandDateRange(removed.checkIn, removed.checkOut).filter((d) => !stillBooked.has(d))
            if (freed.length > 0) {
                await unblockDates(removed.house, freed, tx)
            }
            await removeGuideAccessForBooking(removed, tx)
        }
        return removed
    })

    if (!removed) {
        return NextResponse.json(
            { error: "Booking not found" },
            { status: 404 }
        )
    }

    return NextResponse.json({ success: true })
}
