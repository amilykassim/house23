// lib/airbnb-merge.ts: what the Calendar's merge card works out and sends.
// Guest names here are invented.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const m = require("../lib/airbnb-merge.ts")

function fakeServer(respond = () => ({})) {
    const sent = []
    const fetcher = async (url, init = {}) => {
        sent.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined })
        const r = respond(url, init) || {}
        return { ok: r.ok ?? true, status: r.status ?? 200, json: async () => r.json ?? {} }
    }
    return { sent, fetcher }
}

// --- What is stored ---

test("stored links: unknown shapes read as nothing; bad keys and ids are dropped; dismissals sorted, each once", () => {
    assert.deepEqual(m.readHouseLinks(undefined), { links: {}, dismissed: [] })
    assert.deepEqual(m.readHouseLinks(null), { links: {}, dismissed: [] })
    assert.deepEqual(m.readHouseLinks("x"), { links: {}, dismissed: [] })
    assert.deepEqual(
        m.readHouseLinks({
            links: { "2026-12-19:2026-12-26": "BK-1", "nope": "BK-2", "2026-12-26:2026-12-19": "BK-3", "2026-12-01:2026-12-02": 5 },
            dismissed: ["2026-12-28:2027-01-01", "2026-12-28:2027-01-01", "2026-12-02:2026-12-03", 7, "bad"],
        }),
        { links: { "2026-12-19:2026-12-26": "BK-1" }, dismissed: ["2026-12-02:2026-12-03", "2026-12-28:2027-01-01"] }
    )
})

test("a booking stands for one Airbnb event: linking it again moves the link; other links stay", () => {
    const start = { links: { "2026-12-01:2026-12-03": "BK-1", "2026-12-05:2026-12-07": "BK-2" }, dismissed: ["2026-12-09:2026-12-10"] }
    const moved = m.withLink(start, "2026-12-02:2026-12-03", "BK-1")
    assert.deepEqual(moved, { links: { "2026-12-05:2026-12-07": "BK-2", "2026-12-02:2026-12-03": "BK-1" }, dismissed: ["2026-12-09:2026-12-10"] })
    assert.deepEqual(m.withLink(moved, "2026-12-02:2026-12-03", "BK-1"), moved, "linking twice is the same as once")
    assert.deepEqual(m.withoutBooking(moved, "BK-1"), { links: { "2026-12-05:2026-12-07": "BK-2" }, dismissed: ["2026-12-09:2026-12-10"] })
    assert.deepEqual(m.withoutBooking(m.withoutBooking(moved, "BK-1"), "BK-1"), m.withoutBooking(moved, "BK-1"))
})

test("dismiss and undismiss, each safe to repeat", () => {
    const none = { links: {}, dismissed: [] }
    const once = m.withDismissed(none, "2026-12-28:2027-01-01", true)
    assert.deepEqual(once.dismissed, ["2026-12-28:2027-01-01"])
    assert.deepEqual(m.withDismissed(once, "2026-12-28:2027-01-01", true), once)
    assert.deepEqual(m.withDismissed(once, "2026-12-28:2027-01-01", false), none)
    assert.deepEqual(m.withDismissed(none, "2026-12-28:2027-01-01", false), none)
})

// --- Money ---

test("paid nights leave free nights out but keep at least one", () => {
    assert.equal(m.paidNights(8), 8)
    assert.equal(m.paidNights(8, 1), 7)
    assert.equal(m.paidNights(2, 5), 1)
    assert.equal(m.paidNights(1, 0), 1)
})

test("the card fills in what was paid a night", () => {
    assert.equal(m.nightlyRwf({ nights: 8, totalRwf: 585000 }), 73125)
    assert.equal(m.nightlyRwf({ nights: 3, freeNights: 1, totalRwf: 150000 }), 75000)
})

test("merge total: same nights and price untouched keep the exact amount paid", () => {
    const booking = { nights: 3, totalRwf: 200000 }
    // 200000 / 3 doesn't divide: rounding the nightly rate must not change the total
    assert.equal(m.mergeTotal({ booking, checkIn: "2026-12-20", checkOut: "2026-12-23", priceRwf: null }), 200000)
})

test("merge total: other nights follow the old nightly rate; a typed price sets it", () => {
    const booking = { nights: 8, totalRwf: 585000 }
    assert.equal(m.mergeTotal({ booking, checkIn: "2026-12-19", checkOut: "2026-12-26", priceRwf: null }), 511875)
    assert.equal(m.mergeTotal({ booking, checkIn: "2026-12-19", checkOut: "2026-12-26", priceRwf: 70000 }), 490000)
    const withFree = { nights: 3, freeNights: 1, totalRwf: 150000 }
    assert.equal(m.mergeTotal({ booking: withFree, checkIn: "2026-12-20", checkOut: "2026-12-24", priceRwf: null }), 225000)
})

test("typed amounts: separators and RWF are fine; empty, zero or words are not", () => {
    assert.equal(m.parseRwf("73,125"), 73125)
    assert.equal(m.parseRwf("73 125 RWF"), 73125)
    assert.equal(m.parseRwf(""), null)
    assert.equal(m.parseRwf("0"), null)
    assert.equal(m.parseRwf("abc"), null)
})

// --- Requests ---

test("merge: POST /api/airbnb-links with action merge and the card's fields", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: { booking: { id: "BK-1" }, house: "house-23", links: { links: {}, dismissed: [] } } }))
    const body = { house: "house-23", start: "2026-12-19", end: "2026-12-26", bookingId: "BK-1", checkIn: "2026-12-19", checkOut: "2026-12-26", guestName: "Aline M.", guests: 2, totalRwf: 511875 }
    const res = await m.postMerge(fetcher, body)
    assert.deepEqual(sent, [{ url: "/api/airbnb-links", method: "POST", body: { action: "merge", ...body } }])
    assert.equal(res.booking.id, "BK-1")
})

test("a refused merge rejects with the server's reason, so the card can say it", async () => {
    const { fetcher } = fakeServer(() => ({ ok: false, status: 409, json: { error: "Some of the selected dates are not available" } }))
    await assert.rejects(m.postMerge(fetcher, {}), /Some of the selected dates are not available/)
    const { fetcher: down } = fakeServer(() => ({ ok: false, status: 500, json: {} }))
    await assert.rejects(m.postMerge(down, {}), /Request failed \(500\)/)
})

test("unlink, dismiss and undismiss send their action; cancel from the card is a silent PATCH", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: {} }))
    await m.postUnlink(fetcher, "house-23", "BK-1")
    await m.postDismiss(fetcher, "house-22", "2026-12-28:2027-01-01", true)
    await m.postDismiss(fetcher, "house-22", "2026-12-28:2027-01-01", false)
    await m.cancelBookingSilently(fetcher, "BK-2")
    assert.deepEqual(sent, [
        { url: "/api/airbnb-links", method: "POST", body: { action: "unlink", house: "house-23", bookingId: "BK-1" } },
        { url: "/api/airbnb-links", method: "POST", body: { action: "dismiss", house: "house-22", start: "2026-12-28", end: "2027-01-01" } },
        { url: "/api/airbnb-links", method: "POST", body: { action: "undismiss", house: "house-22", start: "2026-12-28", end: "2027-01-01" } },
        { url: "/api/bookings", method: "PATCH", body: { id: "BK-2", status: "cancelled", silent: true } },
    ])
})

test("reading links: each house normalised; a failed read rejects so the page keeps what it had", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: { houses: { "house-23": { links: { "2026-12-19:2026-12-26": "BK-1" } }, "house-22": null } } }))
    assert.deepEqual(await m.readAirbnbLinks(fetcher), {
        "house-23": { links: { "2026-12-19:2026-12-26": "BK-1" }, dismissed: [] },
        "house-22": { links: {}, dismissed: [] },
    })
    assert.deepEqual(sent, [{ url: "/api/airbnb-links", method: "GET", body: undefined }])
    const { fetcher: down } = fakeServer(() => ({ ok: false, status: 401 }))
    await assert.rejects(m.readAirbnbLinks(down))
})
