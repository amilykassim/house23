// lib/calendar-grid.ts: the admin Calendar's month grid. Guest names here are invented.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const g = require("../lib/calendar-grid.ts")

const H23 = "house-23"
const H22 = "house-22"
const booking = (id, house, checkIn, checkOut, status = "confirmed", guestName = "Test Guest") => ({ id, house, guestName, guests: 2, checkIn, checkOut, status })
const build = ({ bookings = [], airbnb = {}, blocked = {}, houses = [H23, H22] } = {}) => g.buildStays({ bookings, airbnb, blocked, houses })
const ids = (list) => list.map((s) => s.id)

// --- Which stays are drawn ---

test("confirmed and pending bookings are drawn, cancelled ones are not", () => {
    const stays = build({
        bookings: [
            booking("A", H23, "2026-12-03", "2026-12-07"),
            booking("B", H23, "2026-12-09", "2026-12-12", "pending"),
            booking("C", H23, "2026-12-14", "2026-12-16", "cancelled"),
        ],
    })
    assert.deepEqual(ids(stays), ["A", "B"])
    assert.equal(stays[1].status, "pending")
})

test("only the houses asked for are drawn", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H22, "2026-12-03", "2026-12-07")], houses: [H22] })
    assert.deepEqual(ids(stays), ["B"])
})

test("a booking with no nights is not drawn", () => {
    assert.deepEqual(ids(build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-03")] })), [])
})

test("Airbnb events: Reserved is a guest, Not available is closed", () => {
    assert.equal(g.airbnbKind("Reserved"), "reserved")
    assert.equal(g.airbnbKind("Airbnb (Not available)"), "closed")
    assert.equal(g.airbnbKind("Airbnb Booking"), "reserved")
    const stays = build({ airbnb: { [H23]: [{ start: "2026-12-18", end: "2026-12-26", summary: "Reserved" }, { start: "2027-01-15", end: "2027-02-02", summary: "Airbnb (Not available)" }] } })
    assert.deepEqual(stays.map((s) => s.kind), ["reserved", "closed"])
    assert.equal(stays[0].guestName, null)
})

test("a Not available event on nights we blocked ourselves is hidden (our export sent back)", () => {
    const blocked = { [H23]: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"] }
    const stays = build({
        bookings: [booking("N", H23, "2026-12-28", "2027-01-02")],
        airbnb: { [H23]: [{ start: "2026-12-28", end: "2027-01-02", summary: "Airbnb (Not available)" }] },
        blocked,
    })
    assert.deepEqual(ids(stays), ["N"])
})

test("a Not available event with any night we did not block is kept", () => {
    const stays = build({
        airbnb: { [H23]: [{ start: "2026-12-28", end: "2027-01-03", summary: "Airbnb (Not available)" }] },
        blocked: { [H23]: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"] },
    })
    assert.equal(stays.length, 1)
    assert.equal(stays[0].kind, "closed")
})

test("a Reserved event is never hidden, even on blocked nights", () => {
    const stays = build({ airbnb: { [H23]: [{ start: "2026-12-28", end: "2026-12-30", summary: "Reserved" }] }, blocked: { [H23]: ["2026-12-28", "2026-12-29"] } })
    assert.equal(stays.length, 1)
})

test("the same Airbnb event listed twice is drawn once", () => {
    const e = { start: "2026-12-18", end: "2026-12-26", summary: "Reserved" }
    assert.equal(build({ airbnb: { [H23]: [e, { ...e }] } }).length, 1)
})

// --- Lanes ---

test("stays that don't overlap share lane 0; a same-day changeover too", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H23, "2026-12-07", "2026-12-09")] })
    const lanes = g.assignLanes(stays)
    assert.equal(lanes.get("A"), 0)
    assert.equal(lanes.get("B"), 0)
})

test("overlapping stays stack in lanes, and a lane is reused once free", () => {
    const stays = build({
        bookings: [
            booking("A", H23, "2026-12-28", "2027-01-02"),
            booking("B", H23, "2026-12-30", "2027-01-01", "pending"),
            booking("C", H23, "2026-12-31", "2027-01-04"),
            booking("D", H23, "2027-01-02", "2027-01-05"),
        ],
    })
    const lanes = g.assignLanes(stays)
    assert.deepEqual([lanes.get("A"), lanes.get("B"), lanes.get("C"), lanes.get("D")], [0, 1, 2, 0])
})

test("lanes are counted per house", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H22, "2026-12-03", "2026-12-07")] })
    const lanes = g.assignLanes(stays)
    assert.equal(lanes.get("A"), 0)
    assert.equal(lanes.get("B"), 0)
})

// --- Double bookings ---

test("two guests on the same night in one house is a double booking", () => {
    const stays = build({ bookings: [booking("K", H23, "2026-12-28", "2027-01-02"), booking("J", H23, "2026-12-30", "2027-01-01", "pending")] })
    const found = g.doubleBookings(stays)
    assert.equal(found.length, 1)
    assert.deepEqual([found[0].first.id, found[0].second.id, found[0].from, found[0].to, found[0].nights], ["K", "J", "2026-12-30", "2027-01-01", 2])
})

test("an Airbnb Reserved stay on a website stay's nights is a double booking until they are merged", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-20", "2026-12-23")], airbnb: { [H23]: [{ start: "2026-12-20", end: "2026-12-23", summary: "Reserved" }] } })
    assert.equal(stays.length, 2)
    const found = g.doubleBookings(stays)
    assert.deepEqual(found.map((c) => [c.first.id, c.second.id, c.from, c.to, c.nights]), [["A", "airbnb:house-23:2026-12-20:2026-12-23", "2026-12-20", "2026-12-23", 3]])
    assert.deepEqual(Array.from(g.clashNights(stays, H23)), [["2026-12-20", 2], ["2026-12-21", 2], ["2026-12-22", 2]])
})

test("two Airbnb Reserved stays on the same night are not a double booking either", () => {
    const stays = build({ airbnb: { [H23]: [{ start: "2026-12-20", end: "2026-12-23", summary: "Reserved" }, { start: "2026-12-21", end: "2026-12-24", summary: "Reserved" }] } })
    assert.deepEqual(g.doubleBookings(stays), [])
})

test("two website bookings, confirmed and pending, with an Airbnb stay on the same nights: every pair with a website booking", () => {
    const stays = build({
        bookings: [booking("A", H23, "2026-12-20", "2026-12-23"), booking("B", H23, "2026-12-21", "2026-12-22", "pending")],
        airbnb: { [H23]: [{ start: "2026-12-20", end: "2026-12-23", summary: "Reserved" }] },
    })
    const found = g.doubleBookings(stays)
    assert.deepEqual(found.map((c) => [c.first.id, c.second.id]), [
        ["A", "airbnb:house-23:2026-12-20:2026-12-23"],
        ["A", "B"],
        ["airbnb:house-23:2026-12-20:2026-12-23", "B"],
    ])
    assert.deepEqual(Array.from(g.clashNights(stays, H23)), [["2026-12-20", 2], ["2026-12-21", 3], ["2026-12-22", 2]])
})

test("a Not available block on a stay's nights is not a double booking", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-20", "2026-12-23")], airbnb: { [H23]: [{ start: "2026-12-20", end: "2026-12-25", summary: "Airbnb (Not available)" }] } })
    assert.equal(stays.length, 2)
    assert.deepEqual(g.doubleBookings(stays), [])
    assert.equal(g.clashNights(stays, H23).size, 0)
})

test("a same-day changeover is not a double booking", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H23, "2026-12-07", "2026-12-09")] })
    assert.deepEqual(g.doubleBookings(stays), [])
})

test("the same nights in two different houses are not a double booking", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H22, "2026-12-03", "2026-12-07")] })
    assert.deepEqual(g.doubleBookings(stays), [])
})

test("clash nights count every guest on the night", () => {
    const stays = build({
        bookings: [booking("A", H23, "2026-12-28", "2027-01-02"), booking("B", H23, "2026-12-30", "2027-01-01"), booking("C", H23, "2026-12-31", "2027-01-04")],
    })
    const nights = g.clashNights(stays, H23)
    assert.deepEqual(Array.from(nights), [["2026-12-30", 2], ["2026-12-31", 3], ["2027-01-01", 2]])
})

// --- Month and week bars ---

test("December 2026 has five weeks, Sunday first, padded with the months around it", () => {
    const weeks = g.monthWeeks("2026-12")
    assert.equal(weeks.length, 5)
    assert.equal(weeks[0][0].day, "2026-11-29")
    assert.equal(weeks[0][0].inMonth, false)
    assert.equal(weeks[0][2].day, "2026-12-01")
    assert.equal(weeks[4][6].day, "2027-01-02")
})

test("a month starting on Sunday starts on the first cell", () => {
    assert.equal(g.monthWeeks("2026-11")[0][0].day, "2026-11-01")
    assert.equal(g.monthWeeks("2026-02").length, 4)
})

const barsOf = (stays, week, month = "2026-12") => g.weekBars({ week, month, stays, lanes: g.assignLanes(stays), houseOrder: [H23, H22] })

test("a bar runs from the middle of check-in to the middle of checkout, rounded at both ends", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07")] })
    const { bars, slots } = barsOf(stays, g.monthWeeks("2026-12")[0])
    assert.equal(slots, 1)
    assert.deepEqual([bars[0].left, bars[0].width, bars[0].roundLeft, bars[0].roundRight, bars[0].continuesTo], [4.5, 2.5, true, false, null])
    const next = barsOf(stays, g.monthWeeks("2026-12")[1]).bars[0]
    assert.deepEqual([next.left, next.width, next.roundLeft, next.roundRight], [0, 1.5, false, true])
})

test("a stay past the month's end stops square at the edge and says where it continues to", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-28", "2027-01-02")] })
    const bar = barsOf(stays, g.monthWeeks("2026-12")[4]).bars[0]
    // Dec 31 is a Thursday: the month ends at 5 days from Sunday
    assert.deepEqual([bar.left, bar.width, bar.roundRight, bar.continuesTo], [1.5, 3.5, false, "2027-01-02"])
})

test("a stay begun before the month starts square at the month's first day", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-11-28", "2026-12-03")] })
    const bar = barsOf(stays, g.monthWeeks("2026-12")[0]).bars[0]
    assert.deepEqual([bar.left, bar.roundLeft, bar.roundRight], [2, false, true])
})

test("stays outside the week are not drawn in it", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-14", "2026-12-16")] })
    assert.equal(barsOf(stays, g.monthWeeks("2026-12")[0]).bars.length, 0)
})

test("overlapping stays in one week take separate rows; the row count grows", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-28", "2027-01-02"), booking("B", H23, "2026-12-30", "2027-01-01", "pending")] })
    const { bars, slots } = barsOf(stays, g.monthWeeks("2026-12")[4])
    assert.equal(slots, 2)
    assert.deepEqual(bars.map((b) => b.slot), [0, 1])
})

test("in Both houses view, House 23's rows come before House 22's", () => {
    const stays = build({ bookings: [booking("B", H22, "2026-12-05", "2026-12-08"), booking("A", H23, "2026-12-03", "2026-12-07")] })
    const { bars, slots } = barsOf(stays, g.monthWeeks("2026-12")[0])
    assert.equal(slots, 2)
    assert.equal(bars.find((b) => b.stay.id === "A").slot, 0)
    assert.equal(bars.find((b) => b.stay.id === "B").slot, 1)
})

// --- Coming up ---

const blockedOf = (list) => ({ [H23]: list })

test("coming up: confirmed stays, Airbnb stays and hand-blocked runs from today on, earliest first", () => {
    const stays = build({
        bookings: [booking("A", H23, "2026-12-17", "2026-12-21"), booking("P", H23, "2026-12-22", "2026-12-24", "pending"), booking("Old", H23, "2026-12-01", "2026-12-05")],
        airbnb: { [H23]: [{ start: "2026-12-26", end: "2026-12-28", summary: "Reserved" }] },
    })
    const blocked = blockedOf(["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-24", "2026-12-25", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
    const rows = g.comingUp({ stays, blocked, houses: [H23], today: "2026-12-19" })
    assert.deepEqual(rows.map((r) => [r.kind, r.start, r.end, r.nights, r.now]), [
        ["stay", "2026-12-19", "2026-12-21", 2, true],
        ["blocked", "2026-12-24", "2026-12-26", 2, false],
        ["stay", "2026-12-26", "2026-12-28", 2, false],
    ])
})

test("coming up: a stay that checks out today is over", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-15", "2026-12-19")] })
    assert.deepEqual(g.comingUp({ stays, blocked: {}, houses: [H23], today: "2026-12-19" }), [])
})

test("coming up in both houses keeps each house's rows, House 23 first on the same day", () => {
    const stays = build({ bookings: [booking("B", H22, "2026-12-22", "2026-12-24"), booking("A", H23, "2026-12-22", "2026-12-23")] })
    const rows = g.comingUp({ stays, blocked: {}, houses: [H23, H22], today: "2026-12-19" })
    assert.deepEqual(rows.map((r) => r.house), [H23, H22])
})

test("when text: Now, Tomorrow, in N days", () => {
    assert.equal(g.whenText("2026-12-19", "2026-12-19"), "Now")
    assert.equal(g.whenText("2026-12-10", "2026-12-19"), "Now")
    assert.equal(g.whenText("2026-12-20", "2026-12-19"), "Tomorrow")
    assert.equal(g.whenText("2026-12-28", "2026-12-19"), "in 9 days")
})

// --- Stay panel ---

test("previous stay: the guest stay that ends last before check-in, same house, pending and closed ignored", () => {
    const stays = build({
        bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H23, "2026-12-09", "2026-12-12"), booking("P", H23, "2026-12-12", "2026-12-13", "pending"), booking("X", H22, "2026-12-14", "2026-12-15"), booking("C", H23, "2026-12-15", "2026-12-18")],
        airbnb: { [H23]: [{ start: "2026-12-13", end: "2026-12-14", summary: "Airbnb (Not available)" }] },
    })
    const c = stays.find((s) => s.id === "C")
    assert.equal(g.previousStay(c, stays).id, "B")
    assert.equal(g.previousStay(stays.find((s) => s.id === "A"), stays), null)
})

test("default stay: under way today, else next to arrive", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-07"), booking("B", H23, "2026-12-18", "2026-12-21"), booking("C", H23, "2026-12-25", "2026-12-27")] })
    assert.equal(g.defaultStay(stays, "2026-12-19").id, "B")
    assert.equal(g.defaultStay(stays, "2026-12-22").id, "C")
    assert.equal(g.defaultStay(stays, "2027-02-01").id, "C")
    assert.equal(g.defaultStay([], "2026-12-19"), null)
})

// --- Block dates mode ---

test("picked nights split into ones to block and ones to unblock", () => {
    const { toBlock, toUnblock } = g.splitPicked(["2026-12-22", "2026-12-20", "2026-12-21", "2026-12-20"], new Set(["2026-12-21"]))
    assert.deepEqual(toBlock, ["2026-12-20", "2026-12-22"])
    assert.deepEqual(toUnblock, ["2026-12-21"])
})

test("pickable: this month, today or later, not Airbnb, not a confirmed booking's", () => {
    const args = { month: "2026-12", today: "2026-12-19", airbnbDates: new Set(["2026-12-25"]), heldByBooking: new Set(["2026-12-28"]) }
    assert.equal(g.isPickable("2026-12-19", args), true)
    assert.equal(g.isPickable("2026-12-18", args), false)
    assert.equal(g.isPickable("2026-12-25", args), false)
    assert.equal(g.isPickable("2026-12-28", args), false)
    assert.equal(g.isPickable("2027-01-02", args), false)
})

test("booked nights are the confirmed website stays' nights only", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-03", "2026-12-05"), booking("P", H23, "2026-12-07", "2026-12-08", "pending")], airbnb: { [H23]: [{ start: "2026-12-10", end: "2026-12-11", summary: "Reserved" }] } })
    assert.deepEqual(Array.from(g.bookedNights(stays, H23)), ["2026-12-03", "2026-12-04"])
})

test("select all blocked picks the month's hand-blocked nights from today on, not a booking's", () => {
    const blocked = ["2026-12-10", "2026-12-20", "2026-12-21", "2026-12-28", "2027-01-03"]
    assert.deepEqual(g.blockedByHandInMonth("2026-12", "2026-12-19", blocked, new Set(["2026-12-28"])), ["2026-12-20", "2026-12-21"])
})

test("nights taken in a month: blocked and Airbnb nights, each once", () => {
    assert.equal(g.nightsTaken("2026-12", ["2026-12-01", "2026-12-02", "2027-01-01"], ["2026-12-02", "2026-12-03"]), 3)
    assert.equal(g.daysInMonth("2026-12"), 31)
    assert.equal(g.daysInMonth("2028-02"), 29)
})

test("nights taken also counts a confirmed booking's night with no blocked row (the lost Dec 12)", () => {
    const blocked = ["2026-12-10", "2026-12-11"]
    // Booking 10 -> 13 holds 10, 11, 12; the row for 12 is missing
    const held = ["2026-12-10", "2026-12-11", "2026-12-12"]
    assert.equal(g.nightsTaken("2026-12", blocked, [], held), 3)
    assert.deepEqual(Array.from(g.takenNightsOf("2026-12", blocked, ["2026-12-20"], held)).sort(), ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-20"])
    // Held nights of other months are left out
    assert.equal(g.nightsTaken("2026-12", [], [], ["2026-11-30", "2027-01-01"]), 0)
})

test("control: without booked nights the count is what it was", () => {
    assert.equal(g.nightsTaken("2026-12", ["2026-12-01", "2026-12-02", "2027-01-01"], ["2026-12-02", "2026-12-03"], []), 3)
})

test("night state: taken in every house shown; free only with nothing taken or drawn", () => {
    const list = build({ bookings: [booking("C", H23, "2026-11-29", "2026-11-30"), booking("P", H23, "2026-11-19", "2026-11-20", "pending")] })
    const takenOf = { [H23]: new Set(["2026-11-29"]), [H22]: new Set(["2026-11-29", "2026-11-30"]) }
    // Checkout morning: the night of the 30th is free in house 23 (November's case)
    assert.deepEqual(g.nightState("2026-11-29", [H23], takenOf, list), { taken: true, free: false })
    assert.deepEqual(g.nightState("2026-11-30", [H23], takenOf, list), { taken: false, free: true })
    // A pending booking's night: not taken, not free
    assert.deepEqual(g.nightState("2026-11-19", [H23], takenOf, list), { taken: false, free: false })
    // Both houses: taken only if taken in both, free only if free in both
    assert.deepEqual(g.nightState("2026-11-29", [H23, H22], takenOf, list), { taken: true, free: false })
    assert.deepEqual(g.nightState("2026-11-30", [H23, H22], takenOf, list), { taken: false, free: false })
    assert.deepEqual(g.nightState("2026-11-03", [H23, H22], takenOf, list), { taken: false, free: true })
})

// --- Airbnb double bookings and merges (the Calendar's merge card) ---

const RES = (start, end) => ({ start, end, summary: "Reserved" })
const NA = (start, end) => ({ start, end, summary: "Airbnb (Not available)" })
const buildL = (args, links) => g.buildStays({ bookings: [], airbnb: {}, blocked: {}, houses: [H23, H22], ...args, links })

test("a pending website booking and an Airbnb Reserved stay on the same night are a double booking too", () => {
    const stays = build({ bookings: [booking("P", H23, "2026-12-20", "2026-12-22", "pending")], airbnb: { [H23]: [RES("2026-12-21", "2026-12-23")] } })
    assert.deepEqual(g.doubleBookings(stays).map((c) => [c.first.id, c.second.id, c.nights]), [["P", "airbnb:house-23:2026-12-21:2026-12-23", 1]])
})

test("a merged Airbnb reservation is not drawn: the booking stands for it, carries the link, and there is no clash", () => {
    const stays = buildL({ bookings: [booking("A", H23, "2026-12-18", "2026-12-26")], airbnb: { [H23]: [RES("2026-12-19", "2026-12-26")] } }, { [H23]: { "2026-12-19:2026-12-26": "A" } })
    assert.deepEqual(ids(stays), ["A"])
    assert.equal(stays[0].linkedEvent, "2026-12-19:2026-12-26")
    assert.deepEqual(g.doubleBookings(stays), [])
    assert.equal(g.clashNights(stays, H23).size, 0)
})

test("a link is ignored when its booking isn't drawn (cancelled), or is in the other house: the reservation shows again", () => {
    const cancelled = buildL({ bookings: [booking("A", H23, "2026-12-19", "2026-12-26", "cancelled")], airbnb: { [H23]: [RES("2026-12-19", "2026-12-26")] } }, { [H23]: { "2026-12-19:2026-12-26": "A" } })
    assert.deepEqual(ids(cancelled), ["airbnb:house-23:2026-12-19:2026-12-26"])
    const other = buildL({ bookings: [booking("B", H22, "2026-12-19", "2026-12-26")], airbnb: { [H23]: [RES("2026-12-19", "2026-12-26")] } }, { [H23]: { "2026-12-19:2026-12-26": "B" } })
    assert.deepEqual(ids(other).sort(), ["B", "airbnb:house-23:2026-12-19:2026-12-26"])
    assert.equal(other.find((s) => s.id === "B").linkedEvent, undefined)
})

test("if Airbnb moves a merged stay, its dates no longer match the link: the clash comes back", () => {
    const stays = buildL({ bookings: [booking("A", H23, "2026-12-19", "2026-12-26")], airbnb: { [H23]: [RES("2026-12-20", "2026-12-26")] } }, { [H23]: { "2026-12-19:2026-12-26": "A" } })
    assert.equal(stays.length, 2)
    assert.equal(g.doubleBookings(stays).length, 1)
})

test("a link only hides Reserved events, never Not available nights", () => {
    const stays = buildL({ bookings: [booking("P", H23, "2026-12-19", "2026-12-21", "pending")], airbnb: { [H23]: [NA("2026-12-22", "2026-12-24")] } }, { [H23]: { "2026-12-22:2026-12-24": "P" } })
    assert.deepEqual(ids(stays), ["P", "airbnb:house-23:2026-12-22:2026-12-24"])
})

test("merge pair: a website booking and an Airbnb reservation, either order; two bookings are not one", () => {
    const stays = build({ bookings: [booking("A", H23, "2026-12-20", "2026-12-23"), booking("B", H23, "2026-12-21", "2026-12-22")], airbnb: { [H23]: [RES("2026-12-19", "2026-12-21")] } })
    const pairs = g.doubleBookings(stays).map(g.mergePair)
    assert.deepEqual(pairs.map((p) => p && [p.booking.id, p.event.id]), [["A", "airbnb:house-23:2026-12-19:2026-12-21"], null])
})

test("Not available: nights blocked here or held by a confirmed booking are left out; the rest is drawn, keeping the event's key", () => {
    const stays = build({
        bookings: [booking("C", H22, "2026-12-25", "2026-12-28")],
        airbnb: { [H22]: [NA("2026-12-26", "2027-01-01")] },
    })
    // Dec 26 and 27 are C's (confirmed, not even blocked here): only Dec 28 → Jan 1 shows
    const closed = stays.filter((s) => s.kind === "closed")
    assert.deepEqual(closed.map((s) => [s.id, s.checkIn, s.checkOut, s.eventKey]), [["airbnb:house-22:2026-12-28:2027-01-01", "2026-12-28", "2027-01-01", "2026-12-26:2027-01-01"]])
})

test("Not available: a pending booking's nights are not ours yet, so they stay grey; a blocked night in the middle splits the bar", () => {
    const pending = build({ bookings: [booking("P", H23, "2026-12-20", "2026-12-22", "pending")], airbnb: { [H23]: [NA("2026-12-20", "2026-12-22")] } })
    assert.deepEqual(pending.filter((s) => s.kind === "closed").map((s) => [s.checkIn, s.checkOut]), [["2026-12-20", "2026-12-22"]])
    const split = build({ airbnb: { [H23]: [NA("2026-12-20", "2026-12-25")] }, blocked: { [H23]: ["2026-12-22"] } })
    assert.deepEqual(split.map((s) => [s.checkIn, s.checkOut, s.eventKey]), [
        ["2026-12-20", "2026-12-22", "2026-12-20:2026-12-25"],
        ["2026-12-23", "2026-12-25", "2026-12-20:2026-12-25"],
    ])
})

test("needs a look: Not available nights from today on, unless left open on purpose; never a past piece or a guest", () => {
    const stays = build({ airbnb: { [H23]: [NA("2026-12-10", "2026-12-12"), NA("2026-12-20", "2026-12-23"), RES("2026-12-24", "2026-12-26")] } })
    const today = "2026-12-19"
    const look = (dismissed = []) => stays.filter((s) => g.needsLook(s, today, new Set(dismissed))).map((s) => s.id)
    assert.deepEqual(look(), ["airbnb:house-23:2026-12-20:2026-12-23"])
    assert.deepEqual(look(["2026-12-20:2026-12-23"]), [])
    // Under way today counts; one that ended today doesn't
    const now = build({ airbnb: { [H23]: [NA("2026-12-18", "2026-12-20"), NA("2026-12-15", "2026-12-19")] } })
    assert.deepEqual(now.filter((s) => g.needsLook(s, today, new Set())).map((s) => s.id), ["airbnb:house-23:2026-12-18:2026-12-20"])
})

test("buildStays without links draws as before: Reserved shown, untouched Not available whole", () => {
    const stays = build({ airbnb: { [H23]: [RES("2026-12-01", "2026-12-03"), NA("2026-12-05", "2026-12-07")] } })
    assert.deepEqual(stays.map((s) => [s.id, s.kind, s.checkIn, s.checkOut]), [
        ["airbnb:house-23:2026-12-01:2026-12-03", "reserved", "2026-12-01", "2026-12-03"],
        ["airbnb:house-23:2026-12-05:2026-12-07", "closed", "2026-12-05", "2026-12-07"],
    ])
})

// --- Airbnb's booking window: the far "Not available" stretch is not a stay

const tailEvent = { start: "2027-09-15", end: "2028-12-19", summary: "Airbnb (Not available)" }
const soonClosed = { start: "2026-12-27", end: "2026-12-29", summary: "Airbnb (Not available)" }
const farReserved = { start: "2028-01-10", end: "2028-01-12", summary: "Reserved" }
const windowStays = (blocked = []) =>
    g.buildStays({ bookings: [], airbnb: { "house-23": [tailEvent, soonClosed, farReserved] }, blocked: { "house-23": blocked }, houses: ["house-23"] })

test("booking window: the stretch running a year or more past today is left out of Coming up", () => {
    const rows = g.comingUp({ stays: windowStays(), blocked: { "house-23": [] }, houses: ["house-23"], today: "2026-12-19" })
    assert.deepEqual(rows.map((r) => [r.stay.kind, r.start, r.end]), [
        ["closed", "2026-12-27", "2026-12-29"],
        ["reserved", "2028-01-10", "2028-01-12"],
    ])
})

test("booking window: it never asks for a look; nights closed soon still do (control)", () => {
    const stays = windowStays()
    const tail = stays.find((s) => s.eventKey === "2027-09-15:2028-12-19")
    const soon = stays.find((s) => s.eventKey === "2026-12-27:2026-12-29")
    assert.equal(g.needsLook(tail, "2026-12-19", new Set()), false)
    assert.equal(g.needsLook(soon, "2026-12-19", new Set()), true)
    assert.equal(g.pastBookingWindow(tail, "2026-12-19"), true)
    assert.equal(g.pastBookingWindow(soon, "2026-12-19"), false)
})

test("booking window: every piece of the stretch counts, even when our blocked nights split it", () => {
    const stays = windowStays(["2027-10-01"]).filter((s) => s.eventKey === "2027-09-15:2028-12-19")
    assert.equal(stays.length, 2)
    for (const s of stays) assert.equal(g.pastBookingWindow(s, "2026-12-19"), true)
})

test("booking window: only 'Not available' counts; a far Airbnb reservation and the month's grey bars stay", () => {
    const stays = windowStays()
    assert.equal(g.pastBookingWindow(stays.find((s) => s.kind === "reserved"), "2026-12-19"), false)
    assert.ok(stays.some((s) => s.eventKey === "2027-09-15:2028-12-19"), "still drawn on the month")
    assert.equal(g.BOOKING_WINDOW_DAYS, 365)
    // A closed stretch ending 364 days out is still treated as nights closed by hand
    const edge = { id: "x", house: "house-23", kind: "closed", checkIn: "2027-11-01", checkOut: "2027-12-18", status: "closed", guestName: null, guests: null, eventKey: "2027-11-01:2027-12-18" }
    assert.equal(g.pastBookingWindow(edge, "2026-12-19"), false)
})
