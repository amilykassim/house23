// The admin's notifications, worked out from plain data (lib/notifications.ts):
// what each one says, where it opens, and which ones the present state calls
// for. Guest names are invented.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const n = require("../lib/notifications.ts")

const HOUSES = ["house-23", "house-22"]
// 10:00 in Kigali on Mon 21 Dec 2026
const NOW = Date.parse("2026-12-21T08:00:00Z")
const input = (over = {}) => ({ bookings: [], airbnb: {}, blocked: {}, links: {}, reads: {}, houses: HOUSES, now: NOW, ...over })
const booking = (over = {}) => ({ id: "BK-101", house: "house-23", guestName: "Aline K.", guests: 2, checkIn: "2027-01-10", checkOut: "2027-01-13", status: "confirmed", ...over })
const kinds = (list) => list.map((d) => d.kind)

test("booking request: names the house, guest, first night, nights and francs, and opens the booking on the Calendar", () => {
    const d = n.bookingRequestNotice({ id: "BK-023", house: "house-23", guestName: "Aline K.", checkIn: "2026-12-24", checkOut: "2026-12-27", nights: 3, totalRwf: 210000 })
    assert.deepEqual(d, {
        key: "booking:BK-023",
        kind: "booking-request",
        title: "Booking request · House 23",
        body: "Aline K. · from {day} · 3 nights · 210,000 RWF",
        href: "/admin/calendar?booking=BK-023",
        day: "2026-12-24",
    })
    // Said from the day it is shown
    assert.equal(n.wording(d, "2026-12-21").body, "Aline K. · from Thursday · 3 nights · 210,000 RWF")
    assert.equal(n.wording(d, "2026-12-23").body, "Aline K. · from tomorrow · 3 nights · 210,000 RWF")
    // No amount given: no "0 RWF"
    assert.equal(n.bookingRequestNotice({ id: "BK-1", house: "house-22", guestName: "Eric N.", checkIn: "2026-12-31", checkOut: "2027-01-01", nights: 1, totalRwf: 0 }).body, "Eric N. · from {day} · 1 night")
})

test("Pennywise expense: one key per Pennywise row; all houses said so", () => {
    assert.deepEqual(n.expenseNotice({ id: "PW-abc", house: "house-23", category: "Cleaning", amountRwf: 15000 }), {
        key: "expense:PW-abc",
        kind: "expense",
        title: "Expense from Pennywise",
        body: "Cleaning · House 23 · 15,000 RWF",
        href: "/admin/expenses",
    })
    assert.equal(n.expenseNotice({ id: "PW-x", house: "all", category: "Internet", amountRwf: 30000 }).body, "Internet · All houses · 30,000 RWF")
})

test("nothing to tell: no notifications", () => {
    assert.deepEqual(n.checkNotifications(input({ reads: { "house-23": [{ at: new Date(NOW - 3_600_000).toISOString(), userAgent: "Airbnb" }] } })), [])
})

test("double booking: a booking over an Airbnb reservation, still to come", () => {
    const out = n.checkNotifications(input({ bookings: [booking()], airbnb: { "house-23": [{ start: "2027-01-12", end: "2027-01-15", summary: "Reserved" }] } }))
    assert.deepEqual(out, [
        {
            key: "clash:house-23:BK-101|airbnb:house-23:2027-01-12:2027-01-15",
            kind: "airbnb-clash",
            title: "Double booking on House 23",
            body: "From {day} · 1 night · overlaps an Airbnb reservation",
            href: "/admin/calendar?booking=BK-101",
            day: "2027-01-12",
        },
    ])
})

test("double booking: two website bookings; merged, past or other-house overlaps are not told", () => {
    const two = n.checkNotifications(input({ bookings: [booking(), booking({ id: "BK-102", checkIn: "2027-01-11", checkOut: "2027-01-12", status: "pending" })] }))
    assert.deepEqual(kinds(two), ["airbnb-clash"])
    assert.equal(n.wording(two[0], "2026-12-21").body, "From Mon 11 Jan · 1 night · two bookings share these nights")

    const ev = { start: "2027-01-10", end: "2027-01-13", summary: "Reserved" }
    // Merged with the reservation: one stay, nothing to tell
    assert.deepEqual(n.checkNotifications(input({ bookings: [booking()], airbnb: { "house-23": [ev] }, links: { "house-23": { "2027-01-10:2027-01-13": "BK-101" } } })), [])
    // Over before today
    const past = { checkIn: "2026-11-01", checkOut: "2026-11-04" }
    assert.deepEqual(n.checkNotifications(input({ bookings: [booking(past)], airbnb: { "house-23": [{ start: "2026-11-02", end: "2026-11-05", summary: "Reserved" }] } })), [])
    // The other house
    assert.deepEqual(n.checkNotifications(input({ bookings: [booking()], airbnb: { "house-22": [ev] } })), [])
    // Cancelled
    assert.deepEqual(n.checkNotifications(input({ bookings: [booking({ status: "cancelled" })], airbnb: { "house-23": [ev] } })), [])
})

test("Airbnb not reading the calendar link: told once per quiet spell, named by the last read", () => {
    const old = new Date(NOW - 6 * 3_600_000).toISOString()
    const out = n.checkNotifications(input({ reads: { "house-23": [{ at: old, userAgent: "Airbnb Calendar" }, { at: new Date(NOW).toISOString(), userAgent: "Google-Calendar" }] } }))
    assert.deepEqual(out, [
        { key: `feed-silent:house-23:${old}`, kind: "feed-silent", title: "Airbnb isn't reading House 23's calendar", body: "Last read 6 hours ago", href: "/admin/calendar?view=house-23" },
    ])
    // Days, past two
    assert.equal(n.checkNotifications(input({ reads: { "house-23": [{ at: new Date(NOW - 72 * 3_600_000).toISOString(), userAgent: "Airbnb" }] } }))[0].body, "Last read 3 days ago")
    // No read by Airbnb kept
    const never = n.checkNotifications(input({ reads: { "house-22": [] } }))
    assert.equal(never[0].key, "feed-silent:house-22:never")
    assert.equal(never[0].body, "No read by Airbnb on record")
    // Under 4 hours, or reads not loaded: nothing
    assert.deepEqual(n.checkNotifications(input({ reads: { "house-23": [{ at: new Date(NOW - 3 * 3_600_000).toISOString(), userAgent: "Airbnb" }] } })), [])
    assert.deepEqual(n.checkNotifications(input({ reads: {} })), [])
})

test("check-ins and check-outs today and tomorrow (Kigali's day): confirmed bookings and Airbnb guests", () => {
    const out = n.checkNotifications(
        input({
            bookings: [
                booking({ id: "BK-1", checkIn: "2026-12-21", checkOut: "2026-12-24" }),
                booking({ id: "BK-2", guestName: "Eric N.", guests: 1, checkIn: "2026-12-18", checkOut: "2026-12-22", house: "house-22" }),
                // Not told: pending, cancelled, the day after tomorrow
                booking({ id: "BK-3", checkIn: "2026-12-22", checkOut: "2026-12-25", status: "pending", house: "house-22" }),
                booking({ id: "BK-4", checkIn: "2026-12-22", checkOut: "2026-12-25", status: "cancelled" }),
                booking({ id: "BK-5", checkIn: "2026-12-25", checkOut: "2026-12-28", house: "house-22" }),
            ],
            airbnb: { "house-23": [{ start: "2026-12-26", end: "2026-12-28", summary: "Reserved" }, { start: "2026-12-22", end: "2026-12-23", summary: "Airbnb (Not available)" }] },
        })
    )
    const today = n.kigaliDay(NOW)
    assert.deepEqual(
        out.map((d) => [d.key, n.wording(d, today).title, d.body, d.href, d.day]),
        [
            ["check-out:BK-2:2026-12-22", "Check-out tomorrow · House 22", "Eric N. · 4 nights", "/admin/calendar?booking=BK-2", "2026-12-22"],
            ["check-in:BK-1:2026-12-21", "Check-in today · House 23", "Aline K. · 2 guests · 3 nights", "/admin/calendar?booking=BK-1", "2026-12-21"],
        ]
    )
    // Read the next day, the same notification says so
    assert.equal(n.wording(out[1], "2026-12-22").title, "Check-in yesterday · House 23")
    // An Airbnb guest arriving tomorrow
    const airbnb = n.checkNotifications(input({ now: Date.parse("2026-12-25T08:00:00Z"), airbnb: { "house-23": [{ start: "2026-12-26", end: "2026-12-28", summary: "Reserved" }] } }))
    assert.deepEqual(airbnb.map((d) => [d.key, n.wording(d, "2026-12-25").title, d.body, d.href]), [
        ["check-in:airbnb:house-23:2026-12-26:2026-12-28:2026-12-26", "Check-in tomorrow · House 23", "Airbnb guest · 2 nights", "/admin/calendar?view=house-23"],
    ])
})

test("Kigali's day, not the server's: 23:30 UTC is already the next day", () => {
    assert.equal(n.kigaliDay(Date.parse("2026-12-21T21:59:00Z")), "2026-12-21")
    assert.equal(n.kigaliDay(Date.parse("2026-12-21T22:00:00Z")), "2026-12-22")
    const late = n.checkNotifications(input({ now: Date.parse("2026-12-21T23:30:00Z"), bookings: [booking({ checkIn: "2026-12-23", checkOut: "2026-12-25" })] }))
    assert.deepEqual(kinds(late), ["check-in"])
})

test("the same state gives the same keys, so saving twice tells once", () => {
    const state = input({
        bookings: [booking({ checkIn: "2026-12-21", checkOut: "2026-12-24" })],
        airbnb: { "house-23": [{ start: "2026-12-22", end: "2026-12-26", summary: "Reserved" }] },
        reads: { "house-22": [] },
    })
    const a = n.checkNotifications(state).map((d) => d.key)
    const b = n.checkNotifications({ ...state, now: NOW + 30 * 60_000 }).map((d) => d.key)
    assert.deepEqual(a, b)
    assert.equal(new Set(a).size, a.length)
    assert.deepEqual(kinds(n.checkNotifications(state)).sort(), ["airbnb-clash", "check-in", "check-in", "feed-silent"]) // the booking today, the Airbnb guest tomorrow
})

test("when: now, minutes, hours, yesterday, then the date", () => {
    const at = (ms) => new Date(NOW - ms).toISOString()
    assert.equal(n.ago(at(10_000), NOW), "now")
    assert.equal(n.ago(at(4 * 60_000), NOW), "4 min")
    assert.equal(n.ago(at(2 * 3_600_000), NOW), "2 h")
    assert.equal(n.ago(at(26 * 3_600_000), NOW), "Yesterday")
    assert.equal(n.ago("2026-12-18T08:00:00Z", NOW), "18 Dec")
    assert.equal(n.ago("not a date", NOW), "")
})

test("Calendar address: a booking, or a known house; anything else opens nothing", () => {
    assert.deepEqual(n.readCalendarTarget("?booking=BK-023", HOUSES), { booking: "BK-023" })
    assert.deepEqual(n.readCalendarTarget("?view=house-22", HOUSES), { view: "house-22" })
    assert.equal(n.readCalendarTarget("?view=house-99", HOUSES), null)
    assert.equal(n.readCalendarTarget("", HOUSES), null)
    // The New booking form's links are not taken for a target
    assert.equal(n.readCalendarTarget("?house=house-23&checkIn=2027-01-01&checkOut=2027-01-03", HOUSES), null)
    assert.equal(n.readCalendarTarget("?add=1", HOUSES), null)
})

test("days as people say them: today, tomorrow, yesterday, the weekday this week, next week, then the date", () => {
    const today = "2026-12-21" // a Monday
    assert.equal(n.relativeDay("2026-12-21", today), "today")
    assert.equal(n.relativeDay("2026-12-22", today), "tomorrow")
    assert.equal(n.relativeDay("2026-12-20", today), "yesterday")
    assert.equal(n.relativeDay("2026-12-23", today), "Wednesday")
    assert.equal(n.relativeDay("2026-12-27", today), "Sunday")
    assert.equal(n.relativeDay("2026-12-28", today), "next Mon 28 Dec")
    assert.equal(n.relativeDay("2027-01-03", today), "next Sun 3 Jan")
    assert.equal(n.relativeDay("2027-01-04", today), "Mon 4 Jan")
    assert.equal(n.relativeDay("2026-12-18", today), "Fri 18 Dec")
    // Across a month and a year end
    assert.equal(n.relativeDay("2027-01-01", "2026-12-31"), "tomorrow")
})

test("wording: only notifications with a day change; older ones saved with fixed words show as saved", () => {
    assert.deepEqual(n.wording({ title: "Check-in {day} · House 23", body: "x", day: "2026-12-22" }, "2026-12-21"), { title: "Check-in tomorrow · House 23", body: "x" })
    assert.deepEqual(n.wording({ title: "Check-in Mon 21 Dec · House 22", body: "y", day: null }, "2026-12-21"), { title: "Check-in Mon 21 Dec · House 22", body: "y" })
    assert.deepEqual(n.wording({ title: "Expense from Pennywise", body: "Cleaning" }, "2026-12-21"), { title: "Expense from Pennywise", body: "Cleaning" })
})
