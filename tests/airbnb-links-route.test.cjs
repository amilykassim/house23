// /api/airbnb-links (merging a booking with its Airbnb reservation, leaving
// "Not available" nights open) and the silent cancel of PATCH /api/bookings,
// on a real database. No email may go out from any of it.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost. Guest names are invented.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
// A key, so the email code would really try to send: the loader swaps Resend for a fake that records it
process.env.RESEND_API_KEY = "re_fake_key_for_tests"
require("./helpers/ts-loader.cjs")
const { test, after, beforeEach } = require("node:test")
const assert = require("node:assert/strict")

const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)
const emails = () => globalThis.__fakeResend.attempts
const settle = () => new Promise((r) => setTimeout(r, 50))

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

async function call(path, method, body, { auth = true } = {}) {
    const { NextRequest } = require("next/server")
    const route = require(path === "links" ? "../app/api/airbnb-links/route.ts" : "../app/api/bookings/route.ts")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest(`http://localhost/api/${path === "links" ? "airbnb-links" : "bookings"}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await route[method](request)
    return { status: response.status, json: await response.json() }
}
const links = (body, opts) => call("links", "POST", body, opts)

const bookingRows = () =>
    sql(`SELECT id, status, to_char(check_in, 'YYYY-MM-DD') AS "checkIn", to_char(check_out, 'YYYY-MM-DD') AS "checkOut",
                nights, free_nights AS "freeNights", total, total_rwf AS "totalRwf", guest_name AS "guestName", guests
         FROM bookings ORDER BY id`)
const row = async (id) => (await bookingRows()).find((r) => r.id === id)
const blocked = async (house = "house-23") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)
const setting = async (house = "house-23") => (await sql(`SELECT value FROM house_settings WHERE key = 'airbnb-links' AND house = $1`, [house]))[0]?.value
const guide = () => sql(`SELECT code, label, booking_id AS "bookingId" FROM guide_access ORDER BY code`)
const nightsOf = (from, to) => {
    const out = []
    for (let d = new Date(`${from}T00:00:00Z`); d < new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
    return out
}

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`DELETE FROM house_settings`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, source, guests) VALUES
        ('BK-1', 'house-23', 'House 23', 'Aline M.', 'aline@example.com', '0788000412', '2027-03-18', '2027-03-26', 8, 0, 50, 397.69, 585000, 'confirmed', NULL, 2),
        ('BK-2', 'house-23', 'House 23', 'Bruno K.', 'bruno@example.com', '0788000002', '2027-03-10', '2027-03-12', 2, 0, 50, 100, 147100, 'confirmed', 'manual', 1),
        ('BK-3', 'house-22', 'House 22', 'Chantal U.', 'chantal@example.com', '0788000003', '2027-03-05', '2027-03-08', 3, 0, 50, 150, 220650, 'pending', NULL, 3),
        ('BK-4', 'house-23', 'House 23', 'Didier N.', 'didier@example.com', '0788000004', '2027-04-01', '2027-04-03', 2, 0, 50, 100, 147100, 'cancelled', NULL, 1)`)
    await sql(`INSERT INTO blocked_dates (house, date) SELECT 'house-23', d::date FROM unnest($1::text[]) d`, [[...nightsOf("2027-03-18", "2027-03-26"), ...nightsOf("2027-03-10", "2027-03-12"), "2027-03-30"]])
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES ('0412', 'Aline M.', 'booking', 'BK-1'), ('0002', 'Bruno K.', 'booking', 'BK-2')`)
    // Another setting of the same table, which must never be touched
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('feed-reads', 'house-23', '[{"at":"2027-01-01T00:00:00Z","userAgent":"Airbnb"}]'::jsonb)`)
    globalThis.__fakeResend.reset()
}
beforeEach(async () => {
    if (TEST_DB) await seed()
})

const MERGE = (over = {}) => ({
    action: "merge",
    house: "house-23",
    start: "2027-03-19",
    end: "2027-03-26",
    bookingId: "BK-1",
    checkIn: "2027-03-19",
    checkOut: "2027-03-26",
    guestName: "Aline M.",
    guests: 2,
    totalRwf: 585000,
    ...over,
})

// --- Who can call it ---

dbTest("without the admin session: 401 on GET and POST, nothing written", async () => {
    assert.equal((await call("links", "GET", undefined, { auth: false })).status, 401)
    assert.equal((await links(MERGE(), { auth: false })).status, 401)
    assert.equal(await setting(), undefined)
    assert.deepEqual(await row("BK-1"), { id: "BK-1", status: "confirmed", checkIn: "2027-03-18", checkOut: "2027-03-26", nights: 8, freeNights: 0, total: 397.69, totalRwf: 585000, guestName: "Aline M.", guests: 2 })
})

dbTest("GET: every house, nothing stored reads as empty", async () => {
    const { status, json } = await call("links", "GET")
    assert.equal(status, 200)
    assert.deepEqual(json, { houses: { "house-23": { links: {}, dismissed: [] }, "house-22": { links: {}, dismissed: [] } } })
})

// --- Merge ---

dbTest("merge onto Airbnb's dates: the booking moves, its first night is given back, the link is saved, no email", async () => {
    const { status, json } = await links(MERGE())
    assert.equal(status, 200, JSON.stringify(json))
    assert.deepEqual(await row("BK-1"), { id: "BK-1", status: "confirmed", checkIn: "2027-03-19", checkOut: "2027-03-26", nights: 7, freeNights: 0, total: 397.69, totalRwf: 585000, guestName: "Aline M.", guests: 2 })
    assert.deepEqual(await blocked(), [...nightsOf("2027-03-10", "2027-03-12"), ...nightsOf("2027-03-19", "2027-03-26"), "2027-03-30"])
    assert.deepEqual(await setting(), { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] })
    assert.deepEqual(json.links, { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] })
    assert.equal(json.booking.checkIn, "2027-03-19")
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("merge with edited details: name, guests and amount change; the guide code's label follows the name", async () => {
    const { status } = await links(MERGE({ guestName: "  Aline Mukamana ", guests: 3, totalRwf: 511875 }))
    assert.equal(status, 200)
    const r = await row("BK-1")
    assert.deepEqual([r.guestName, r.guests, r.totalRwf, r.total], ["Aline Mukamana", 3, 511875, 347.98])
    assert.deepEqual(await guide(), [
        { code: "0002", label: "Bruno K.", bookingId: "BK-2" },
        { code: "0412", label: "Aline Mukamana", bookingId: "BK-1" },
    ])
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("merge keeping our dates (same dates as Airbnb, or 'Ours'): dates and blocks untouched", async () => {
    const before = await blocked()
    const { status } = await links(MERGE({ start: "2027-03-18", end: "2027-03-26", checkIn: "2027-03-18", checkOut: "2027-03-26" }))
    assert.equal(status, 200)
    assert.deepEqual((await row("BK-1")).checkIn, "2027-03-18")
    assert.deepEqual(await blocked(), before)
    const ours = await links(MERGE({ checkIn: "2027-03-18", checkOut: "2027-03-26" }))
    assert.equal(ours.status, 200)
    assert.deepEqual(await setting(), { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] }, "relinked to the other event, the old link gone")
    assert.deepEqual(await blocked(), before)
})

dbTest("merging twice with the same card is the same as once", async () => {
    await links(MERGE({ totalRwf: 511875 }))
    const once = { rows: await bookingRows(), blocked: await blocked(), setting: await setting(), guide: await guide() }
    const again = await links(MERGE({ totalRwf: 511875 }))
    assert.equal(again.status, 200)
    assert.deepEqual({ rows: await bookingRows(), blocked: await blocked(), setting: await setting(), guide: await guide() }, once)
})

dbTest("a merge onto nights another booking holds is refused and changes nothing; once they're free, the retry goes through", async () => {
    const before = { rows: await bookingRows(), blocked: await blocked(), setting: await setting(), guide: await guide() }
    const refused = await links(MERGE({ start: "2027-03-11", end: "2027-03-20", checkIn: "2027-03-11", checkOut: "2027-03-20" }))
    assert.equal(refused.status, 409)
    assert.deepEqual(refused.json.unavailableDates, ["2027-03-11"])
    assert.deepEqual({ rows: await bookingRows(), blocked: await blocked(), setting: await setting(), guide: await guide() }, before)
    // Bruno's stay is moved away, then the same merge is sent again
    await sql(`UPDATE bookings SET check_in = '2027-02-10', check_out = '2027-02-12' WHERE id = 'BK-2'`)
    await sql(`DELETE FROM blocked_dates WHERE house = 'house-23' AND date IN ('2027-03-10', '2027-03-11')`)
    const retried = await links(MERGE({ start: "2027-03-11", end: "2027-03-20", checkIn: "2027-03-11", checkOut: "2027-03-20" }))
    assert.equal(retried.status, 200)
    assert.deepEqual([(await row("BK-1")).checkIn, (await row("BK-1")).checkOut], ["2027-03-11", "2027-03-20"])
    assert.deepEqual(await blocked(), [...nightsOf("2027-03-11", "2027-03-20"), "2027-03-30"])
})

dbTest("a merge onto a night blocked by hand is refused too", async () => {
    const refused = await links(MERGE({ start: "2027-03-26", end: "2027-03-31", checkIn: "2027-03-26", checkOut: "2027-03-31" }))
    assert.equal(refused.status, 409)
    assert.deepEqual(refused.json.unavailableDates, ["2027-03-30"])
    assert.equal(await setting(), undefined)
})

dbTest("a pending booking merges without blocking nights", async () => {
    const { status } = await links(MERGE({ house: "house-22", bookingId: "BK-3", start: "2027-03-06", end: "2027-03-08", checkIn: "2027-03-06", checkOut: "2027-03-08", guestName: "Chantal U.", guests: 3, totalRwf: 147100 }))
    assert.equal(status, 200)
    const r = await row("BK-3")
    assert.deepEqual([r.status, r.checkIn, r.nights, r.totalRwf], ["pending", "2027-03-06", 2, 147100])
    assert.deepEqual(await blocked("house-22"), [])
    assert.deepEqual(await setting("house-22"), { links: { "2027-03-06:2027-03-08": "BK-3" }, dismissed: [] })
})

dbTest("refused merges: bad input is a 400, a missing booking 404, a cancelled one 409, and nothing is written", async () => {
    const before = { rows: await bookingRows(), blocked: await blocked(), setting: await setting() }
    const cases = [
        [MERGE({ house: "house-99" }), 400],
        [MERGE({ house: "house-22" }), 400],
        [MERGE({ guestName: "   " }), 400],
        [MERGE({ guests: 0 }), 400],
        [MERGE({ guests: 1.5 }), 400],
        [MERGE({ totalRwf: 0 }), 400],
        [MERGE({ start: "2027-03-26", end: "2027-03-19" }), 400],
        [MERGE({ checkIn: "2027-02-30" }), 400],
        [MERGE({ bookingId: "" }), 400],
        [MERGE({ bookingId: "BK-404" }), 404],
        [MERGE({ bookingId: "BK-4", start: "2027-04-01", end: "2027-04-03", checkIn: "2027-04-01", checkOut: "2027-04-03" }), 409],
        [{ action: "explode", house: "house-23" }, 400],
    ]
    for (const [body, want] of cases) {
        const { status } = await links(body)
        assert.equal(status, want, JSON.stringify(body))
    }
    assert.deepEqual({ rows: await bookingRows(), blocked: await blocked(), setting: await setting() }, before)
    await settle()
    assert.deepEqual(emails(), [])
})

// --- Unlink and dismiss ---

dbTest("unlink takes the link away and keeps the booking as merged; twice is fine", async () => {
    await links(MERGE())
    const merged = await row("BK-1")
    for (let i = 0; i < 2; i++) {
        const { status, json } = await links({ action: "unlink", house: "house-23", bookingId: "BK-1" })
        assert.equal(status, 200)
        assert.deepEqual(json.links, { links: {}, dismissed: [] })
    }
    assert.deepEqual(await row("BK-1"), merged)
})

dbTest("dismiss and undismiss a Not available event, each safe to repeat; links and other settings untouched", async () => {
    await links(MERGE())
    for (let i = 0; i < 2; i++) assert.equal((await links({ action: "dismiss", house: "house-23", start: "2027-03-27", end: "2027-04-01" })).status, 200)
    assert.deepEqual(await setting(), { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: ["2027-03-27:2027-04-01"] })
    for (let i = 0; i < 2; i++) assert.equal((await links({ action: "undismiss", house: "house-23", start: "2027-03-27", end: "2027-04-01" })).status, 200)
    assert.deepEqual(await setting(), { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] })
    assert.equal((await links({ action: "dismiss", house: "house-23", start: "2027-04-01", end: "2027-03-27" })).status, 400)
    assert.deepEqual((await sql(`SELECT value FROM house_settings WHERE key = 'feed-reads'`))[0].value, [{ at: "2027-01-01T00:00:00Z", userAgent: "Airbnb" }])
})

dbTest("two saves at the same moment both land: the settings row is locked, not overwritten", async () => {
    await Promise.all([
        links({ action: "dismiss", house: "house-23", start: "2027-05-01", end: "2027-05-03" }),
        links({ action: "dismiss", house: "house-23", start: "2027-06-01", end: "2027-06-03" }),
        links(MERGE()),
    ])
    assert.deepEqual(await setting(), { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: ["2027-05-01:2027-05-03", "2027-06-01:2027-06-03"] })
})

dbTest("GET returns what was saved", async () => {
    await links(MERGE())
    await links({ action: "dismiss", house: "house-22", start: "2027-03-27", end: "2027-04-01" })
    const { json } = await call("links", "GET")
    assert.deepEqual(json.houses, {
        "house-23": { links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] },
        "house-22": { links: {}, dismissed: ["2027-03-27:2027-04-01"] },
    })
})

// --- Cancelling our booking from the card: PATCH /api/bookings with silent ---

dbTest("silent cancel: cancelled, nights and guide code given back, and no email to the guest", async () => {
    const { status, json } = await call("bookings", "PATCH", { id: "BK-1", status: "cancelled", silent: true })
    assert.equal(status, 200)
    assert.equal(json.booking.status, "cancelled")
    assert.equal((await row("BK-1")).status, "cancelled")
    assert.deepEqual(await blocked(), [...nightsOf("2027-03-10", "2027-03-12"), "2027-03-30"])
    assert.deepEqual((await guide()).map((g) => g.code), ["0002"])
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("silent cancel needs the admin session; without it nothing changes", async () => {
    const { status } = await call("bookings", "PATCH", { id: "BK-1", status: "cancelled", silent: true }, { auth: false })
    assert.equal(status, 401)
    assert.equal((await row("BK-1")).status, "confirmed")
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("control: a cancel without silent still emails the guest, as before", async () => {
    const { status } = await call("bookings", "PATCH", { id: "BK-1", status: "cancelled" })
    assert.equal(status, 200)
    await settle()
    assert.equal(emails().length, 1)
    assert.ok(JSON.stringify(emails()[0].to).includes("aline@example.com"))
})

dbTest("control: confirming without silent still emails the guest, as before", async () => {
    const { status } = await call("bookings", "PATCH", { id: "BK-3", status: "confirmed" })
    assert.equal(status, 200)
    await settle()
    assert.equal(emails().length, 1)
})
