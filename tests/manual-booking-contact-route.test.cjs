// POST /api/bookings with manual: true (New booking on the Calendar) taking the
// guest's phone and email, giving the phone's House Guide code, and emailing
// the guest their confirmation when asked, on a real database.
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
    const init = { method, headers }
    if (body !== undefined) init.body = JSON.stringify(body)
    const response = await route[method](new NextRequest(`http://localhost/api/bookings${query}`, init))
    return { status: response.status, json: await response.json() }
}

const everything = async () => ({
    bookings: await sql(`SELECT id, house, guest_name, guest_email, guest_phone, to_char(check_in, 'YYYY-MM-DD') AS check_in,
                                to_char(check_out, 'YYYY-MM-DD') AS check_out, nights, guests, total_rwf, note, status, source
                         FROM bookings ORDER BY id`),
    blocked: await sql(`SELECT house, to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates ORDER BY house, date`),
    guide: await sql(`SELECT code, label, source, booking_id FROM guide_access ORDER BY code`),
})
const guide = () => sql(`SELECT code, label, source, booking_id AS "bookingId" FROM guide_access ORDER BY code`)

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`SELECT setval('booking_number_seq', 100, true)`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights,
                   price_per_night, total, total_rwf, special_requests, status, source) VALUES
        ('BK-1', 'house-22', 'House 22', 'Guest One', 'one@example.com', '0788000001', '2027-01-10', '2027-01-13', 3, 51, 153, 225000, '', 'confirmed', NULL),
        ('BK-2', 'house-22', 'House 22', 'Guest Two', 'two@example.com', '0788000002', '2027-02-01', '2027-02-03', 2, 51, 102, 150000, '', 'pending', NULL)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-22', '2027-01-10'), ('house-22', '2027-01-11'), ('house-22', '2027-01-12')`)
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES ('0001', 'Guest One', 'booking', 'BK-1'), ('9999', 'Cleaner', 'manual', NULL)`)
    resend.reset()
}

// What the New booking form sends
const manual = (over = {}) => ({
    manual: true, house: "house-22", houseName: "House 22", checkIn: "2027-03-01", checkOut: "2027-03-03",
    guestName: "Amina Uwase", guests: 2, freeNights: 0, totalRwf: 150000, pricePerNight: 51, cleaningFee: 0, note: "", ...over,
})
const withContact = (over = {}) => manual({ guestPhone: " +250 788 123 456 ", guestEmail: " amina@example.com ", emailGuest: true, ...over })

// --- Phone and email, with the email asked for ---

dbTest("phone + email + emailGuest: saved trimmed, one confirmation email to the guest with the guide code, code saved", async () => {
    await seed()
    const { status, json } = await call("POST", withContact())
    assert.equal(status, 201)
    assert.equal(json.guestEmail, "sent")
    assert.equal(json.booking.guestPhone, "+250 788 123 456")
    assert.equal(json.booking.guestEmail, "amina@example.com")
    assert.equal(json.booking.status, "confirmed")
    assert.equal(json.booking.source, "manual")

    // Exactly one email, the confirmation, to the guest
    assert.equal(resend.attempts.length, 1)
    const mail = resend.sent[0]
    assert.equal(mail.to, "amina@example.com")
    assert.equal(mail.subject, "Your reservation is confirmed — Velstays House 22")
    assert.ok(mail.html.includes(json.booking.id))
    assert.ok(mail.html.includes(">3456<"), "the access code is the phone's last four digits")

    // The code in the email works: it is saved for this booking
    assert.deepEqual(await guide(), [
        { code: "0001", label: "Guest One", source: "booking", bookingId: "BK-1" },
        { code: "3456", label: "Amina Uwase", source: "booking", bookingId: json.booking.id },
        { code: "9999", label: "Cleaner", source: "manual", bookingId: null },
    ])
    // Nights blocked as before
    const blocked = (await everything()).blocked.filter((b) => b.d >= "2027-03-01").map((b) => b.d)
    assert.deepEqual(blocked, ["2027-03-01", "2027-03-02"])
})

dbTest("emailGuest false: phone and email saved, guide code saved, no email", async () => {
    await seed()
    const { status, json } = await call("POST", withContact({ emailGuest: false }))
    assert.equal(status, 201)
    assert.equal(json.guestEmail, "not-asked")
    assert.equal(json.booking.guestEmail, "amina@example.com")
    assert.equal(resend.attempts.length, 0)
    assert.ok((await guide()).some((g) => g.code === "3456" && g.bookingId === json.booking.id))
})

dbTest("emailGuest true but no email: nothing is sent", async () => {
    await seed()
    const { status, json } = await call("POST", manual({ guestPhone: "0788123456", emailGuest: true }))
    assert.equal(status, 201)
    assert.equal(json.guestEmail, "not-asked")
    assert.equal(resend.attempts.length, 0)
})

dbTest("emailGuest that is not exactly true sends nothing", async () => {
    for (const emailGuest of ["true", 1, "yes", null]) {
        await seed()
        const { status, json } = await call("POST", withContact({ emailGuest }))
        assert.equal(status, 201)
        assert.equal(json.guestEmail, "not-asked", String(emailGuest))
        assert.equal(resend.attempts.length, 0, String(emailGuest))
    }
})

dbTest("an email with no phone: the email goes, with no code in it, and no code is saved", async () => {
    await seed()
    const { json } = await call("POST", manual({ guestEmail: "amina@example.com", emailGuest: true }))
    assert.equal(json.guestEmail, "sent")
    assert.ok(resend.sent[0].html.includes("is the last four digits of the phone number you booked with"))
    assert.deepEqual((await guide()).map((g) => g.code), ["0001", "9999"])
})

// --- The old request, untouched ---

dbTest("control: the request the form sent before (no phone, no email) saves exactly as it did", async () => {
    await seed()
    const before = await everything()
    const { status, json } = await call("POST", manual())
    assert.equal(status, 201)
    assert.equal(json.booking.guestEmail, "")
    assert.equal(json.booking.guestPhone, "")
    assert.equal(json.booking.status, "confirmed")
    assert.equal(resend.attempts.length, 0)
    const now = await everything()
    assert.deepEqual(now.guide, before.guide, "no guide code without a phone")
    assert.equal(now.bookings.length, before.bookings.length + 1)
})

// --- Refusals write nothing ---

dbTest("a bad email or a too-long phone is refused and nothing is written or sent", async () => {
    for (const [over, error] of [
        [{ guestEmail: "not-an-email" }, "That email doesn't look right"],
        [{ guestEmail: "a@b" }, "That email doesn't look right"],
        [{ guestEmail: `${"x".repeat(195)}@ex.com` }, "That email doesn't look right"],
        [{ guestPhone: "1".repeat(41) }, "The phone can be at most 40 characters"],
    ]) {
        await seed()
        const before = await everything()
        const { status, json } = await call("POST", withContact(over))
        assert.equal(status, 400, JSON.stringify(over))
        assert.equal(json.error, error)
        assert.deepEqual(await everything(), before)
        assert.equal(resend.attempts.length, 0)
    }
})

dbTest("not signed in: 401, nothing written or sent", async () => {
    await seed()
    const before = await everything()
    const { status } = await call("POST", withContact(), { auth: false })
    assert.equal(status, 401)
    assert.deepEqual(await everything(), before)
    assert.equal(resend.attempts.length, 0)
})

dbTest("dates taken: 409, nothing written or sent", async () => {
    await seed()
    const before = await everything()
    const { status } = await call("POST", withContact({ checkIn: "2027-01-11", checkOut: "2027-01-12" }))
    assert.equal(status, 409)
    assert.deepEqual(await everything(), before)
    assert.equal(resend.attempts.length, 0)
})

// --- A failed email never undoes the booking ---

dbTest("Resend answers with an error: the booking stays, guestEmail is failed", async () => {
    await seed()
    resend.next = { error: { name: "validation_error", message: "bad recipient" } }
    const { status, json } = await call("POST", withContact())
    assert.equal(status, 201)
    assert.equal(json.guestEmail, "failed")
    assert.equal((await everything()).bookings.filter((b) => b.id === json.booking.id).length, 1)
})

dbTest("Resend throws: the booking stays, guestEmail is failed", async () => {
    await seed()
    resend.next = { throws: "network down" }
    const { status, json } = await call("POST", withContact())
    assert.equal(status, 201)
    assert.equal(json.guestEmail, "failed")
    assert.ok((await guide()).some((g) => g.bookingId === json.booking.id))
})

// --- Twice, and what runs after ---

dbTest("sent twice (a retry): the second is refused as taken; one booking, one email, one code", async () => {
    await seed()
    const first = await call("POST", withContact())
    const second = await call("POST", withContact())
    assert.equal(first.status, 201)
    assert.equal(second.status, 409)
    assert.equal(resend.attempts.length, 1)
    assert.equal((await everything()).bookings.filter((b) => b.check_in === "2027-03-01").length, 1)
    assert.equal((await guide()).filter((g) => g.code === "3456").length, 1)
})

dbTest("a phone whose code is already someone's: booking saved, their code untouched", async () => {
    await seed()
    const { status, json } = await call("POST", withContact({ guestPhone: "0788 111 0001" }))
    assert.equal(status, 201)
    assert.deepEqual((await guide()).find((g) => g.code === "0001"), { code: "0001", label: "Guest One", source: "booking", bookingId: "BK-1" })
    assert.equal(json.guestEmail, "sent")
})

dbTest("deleting the booking afterwards frees its nights and takes its code away", async () => {
    await seed()
    const { json } = await call("POST", withContact())
    const del = await call("DELETE", undefined, { query: `?id=${json.booking.id}` })
    assert.equal(del.status, 200)
    assert.ok(!(await guide()).some((g) => g.code === "3456"))
    assert.ok(!(await everything()).blocked.some((b) => b.d === "2027-03-01"))
})

dbTest("cancelling the booking afterwards takes its code away too", async () => {
    await seed()
    const { json } = await call("POST", withContact({ emailGuest: false }))
    const res = await call("PATCH", { id: json.booking.id, status: "cancelled", silent: true })
    assert.equal(res.status, 200)
    assert.ok(!(await guide()).some((g) => g.code === "3456"))
})

// --- Other senders of the confirmation email ---

dbTest("control: confirming a website booking still emails the confirmation once", async () => {
    await seed()
    const { status } = await call("PATCH", { id: "BK-2", status: "confirmed" })
    assert.equal(status, 200)
    // That send is not awaited by the route; let it finish
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(resend.sent.length, 1)
    assert.equal(resend.sent[0].to, "two@example.com")
    assert.equal(resend.sent[0].subject, "Your reservation is confirmed — Velstays House 22")
})

test("sendBookingConfirmation: true when Resend accepts, false on an error or a throw, false without a key", async () => {
    const { sendBookingConfirmation } = require("../lib/email.ts")
    const data = {
        guestName: "A", guestEmail: "a@example.com", guestPhone: "0788000009", houseName: "House 22", checkIn: "2027-03-01",
        checkOut: "2027-03-03", nights: 2, guests: 2, total: 100, totalRwf: 150000, momoTransactionId: "", bookingId: "BK-9",
    }
    resend.reset()
    assert.equal(await sendBookingConfirmation(data), true)
    resend.next = { error: { name: "x", message: "y" } }
    assert.equal(await sendBookingConfirmation(data), false)
    resend.next = { throws: "boom" }
    assert.equal(await sendBookingConfirmation(data), false)
    const key = process.env.RESEND_API_KEY
    delete process.env.RESEND_API_KEY
    try {
        assert.equal(await sendBookingConfirmation(data), false)
    } finally {
        process.env.RESEND_API_KEY = key
    }
    assert.equal(resend.attempts.length, 3)
})
