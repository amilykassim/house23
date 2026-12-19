// PATCH /api/bookings with checkIn and checkOut: moving a booking to other
// dates from the admin Bookings page, on a real database. Also pins the
// status changes that share the PATCH handler.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
// No real emails from the status-change controls
delete process.env.RESEND_API_KEY
require("./helpers/ts-loader.cjs")
const { test, after } = require("node:test")
const assert = require("node:assert/strict")

const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)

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

const bookingRows = () =>
    sql(`SELECT id, status, to_char(check_in, 'YYYY-MM-DD') AS "checkIn", to_char(check_out, 'YYYY-MM-DD') AS "checkOut",
                nights, free_nights AS "freeNights", total, total_rwf AS "totalRwf", price_per_night AS "pricePerNight", guest_name AS "guestName"
         FROM bookings ORDER BY id`)
const blocked = async (house = "house-22") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)
const guide = () => sql(`SELECT code, booking_id AS "bookingId" FROM guide_access ORDER BY code`)

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, source) VALUES
        ('BK-1', 'house-22', 'House 22', 'Guest One', '0788000001', '2027-01-10', '2027-01-13', 3, 1, 51, 146.84, 216000, 'confirmed', 'manual'),
        ('BK-2', 'house-22', 'House 22', 'Guest Two', '0788000002', '2027-01-20', '2027-01-22', 2, 0, 51, 102, 150042, 'confirmed', NULL),
        ('BK-3', 'house-22', 'House 22', 'Guest Three', '0788000003', '2027-02-01', '2027-02-03', 2, 0, 51, 102, 150042, 'pending', NULL),
        ('BK-4', 'house-22', 'House 22', 'Guest Four', '0788000004', '2027-03-01', '2027-03-03', 2, 0, 51, 102, 150042, 'cancelled', NULL),
        ('BK-5', 'house-23', 'House 23', 'Guest Five', '0788000005', '2027-01-10', '2027-01-13', 3, 0, 51, 153, 225063, 'confirmed', NULL)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES
        ('house-22', '2027-01-10'), ('house-22', '2027-01-11'), ('house-22', '2027-01-12'),
        ('house-22', '2027-01-20'), ('house-22', '2027-01-21'),
        ('house-22', '2027-01-30'),
        ('house-23', '2027-01-10'), ('house-23', '2027-01-11'), ('house-23', '2027-01-12')`)
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES ('0001', 'Guest One', 'booking', 'BK-1')`)
}
const row = async (id) => (await bookingRows()).find((r) => r.id === id)

dbTest("moving a confirmed booking moves its blocks and keeps everything else", async () => {
    await seed()
    const { status, json } = await call("PATCH", { id: "BK-1", checkIn: "2027-01-12", checkOut: "2027-01-16", totalRwf: 216000 })
    assert.equal(status, 200)
    assert.equal(json.booking.checkIn, "2027-01-12")
    assert.equal(json.booking.nights, 4)
    assert.deepEqual(await row("BK-1"), {
        id: "BK-1", status: "confirmed", checkIn: "2027-01-12", checkOut: "2027-01-16", nights: 4, freeNights: 1,
        total: 146.84, totalRwf: 216000, pricePerNight: 51, guestName: "Guest One",
    })
    assert.deepEqual(await blocked(), ["2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-20", "2027-01-21", "2027-01-30"])
    // The other house, the other bookings and the guide code are untouched
    assert.deepEqual(await blocked("house-23"), ["2027-01-10", "2027-01-11", "2027-01-12"])
    assert.equal((await row("BK-2")).checkIn, "2027-01-20")
    assert.deepEqual(await guide(), [{ code: "0001", bookingId: "BK-1" }])
})

dbTest("a new total sets both amounts; leaving it out keeps them", async () => {
    await seed()
    await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-14", totalRwf: 294200 })
    const r = await row("BK-1")
    assert.equal(r.totalRwf, 294200)
    assert.equal(r.total, 200)
    await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-12" })
    const kept = await row("BK-1")
    assert.equal(kept.totalRwf, 294200)
    assert.equal(kept.total, 200)
    assert.equal(kept.nights, 2)
    assert.equal(kept.freeNights, 1)
})

dbTest("moving a pending booking touches no blocks", async () => {
    await seed()
    const before = await blocked()
    const { status } = await call("PATCH", { id: "BK-3", checkIn: "2027-02-05", checkOut: "2027-02-08" })
    assert.equal(status, 200)
    assert.deepEqual(await blocked(), before)
    const r = await row("BK-3")
    assert.deepEqual([r.status, r.checkIn, r.checkOut, r.nights], ["pending", "2027-02-05", "2027-02-08", 3])
})

dbTest("then confirming the moved pending booking blocks the new nights (status path unchanged)", async () => {
    await seed()
    await call("PATCH", { id: "BK-3", checkIn: "2027-02-05", checkOut: "2027-02-08" })
    const { status } = await call("PATCH", { id: "BK-3", status: "confirmed" })
    assert.equal(status, 200)
    assert.deepEqual((await blocked()).filter((d) => d >= "2027-02-01"), ["2027-02-05", "2027-02-06", "2027-02-07"])
})

dbTest("conflicts with another booking or an admin block: 409, nothing written", async () => {
    await seed()
    const before = { rows: await bookingRows(), blocked: await blocked() }
    const overBooking = await call("PATCH", { id: "BK-1", checkIn: "2027-01-19", checkOut: "2027-01-21" })
    assert.equal(overBooking.status, 409)
    assert.deepEqual(overBooking.json.unavailableDates, ["2027-01-20"])
    const overPending = await call("PATCH", { id: "BK-1", checkIn: "2027-02-02", checkOut: "2027-02-04" })
    assert.deepEqual(overPending.json.unavailableDates, ["2027-02-02"])
    const overBlock = await call("PATCH", { id: "BK-1", checkIn: "2027-01-29", checkOut: "2027-01-31" })
    assert.deepEqual(overBlock.json.unavailableDates, ["2027-01-30"])
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
})

dbTest("another house's bookings do not conflict", async () => {
    await seed()
    // BK-5 holds Jan 10-12 in house-23; BK-2 moves there in house-22 after BK-1 frees nothing there
    const { status } = await call("PATCH", { id: "BK-2", checkIn: "2027-01-14", checkOut: "2027-01-16" })
    assert.equal(status, 200)
    assert.deepEqual(await blocked("house-23"), ["2027-01-10", "2027-01-11", "2027-01-12"])
})

dbTest("bad requests are refused and write nothing", async () => {
    await seed()
    const before = { rows: await bookingRows(), blocked: await blocked() }
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-10" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-02-30", checkOut: "2027-03-02" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-01-10" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-12", totalRwf: 0 })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-12", totalRwf: "abc" })).status, 400)
    assert.equal((await call("PATCH", { checkIn: "2027-01-10", checkOut: "2027-01-12" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-9", checkIn: "2027-01-10", checkOut: "2027-01-12" })).status, 404)
    assert.equal((await call("PATCH", { id: "BK-4", checkIn: "2027-03-05", checkOut: "2027-03-07" })).status, 409)
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
})

dbTest("without the admin cookie: 401, nothing written", async () => {
    await seed()
    const before = await bookingRows()
    const { status } = await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16" }, { auth: false })
    assert.equal(status, 401)
    assert.deepEqual(await bookingRows(), before)
})

dbTest("sending the same change twice gives the same rows (idempotent)", async () => {
    await seed()
    const body = { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-17", totalRwf: 230000 }
    assert.equal((await call("PATCH", body)).status, 200)
    const once = { rows: await bookingRows(), blocked: await blocked() }
    assert.equal((await call("PATCH", body)).status, 200)
    assert.deepEqual(await bookingRows(), once.rows)
    assert.deepEqual(await blocked(), once.blocked)
})

dbTest("a failure mid-write rolls everything back; the retry then works", async () => {
    await seed()
    const before = { rows: await bookingRows(), blocked: await blocked() }
    // Make the block insert fail after the booking row was updated
    await sql(`CREATE OR REPLACE FUNCTION fail_block() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`)
    await sql(`CREATE TRIGGER fail_block BEFORE INSERT ON blocked_dates FOR EACH ROW EXECUTE FUNCTION fail_block()`)
    try {
        await assert.rejects(call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16" }), /boom/)
    } finally {
        await sql(`DROP TRIGGER fail_block ON blocked_dates`)
        await sql(`DROP FUNCTION fail_block()`)
    }
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
    assert.equal((await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16" })).status, 200)
    assert.deepEqual((await blocked()).slice(0, 2), ["2027-01-14", "2027-01-15"])
})

// ---- Controls: behaviour that must stay the same

dbTest("control: a status change with dates in the body still only changes the status", async () => {
    await seed()
    const { status } = await call("PATCH", { id: "BK-2", status: "cancelled", checkIn: "2027-05-01", checkOut: "2027-05-03" })
    assert.equal(status, 200)
    const r = await row("BK-2")
    assert.deepEqual([r.status, r.checkIn, r.checkOut], ["cancelled", "2027-01-20", "2027-01-22"])
    assert.deepEqual(await blocked(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-30"])
})

dbTest("control: a PATCH with neither status nor dates is still 400", async () => {
    await seed()
    assert.equal((await call("PATCH", { id: "BK-2" })).status, 400)
})

dbTest("control: deleting a moved confirmed booking frees its new nights", async () => {
    await seed()
    await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16" })
    assert.equal((await call("DELETE", undefined, { query: "?id=BK-1" })).status, 200)
    assert.deepEqual(await blocked(), ["2027-01-20", "2027-01-21", "2027-01-30"])
    assert.deepEqual(await guide(), [])
})
