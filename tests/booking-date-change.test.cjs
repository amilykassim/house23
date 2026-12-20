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

// ---- Guests: a new head count, sent with the dates (Edit booking)

const guestsOf = async (id) => (await sql(`SELECT guests, guest_name AS "guestName" FROM bookings WHERE id = $1`, [id]))[0]

dbTest("guests: a new count is saved with the same dates and total; name, blocks and amounts untouched", async () => {
    await seed()
    const before = await row("BK-2")
    const blocksBefore = await blocked()
    const { status, json } = await call("PATCH", { id: "BK-2", checkIn: "2027-01-20", checkOut: "2027-01-22", totalRwf: 150042, guests: 3 })
    assert.equal(status, 200)
    assert.equal(json.booking.guests, 3)
    assert.deepEqual(await guestsOf("BK-2"), { guests: 3, guestName: "Guest Two" })
    assert.deepEqual(await row("BK-2"), before)
    assert.deepEqual(await blocked(), blocksBefore)
})

dbTest("guests: changed together with dates and the amount paid, in one save", async () => {
    await seed()
    const { status, json } = await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16", totalRwf: 180000, guests: 2 })
    assert.equal(status, 200)
    assert.equal(json.booking.guests, 2)
    assert.equal(json.booking.totalRwf, 180000)
    const r = await row("BK-1")
    assert.equal(r.checkIn, "2027-01-14")
    assert.equal(r.totalRwf, 180000)
    assert.equal((await guestsOf("BK-1")).guests, 2)
})

dbTest("guests: left out keeps the count (control: the Bookings page's old request)", async () => {
    await seed()
    await sql(`UPDATE bookings SET guests = 4 WHERE id = 'BK-2'`)
    const { status, json } = await call("PATCH", { id: "BK-2", checkIn: "2027-01-23", checkOut: "2027-01-25" })
    assert.equal(status, 200)
    assert.equal(json.booking.guests, 4)
    assert.equal((await guestsOf("BK-2")).guests, 4)
})

dbTest("guests: 0, 21, 2.5 or text are refused with 400 and nothing is written", async () => {
    await seed()
    const before = { rows: await bookingRows(), blocked: await blocked(), guests: await guestsOf("BK-2") }
    for (const guests of [0, 21, 2.5, "two", -1]) {
        const res = await call("PATCH", { id: "BK-2", checkIn: "2027-01-23", checkOut: "2027-01-25", guests })
        assert.equal(res.status, 400, `guests=${guests}`)
        assert.equal(res.json.error, "Guests must be a whole number from 1 to 20")
    }
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
    assert.deepEqual(await guestsOf("BK-2"), before.guests)
})

dbTest("guests: a date conflict refuses the whole save, guests included", async () => {
    await seed()
    const res = await call("PATCH", { id: "BK-2", checkIn: "2027-01-29", checkOut: "2027-01-31", guests: 5 })
    assert.equal(res.status, 409)
    assert.equal((await guestsOf("BK-2")).guests, 1)
})

dbTest("guests: without the admin cookie 401, nothing written", async () => {
    await seed()
    const res = await call("PATCH", { id: "BK-2", checkIn: "2027-01-20", checkOut: "2027-01-22", guests: 6 }, { auth: false })
    assert.equal(res.status, 401)
    assert.equal((await guestsOf("BK-2")).guests, 1)
})

dbTest("guests: sending the same change twice gives the same row (idempotent)", async () => {
    await seed()
    const body = { id: "BK-2", checkIn: "2027-01-20", checkOut: "2027-01-22", totalRwf: 160000, guests: 2 }
    const first = await call("PATCH", body)
    const once = { rows: await bookingRows(), guests: await guestsOf("BK-2") }
    const second = await call("PATCH", body)
    assert.equal(first.status, 200)
    assert.equal(second.status, 200)
    assert.deepEqual(await bookingRows(), once.rows)
    assert.deepEqual(await guestsOf("BK-2"), once.guests)
})

dbTest("guests: a failure while saving them rolls the dates back too; the retry then works", async () => {
    await seed()
    const before = { rows: await bookingRows(), blocked: await blocked() }
    await sql(`CREATE OR REPLACE FUNCTION fail_guests() RETURNS trigger AS $$ BEGIN IF NEW.guests <> OLD.guests THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await sql(`CREATE TRIGGER fail_guests BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fail_guests()`)
    try {
        await assert.rejects(call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16", guests: 3 }), /boom/)
    } finally {
        await sql(`DROP TRIGGER fail_guests ON bookings`)
        await sql(`DROP FUNCTION fail_guests()`)
    }
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
    const retry = await call("PATCH", { id: "BK-1", checkIn: "2027-01-14", checkOut: "2027-01-16", guests: 3 })
    assert.equal(retry.status, 200)
    assert.equal((await guestsOf("BK-1")).guests, 3)
})

// ---- Cancelling a confirmed booking gives back only the nights no other confirmed booking holds

// BK-6 shares the night of Jan 12 with BK-1 (both confirmed): the overlap that lost Dec 12 in production
async function seedOverlap() {
    await seed()
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, source) VALUES
        ('BK-6', 'house-22', 'House 22', 'Guest Six', '0788000006', '2027-01-12', '2027-01-14', 2, 0, 51, 102, 150042, 'confirmed', 'manual')`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-22', '2027-01-13') ON CONFLICT DO NOTHING`)
}

dbTest("cancelling a confirmed booking keeps a night another confirmed booking still holds", async () => {
    await seedOverlap()
    const { status } = await call("PATCH", { id: "BK-1", status: "cancelled" })
    assert.equal(status, 200)
    assert.equal((await row("BK-1")).status, "cancelled")
    // Jan 10 and 11 are freed; Jan 12 stays blocked for BK-6
    assert.deepEqual(await blocked(), ["2027-01-12", "2027-01-13", "2027-01-20", "2027-01-21", "2027-01-30"])
    assert.deepEqual(await blocked("house-23"), ["2027-01-10", "2027-01-11", "2027-01-12"])
})

dbTest("a pending booking on the same night does not keep it blocked", async () => {
    await seedOverlap()
    await sql(`UPDATE bookings SET status = 'pending' WHERE id = 'BK-6'`)
    await call("PATCH", { id: "BK-1", status: "cancelled" })
    assert.deepEqual((await blocked()).filter((d) => d < "2027-01-20"), ["2027-01-13"])
})

dbTest("cancelling twice gives the same rows (idempotent)", async () => {
    await seedOverlap()
    assert.equal((await call("PATCH", { id: "BK-1", status: "cancelled" })).status, 200)
    const once = { rows: await bookingRows(), blocked: await blocked() }
    assert.equal((await call("PATCH", { id: "BK-1", status: "cancelled" })).status, 200)
    assert.deepEqual(await bookingRows(), once.rows)
    assert.deepEqual(await blocked(), once.blocked)
})

dbTest("a failure while cancelling rolls everything back; the retry then works", async () => {
    await seedOverlap()
    const before = { rows: await bookingRows(), blocked: await blocked() }
    await sql(`CREATE OR REPLACE FUNCTION fail_unblock() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`)
    await sql(`CREATE TRIGGER fail_unblock BEFORE DELETE ON blocked_dates FOR EACH ROW EXECUTE FUNCTION fail_unblock()`)
    try {
        await assert.rejects(call("PATCH", { id: "BK-1", status: "cancelled" }), /boom/)
    } finally {
        await sql(`DROP TRIGGER fail_unblock ON blocked_dates`)
        await sql(`DROP FUNCTION fail_unblock()`)
    }
    assert.deepEqual(await bookingRows(), before.rows)
    assert.deepEqual(await blocked(), before.blocked)
    assert.equal((await call("PATCH", { id: "BK-1", status: "cancelled" })).status, 200)
    assert.deepEqual((await blocked()).filter((d) => d < "2027-01-20"), ["2027-01-12", "2027-01-13"])
})

dbTest("control: re-confirming the cancelled booking blocks all its nights again", async () => {
    await seedOverlap()
    await call("PATCH", { id: "BK-1", status: "cancelled" })
    await call("PATCH", { id: "BK-1", status: "confirmed" })
    assert.deepEqual((await blocked()).filter((d) => d < "2027-01-20"), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13"])
})

// The Calendar and Bookings now offer "Change dates, total or guests" on stays that are over
dbTest("a stay that is over can be changed: dates, total and guests; past nights blocked by hand don't stand in the way; no email", async () => {
    await seed()
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, source, guests) VALUES
        ('BK-9', 'house-22', 'House 22', 'Guest Nine', '', '2020-03-10', '2020-03-12', 2, 0, 51, 102, 150000, 'confirmed', 'manual', 1)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-22', '2020-03-10'), ('house-22', '2020-03-11'), ('house-22', '2020-03-13')`)
    globalThis.__fakeResend?.reset?.()
    const { status, json } = await call("PATCH", { id: "BK-9", checkIn: "2020-03-11", checkOut: "2020-03-14", totalRwf: 210000, guests: 3 })
    assert.equal(status, 200, JSON.stringify(json))
    assert.deepEqual(await row("BK-9"), {
        id: "BK-9", status: "confirmed", checkIn: "2020-03-11", checkOut: "2020-03-14", nights: 3, freeNights: 0,
        total: 142.76, totalRwf: 210000, pricePerNight: 51, guestName: "Guest Nine",
    })
    assert.equal((await sql(`SELECT guests FROM bookings WHERE id = 'BK-9'`))[0].guests, 3)
    // Its nights moved with it; the upcoming ones are untouched
    assert.deepEqual(await blocked(), ["2020-03-11", "2020-03-12", "2020-03-13", "2027-01-10", "2027-01-11", "2027-01-12", "2027-01-20", "2027-01-21", "2027-01-30"])
    // Another booking's nights still can't be taken, past or not
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, check_in, check_out, nights, price_per_night, total, total_rwf, status)
               VALUES ('BK-10', 'house-22', 'House 22', 'Guest Ten', '', '2020-03-20', '2020-03-22', 2, 51, 102, 150000, 'confirmed')`)
    assert.equal((await call("PATCH", { id: "BK-9", checkIn: "2020-03-19", checkOut: "2020-03-21" })).status, 409)
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(globalThis.__fakeResend?.attempts ?? [], [])
})
