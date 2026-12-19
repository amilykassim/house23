// The host's note on a booking (lib/booking-note.ts, POST and PATCH
// /api/bookings), and the nights the Calendar lets a new booking start on
// (lib/new-booking.ts), both on a real database.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
// The fake Resend records what would be sent; a key makes the email code try
process.env.RESEND_API_KEY = "test-key"
require("./helpers/ts-loader.cjs")
const { test, after } = require("node:test")
const assert = require("node:assert/strict")
const { cleanNote, NOTE_MAX } = require("../lib/booking-note.ts")
const { takenForNewBooking, nightsInICal, nextDay } = require("../lib/new-booking.ts")

const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)
const resend = globalThis.__fakeResend

let pgClient
async function sql(text, params) {
    if (!pgClient) {
        const { Client } = require("pg")
        pgClient = new Client({ connectionString: TEST_DB })
        await pgClient.connect()
    }
    return (await pgClient.query(text, params)).rows
}
after(async () => {
    await pgClient?.end()
    await globalThis.pgPool?.end()
})

async function call(method, body, { auth = true, query = "" } = {}) {
    const { NextRequest } = require("next/server")
    const route = require("../app/api/bookings/route.ts")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest(`http://localhost/api/bookings${query}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await route[method](request)
    return { status: response.status, json: await response.json() }
}

// Every column of every booking, and the blocked nights: what must not move when only a note changes
const everything = async () => ({
    bookings: await sql(`SELECT id, house, house_name, guest_name, guest_email, guest_phone, to_char(check_in, 'YYYY-MM-DD') AS check_in,
                                to_char(check_out, 'YYYY-MM-DD') AS check_out, nights, free_nights, guests, price_per_night, cleaning_fee,
                                service_fee, total, total_rwf, momo_transaction_id, special_requests, note, status, source, created_at
                         FROM bookings ORDER BY id`),
    blocked: await sql(`SELECT house, to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates ORDER BY house, date`),
    guide: await sql(`SELECT code, booking_id FROM guide_access ORDER BY code`),
})
const noteOf = async (id) => (await sql(`SELECT note FROM bookings WHERE id = $1`, [id]))[0]?.note

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`SELECT setval('booking_number_seq', 100, true)`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights,
                   price_per_night, total, total_rwf, special_requests, status, source) VALUES
        ('BK-1', 'house-22', 'House 22', 'Guest One', 'one@example.com', '0788000001', '2027-01-10', '2027-01-13', 3, 51, 153, 225000, 'Late check-in', 'confirmed', NULL),
        ('BK-2', 'house-22', 'House 22', 'Guest Two', 'two@example.com', '0788000002', '2027-02-01', '2027-02-03', 2, 51, 102, 150000, '', 'pending', NULL)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES
        ('house-22', '2027-01-10'), ('house-22', '2027-01-11'), ('house-22', '2027-01-12'), ('house-22', '2027-01-30')`)
    resend.reset()
}
const manual = (over = {}) => ({
    manual: true, house: "house-22", houseName: "House 22", checkIn: "2027-03-01", checkOut: "2027-03-03",
    guestName: "By Hand", guests: 2, freeNights: 0, totalRwf: 150000, pricePerNight: 51, cleaningFee: 0, ...over,
})

// --- The rules ---

test("cleanNote: trims; empty is allowed (clears it); not text or too long is refused", () => {
    assert.equal(cleanNote("  Pays on arrival \n"), "Pays on arrival")
    assert.equal(cleanNote(""), "")
    assert.equal(cleanNote("   "), "")
    assert.equal(cleanNote("x".repeat(NOTE_MAX)), "x".repeat(NOTE_MAX))
    assert.equal(cleanNote("x".repeat(NOTE_MAX + 1)), null)
    // Spaces around a full-length note are trimmed first
    assert.equal(cleanNote(` ${"x".repeat(NOTE_MAX)} `), "x".repeat(NOTE_MAX))
    for (const bad of [undefined, null, 3, {}, ["a"]]) assert.equal(cleanNote(bad), null)
})

// --- PATCH with only a note ---

dbTest("PATCH {id, note}: saves the note trimmed, changes nothing else, sends no email", async () => {
    await seed()
    const before = await everything()
    const { status, json } = await call("PATCH", { id: "BK-1", note: "  Pays the rest on arrival  " })
    assert.equal(status, 200)
    assert.equal(json.booking.note, "Pays the rest on arrival")
    assert.equal(json.booking.status, "confirmed")
    const now = await everything()
    assert.equal(now.bookings[0].note, "Pays the rest on arrival")
    now.bookings[0].note = ""
    assert.deepEqual(now, before)
    assert.equal(resend.attempts.length, 0)
})

dbTest("PATCH note twice is the same as once; an empty note clears it", async () => {
    await seed()
    await call("PATCH", { id: "BK-2", note: "Called, will pay Friday" })
    const once = await everything()
    const again = await call("PATCH", { id: "BK-2", note: "Called, will pay Friday" })
    assert.equal(again.status, 200)
    assert.deepEqual(await everything(), once)
    const cleared = await call("PATCH", { id: "BK-2", note: "" })
    assert.equal(cleared.status, 200)
    assert.equal(await noteOf("BK-2"), "")
    // A pending booking stays pending, with no nights blocked
    assert.equal((await sql(`SELECT status FROM bookings WHERE id = 'BK-2'`))[0].status, "pending")
})

dbTest("PATCH note refused: too long, not text, no id, unknown booking, not signed in; nothing changes", async () => {
    await seed()
    const before = await everything()
    assert.equal((await call("PATCH", { id: "BK-1", note: "x".repeat(NOTE_MAX + 1) })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", note: 42 })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", note: null })).status, 400)
    assert.equal((await call("PATCH", { note: "hello" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-404", note: "hello" })).status, 404)
    assert.equal((await call("PATCH", { id: "BK-1", note: "hello" }, { auth: false })).status, 401)
    assert.deepEqual(await everything(), before)
    assert.equal(resend.attempts.length, 0)
})

dbTest("control: a status change still works as before, emails the guest, and leaves the note alone", async () => {
    await seed()
    await call("PATCH", { id: "BK-2", note: "Keep me" })
    resend.reset()
    const { status, json } = await call("PATCH", { id: "BK-2", status: "confirmed" })
    assert.equal(status, 200)
    assert.equal(json.booking.status, "confirmed")
    assert.equal(json.booking.note, "Keep me")
    const blocked = (await everything()).blocked.filter((r) => r.house === "house-22").map((r) => r.d)
    assert.ok(blocked.includes("2027-02-01") && blocked.includes("2027-02-02"))
    // The confirmation email goes out as before, and the note is nowhere in it
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(resend.attempts.length, 1)
    assert.ok(!JSON.stringify(resend.attempts).includes("Keep me"))
})

dbTest("control: a status PATCH that also carries a note is a status change; the note is not touched", async () => {
    await seed()
    const { status } = await call("PATCH", { id: "BK-2", status: "cancelled", note: "ignored", silent: true })
    assert.equal(status, 200)
    assert.equal(await noteOf("BK-2"), "")
})

dbTest("control: moving dates keeps the note; a dates PATCH that carries a note does not change it", async () => {
    await seed()
    await call("PATCH", { id: "BK-1", note: "Keep me" })
    const { status, json } = await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16", note: "ignored" })
    assert.equal(status, 200)
    assert.equal(json.booking.checkIn, "2027-01-14")
    assert.equal(json.booking.note, "Keep me")
})

dbTest("control: a PATCH with neither status, dates nor note is refused as before", async () => {
    await seed()
    const before = await everything()
    const res = await call("PATCH", { id: "BK-1" })
    assert.equal(res.status, 400)
    assert.equal(res.json.error, "Missing id or status")
    assert.deepEqual(await everything(), before)
})

// --- Notes on new bookings ---

dbTest("manual POST with a note saves it trimmed; without one it is empty; GET returns it", async () => {
    await seed()
    const withNote = await call("POST", manual({ note: "  WhatsApp, paid by MoMo " }))
    assert.equal(withNote.status, 201)
    assert.equal(withNote.json.booking.note, "WhatsApp, paid by MoMo")
    assert.equal(withNote.json.booking.status, "confirmed")
    const without = await call("POST", manual({ checkIn: "2027-04-01", checkOut: "2027-04-02" }))
    assert.equal(without.status, 201)
    assert.equal(without.json.booking.note, "")
    const list = await call("GET", undefined, { query: "?house=house-22" })
    assert.equal(list.json.bookings.find((b) => b.id === withNote.json.booking.id).note, "WhatsApp, paid by MoMo")
    assert.equal(list.json.bookings.find((b) => b.id === "BK-1").note, "")
    // By hand: no email to anyone
    assert.equal(resend.attempts.length, 0)
})

dbTest("manual POST with a note too long or not text: refused, nothing recorded, no nights blocked", async () => {
    await seed()
    const before = await everything()
    assert.equal((await call("POST", manual({ note: "x".repeat(NOTE_MAX + 1) }))).status, 400)
    assert.equal((await call("POST", manual({ note: 7 }))).status, 400)
    assert.deepEqual(await everything(), before)
})

dbTest("control: a guest booking on the website can't set a note; it still emails as before", async () => {
    await seed()
    const { status, json } = await call(
        "POST",
        {
            house: "house-22", houseName: "House 22", guestName: "Web Guest", guestEmail: "web@example.com", guestPhone: "0788000009",
            checkIn: "2027-05-01", checkOut: "2027-05-03", nights: 2, guests: 2, total: 102, totalRwf: 150000, note: "I am the host",
        },
        { auth: false }
    )
    assert.equal(status, 201)
    assert.equal(json.booking.status, "pending")
    assert.equal(json.booking.note, "")
    assert.equal(await noteOf(json.booking.id), "")
    await new Promise((r) => setTimeout(r, 50))
    // The guest's acknowledgment and the admin's new-booking email, as before
    assert.equal(resend.attempts.length, 2)
})

// --- Which nights can start a new booking: the Calendar agrees with the server ---

dbTest("takenForNewBooking marks exactly the nights the server refuses for a one-night booking", async () => {
    await seed()
    // A cancelled booking and a booking in the other house, which must not count
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, total, total_rwf, status) VALUES
        ('BK-3', 'house-22', 'House 22', 'Gone', '2027-01-20', '2027-01-22', 2, 102, 150000, 'cancelled'),
        ('BK-4', 'house-23', 'House 23', 'Other house', '2027-01-25', '2027-01-27', 2, 102, 150000, 'confirmed')`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-23', '2027-01-25'), ('house-23', '2027-01-26')`)
    const bookings = (await call("GET", undefined)).json.bookings
    const blocked = (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = 'house-22'`)).map((r) => r.d)
    const today = "2026-12-19"
    const taken = takenForNewBooking({ house: "house-22", bookings, blocked, today })
    const nights = []
    for (let d = "2027-01-08"; d < "2027-02-05"; d = nextDay(d)) nights.push(d)
    for (const night of nights) {
        // Each try runs on a fresh copy of the same data, so no try affects the next
        await sql(`DELETE FROM bookings WHERE id NOT IN ('BK-1', 'BK-2', 'BK-3', 'BK-4')`)
        await sql(`DELETE FROM blocked_dates WHERE house = 'house-22'`)
        await sql(`INSERT INTO blocked_dates (house, date) SELECT 'house-22', unnest($1::date[])`, [blocked])
        const res = await call("POST", manual({ checkIn: night, checkOut: nextDay(night) }))
        assert.equal(res.status === 409, taken.has(night), `${night}: server said ${res.status}, Calendar says ${taken.has(night) ? "taken" : "open"}`)
        assert.ok(res.status === 201 || res.status === 409, `${night}: ${res.status}`)
    }
    // And the shape of it, read plainly
    assert.ok(taken.has("2027-01-10") && taken.has("2027-01-12") && !taken.has("2027-01-13"), "a confirmed stay's nights, not its checkout")
    assert.ok(taken.has("2027-02-01") && taken.has("2027-02-02"), "a pending stay's nights")
    assert.ok(taken.has("2027-01-30"), "a night blocked by hand")
    assert.ok(!taken.has("2027-01-20") && !taken.has("2027-01-25"), "not a cancelled booking's, nor the other house's")
})

test("takenForNewBooking: nights blocked by hand before today don't count (a past stay can be recorded late)", () => {
    const taken = takenForNewBooking({ house: "house-22", bookings: [], blocked: ["2026-12-10", "2026-12-19", "2026-12-25"], today: "2026-12-19" })
    assert.deepEqual([...taken].sort(), ["2026-12-19", "2026-12-25"])
})

test("nightsInICal (moved from the Add booking page unchanged): DTEND is exclusive, one entry per night", () => {
    const ical = [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20270110", "DTEND;VALUE=DATE:20270113", "END:VEVENT",
        "BEGIN:VEVENT", "DTSTART:20270130", "DTEND:20270131", "END:VEVENT",
        "BEGIN:VEVENT", "SUMMARY:no dates", "END:VEVENT",
        "END:VCALENDAR",
    ].join("\r\n")
    assert.deepEqual([...nightsInICal(ical)].sort(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-30"])
    assert.equal(nextDay("2027-12-31"), "2028-01-01")
})
