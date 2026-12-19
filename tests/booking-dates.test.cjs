// Moving a booking to other dates: the rules in lib/booking-dates.ts.
// The route itself is tested on a real database in booking-date-change.test.cjs.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { planStayChange, isCalendarDate, takenNightsForMove } = require("../lib/booking-dates.ts")
const { stayNights } = require("../lib/date-ranges.ts")

const TODAY = "2026-12-19"
const confirmed = { id: "BK-1", house: "house-22", checkIn: "2026-12-20", checkOut: "2026-12-23", status: "confirmed", freeNights: 0 }
const plan = (over = {}) =>
    planStayChange({ booking: confirmed, checkIn: "2026-12-21", checkOut: "2026-12-25", houseBookings: [confirmed], blocked: stayNights(confirmed.checkIn, confirmed.checkOut), today: TODAY, ...over })

test("stayNights lists [checkIn, checkOut), across month and year ends", () => {
    assert.deepEqual(stayNights("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01"])
    assert.deepEqual(stayNights("2026-12-20", "2026-12-20"), [])
    assert.deepEqual(stayNights("2026-12-21", "2026-12-20"), [])
})

test("isCalendarDate accepts real days only", () => {
    assert.equal(isCalendarDate("2026-12-19"), true)
    assert.equal(isCalendarDate("2028-02-29"), true)
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-01", "", null, 20261219]) assert.equal(isCalendarDate(bad), false, String(bad))
})

test("a confirmed booking moving over its own nights: blocks the new nights, frees only the ones it left", () => {
    assert.deepEqual(plan(), {
        ok: true,
        nights: 4,
        freeNights: 0,
        block: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"],
        unblock: ["2026-12-20"],
    })
})

test("shortening a stay frees the nights at its end", () => {
    const p = plan({ checkIn: "2026-12-20", checkOut: "2026-12-21" })
    assert.equal(p.nights, 1)
    assert.deepEqual(p.unblock, ["2026-12-21", "2026-12-22"])
})

test("a pending booking never blocks or unblocks the calendar", () => {
    const pending = { ...confirmed, status: "pending" }
    const p = plan({ booking: pending, houseBookings: [pending], blocked: [] })
    assert.deepEqual(p, { ok: true, nights: 4, freeNights: 0, block: [], unblock: [] })
})

test("a pending booking's old nights that are blocked (by the admin) still count against it", () => {
    const pending = { ...confirmed, status: "pending" }
    const p = plan({ booking: pending, houseBookings: [pending] })
    assert.equal(p.ok, false)
    assert.deepEqual(p.unavailableDates, ["2026-12-21", "2026-12-22"])
})

test("overlapping another confirmed or pending booking is refused with the taken nights", () => {
    for (const status of ["confirmed", "pending"]) {
        const other = { id: "BK-2", checkIn: "2026-12-24", checkOut: "2026-12-26", status }
        const p = plan({ houseBookings: [confirmed, other] })
        assert.deepEqual(p, { ok: false, status: 409, error: "Some of the selected dates are not available", unavailableDates: ["2026-12-24"] }, status)
    }
})

test("a cancelled booking on the new nights does not stand in the way", () => {
    const other = { id: "BK-2", checkIn: "2026-12-24", checkOut: "2026-12-26", status: "cancelled" }
    assert.equal(plan({ houseBookings: [confirmed, other] }).ok, true)
})

test("checking out on the day another stay checks in is allowed", () => {
    const other = { id: "BK-2", checkIn: "2026-12-25", checkOut: "2026-12-27", status: "confirmed" }
    const p = plan({ houseBookings: [confirmed, other], blocked: [...stayNights(confirmed.checkIn, confirmed.checkOut), ...stayNights(other.checkIn, other.checkOut)] })
    assert.equal(p.ok, true)
})

test("admin blocks stop the move from today on, but not on past nights", () => {
    const future = plan({ blocked: [...stayNights(confirmed.checkIn, confirmed.checkOut), "2026-12-24"] })
    assert.deepEqual(future.unavailableDates, ["2026-12-24"])
    const past = plan({ today: "2026-12-25", blocked: [...stayNights(confirmed.checkIn, confirmed.checkOut), "2026-12-24"] })
    assert.equal(past.ok, true)
})

test("old nights still covered by another confirmed booking are not freed", () => {
    // Two confirmed bookings sharing a night (old data): leaving it must not unblock it
    const other = { id: "BK-2", checkIn: "2026-12-19", checkOut: "2026-12-21", status: "confirmed" }
    const p = plan({ checkIn: "2026-12-22", checkOut: "2026-12-24", houseBookings: [confirmed, other] })
    assert.equal(p.ok, true)
    assert.deepEqual(p.unblock, ["2026-12-21"])
})

test("free nights are kept, but at least one night stays paid", () => {
    assert.equal(plan({ booking: { ...confirmed, freeNights: 2 } }).freeNights, 2)
    assert.equal(plan({ booking: { ...confirmed, freeNights: 2 }, checkOut: "2026-12-22" }).freeNights, 0)
    assert.equal(plan({ booking: { ...confirmed, freeNights: undefined } }).freeNights, 0)
})

test("bad dates, an empty stay and cancelled bookings are refused", () => {
    assert.equal(plan({ checkIn: "2026-02-30" }).status, 400)
    assert.equal(plan({ checkOut: undefined }).status, 400)
    assert.deepEqual(plan({ checkOut: "2026-12-21" }), { ok: false, status: 400, error: "Check-out must be after check-in" })
    assert.deepEqual(plan({ booking: { ...confirmed, status: "cancelled" } }), { ok: false, status: 409, error: "A cancelled booking cannot be moved" })
})

// ------------------------------------------- takenNightsForMove (the admin calendar's crossed-out nights)

test("taken nights: other active bookings, and blocks from today on except a confirmed booking's own", () => {
    const houseBookings = [
        confirmed,
        { id: "BK-2", checkIn: "2026-12-26", checkOut: "2026-12-28", status: "pending" },
        { id: "BK-3", checkIn: "2026-12-29", checkOut: "2026-12-30", status: "cancelled" },
    ]
    const blocked = ["2026-12-18", ...stayNights(confirmed.checkIn, confirmed.checkOut), "2026-12-31"]
    const taken = takenNightsForMove({ booking: confirmed, houseBookings, blocked, today: TODAY })
    assert.deepEqual([...taken].sort(), ["2026-12-26", "2026-12-27", "2026-12-31"])
    // A pending booking does not own the blocks on its nights
    const pending = { ...confirmed, status: "pending" }
    const takenPending = takenNightsForMove({ booking: pending, houseBookings, blocked, today: TODAY })
    assert.deepEqual([...takenPending].sort(), ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-26", "2026-12-27", "2026-12-31"])
})

test("the calendar's taken nights are exactly the nights the server refuses", () => {
    const houseBookings = [confirmed, { id: "BK-2", checkIn: "2026-12-26", checkOut: "2026-12-28", status: "confirmed" }]
    const blocked = ["2026-12-15", ...stayNights(confirmed.checkIn, confirmed.checkOut), "2026-12-26", "2026-12-27", "2026-12-31"]
    for (const booking of [confirmed, { ...confirmed, status: "pending" }]) {
        const taken = takenNightsForMove({ booking, houseBookings, blocked, today: TODAY })
        for (const night of stayNights("2026-12-10", "2027-01-05")) {
            const p = planStayChange({ booking, checkIn: night, checkOut: stayNights(night, "2027-02-01")[1], houseBookings, blocked, today: TODAY })
            assert.equal(p.ok, !taken.has(night), `${booking.status} ${night}`)
        }
    }
})
