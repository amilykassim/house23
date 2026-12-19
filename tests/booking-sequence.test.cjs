// The Bookings page's "By calendar" order: lib/booking-sequence.ts.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { compareByStay, stayLinks, firstCurrentIndex } = require("../lib/booking-sequence.ts")

const bk = (id, house, checkIn, checkOut, status = "confirmed") => ({ id, house, guestName: `Guest ${id}`, checkIn, checkOut, status })

test("calendar order is by check-in, then house, check-out and id, across a year end", () => {
    const list = [
        bk("BK-4", "house-23", "2027-01-02", "2027-01-04"),
        bk("BK-3", "house-23", "2026-12-28", "2027-01-01"),
        bk("BK-2", "house-23", "2026-12-19", "2026-12-22"),
        bk("BK-1", "house-22", "2026-12-19", "2026-12-22"),
        bk("BK-5", "house-22", "2026-12-19", "2026-12-20"),
    ]
    assert.deepEqual(list.sort(compareByStay).map((b) => b.id), ["BK-5", "BK-1", "BK-2", "BK-3", "BK-4"])
})

test("links: same-day changeover, empty nights and overlaps, per house", () => {
    const links = stayLinks([
        bk("A", "house-23", "2026-12-14", "2026-12-16"),
        bk("B", "house-23", "2026-12-16", "2026-12-18"), // changeover after A
        bk("C", "house-23", "2026-12-21", "2026-12-23"), // 3 empty nights after B
        bk("D", "house-23", "2026-12-22", "2026-12-24", "pending"), // overlaps C by 1
        bk("X", "house-22", "2026-12-15", "2026-12-17"), // first in its house
    ])
    assert.equal(links.has("A"), false)
    assert.equal(links.has("X"), false)
    assert.deepEqual(links.get("B"), { previousId: "A", previousGuest: "Guest A", gapNights: 0 })
    assert.deepEqual(links.get("C"), { previousId: "B", previousGuest: "Guest B", gapNights: 3 })
    assert.deepEqual(links.get("D"), { previousId: "C", previousGuest: "Guest C", gapNights: -1 })
})

test("cancelled bookings get no link and are never the previous stay", () => {
    const links = stayLinks([
        bk("A", "house-23", "2026-12-01", "2026-12-03"),
        bk("Z", "house-23", "2026-12-03", "2026-12-10", "cancelled"),
        bk("B", "house-23", "2026-12-05", "2026-12-06"),
    ])
    assert.equal(links.has("Z"), false)
    assert.deepEqual(links.get("B"), { previousId: "A", previousGuest: "Guest A", gapNights: 2 })
})

test("a short stay inside a long one: the next stay follows whichever checks out last", () => {
    const links = stayLinks([
        bk("LONG", "house-23", "2026-12-01", "2026-12-10"),
        bk("SHORT", "house-23", "2026-12-02", "2026-12-03"),
        bk("NEXT", "house-23", "2026-12-10", "2026-12-12"),
    ])
    assert.equal(links.get("SHORT").gapNights, -8)
    assert.deepEqual(links.get("NEXT"), { previousId: "LONG", previousGuest: "Guest LONG", gapNights: 0 })
})

test("stayLinks leaves its input's order alone", () => {
    const list = [bk("B", "house-23", "2026-12-05", "2026-12-06"), bk("A", "house-23", "2026-12-01", "2026-12-03")]
    stayLinks(list)
    assert.deepEqual(list.map((b) => b.id), ["B", "A"])
})

test("firstCurrentIndex: first stay not over by today; one checking out today is over", () => {
    const sorted = [
        bk("A", "h", "2026-12-10", "2026-12-12"),
        bk("B", "h", "2026-12-17", "2026-12-19"), // checks out today
        bk("C", "h", "2026-12-18", "2026-12-21"), // in progress
        bk("D", "h", "2026-12-25", "2026-12-27"),
    ]
    assert.equal(firstCurrentIndex(sorted, "2026-12-19"), 2)
    assert.equal(firstCurrentIndex(sorted, "2027-01-01"), 4)
    assert.equal(firstCurrentIndex([], "2026-12-19"), 0)
})
