// PATCH /api/bookings with the guest's details: the Calendar's Edit booking,
// which saves name, phone, email, note and (optionally) dates, total and
// guests in one transaction, on a real database.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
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

async function call(method, body, { auth = true } = {}) {
    const { NextRequest } = require("next/server")
    const route = require("../app/api/bookings/route.ts")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest("http://localhost/api/bookings", { method, headers, body: JSON.stringify(body) })
    const response = await route[method](request)
    return { status: response.status, json: await response.json() }
}

const rows = () =>
    sql(`SELECT id, status, to_char(check_in, 'YYYY-MM-DD') AS "checkIn", to_char(check_out, 'YYYY-MM-DD') AS "checkOut",
                nights, guests, total, total_rwf AS "totalRwf", guest_name AS "guestName", guest_phone AS "guestPhone",
                guest_email AS "guestEmail", note
         FROM bookings ORDER BY id`)
const row = async (id) => (await rows()).find((r) => r.id === id)
const blocked = async (house = "house-22") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)
const guide = () => sql(`SELECT code, label, source, booking_id AS "bookingId" FROM guide_access ORDER BY code`)

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, guest_email, check_in, check_out, nights, free_nights,
                   guests, price_per_night, total, total_rwf, status, source, note) VALUES
        ('BK-1', 'house-22', 'House 22', 'Guest One', '0788000001', 'one@example.com', '2027-01-10', '2027-01-13', 3, 0, 2, 51, 146.84, 216000, 'confirmed', 'manual', 'Late arrival'),
        ('BK-2', 'house-22', 'House 22', 'Guest Two', '0788000002', '', '2027-01-20', '2027-01-22', 2, 0, 1, 51, 102, 150042, 'confirmed', NULL, ''),
        ('BK-3', 'house-22', 'House 22', 'Guest Three', '0788000003', '', '2027-02-01', '2027-02-03', 2, 0, 1, 51, 102, 150042, 'pending', NULL, ''),
        ('BK-4', 'house-22', 'House 22', 'Guest Four', '0788000004', '', '2027-03-01', '2027-03-03', 2, 0, 1, 51, 102, 150042, 'cancelled', NULL, '')`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES
        ('house-22', '2027-01-10'), ('house-22', '2027-01-11'), ('house-22', '2027-01-12'),
        ('house-22', '2027-01-20'), ('house-22', '2027-01-21')`)
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES
        ('0001', 'Guest One', 'booking', 'BK-1'),
        ('0002', 'Guest Two', 'booking', 'BK-2'),
        ('9999', 'Cleaner', 'manual', NULL)`)
}

const GUIDE_BEFORE = [
    { code: "0001", label: "Guest One", source: "booking", bookingId: "BK-1" },
    { code: "0002", label: "Guest Two", source: "booking", bookingId: "BK-2" },
    { code: "9999", label: "Cleaner", source: "manual", bookingId: null },
]

dbTest("name, phone, email and note change together; the stay is untouched", async () => {
    await seed()
    const before = await rows()
    const { status, json } = await call("PATCH", {
        id: "BK-1",
        guestName: "  Guest Uno ",
        guestPhone: "0788000111",
        guestEmail: "uno@example.com",
        note: "Arrives at 9 pm",
    })
    assert.equal(status, 200)
    assert.equal(json.booking.guestName, "Guest Uno")
    assert.deepEqual(await row("BK-1"), {
        ...before.find((r) => r.id === "BK-1"),
        guestName: "Guest Uno",
        guestPhone: "0788000111",
        guestEmail: "uno@example.com",
        note: "Arrives at 9 pm",
    })
    // Nothing else moved
    assert.deepEqual((await rows()).filter((r) => r.id !== "BK-1"), before.filter((r) => r.id !== "BK-1"))
    assert.deepEqual(await blocked(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-20", "2027-01-21"])
    // The House Guide code follows the new phone, named for the guest; the others stay
    assert.deepEqual(await guide(), [
        { code: "0002", label: "Guest Two", source: "booking", bookingId: "BK-2" },
        { code: "0111", label: "Guest Uno", source: "booking", bookingId: "BK-1" },
        { code: "9999", label: "Cleaner", source: "manual", bookingId: null },
    ])
})

dbTest("everything at once: new dates, total and guests move the blocks with the guest's details", async () => {
    await seed()
    const { status, json } = await call("PATCH", {
        id: "BK-1",
        guestName: "Guest One B",
        guestPhone: "0788000001",
        guestEmail: "one@example.com",
        note: "Late arrival",
        checkIn: "2027-01-12",
        checkOut: "2027-01-16",
        totalRwf: 300000,
        guests: 4,
    })
    assert.equal(status, 200)
    assert.equal(json.booking.nights, 4)
    const r = await row("BK-1")
    assert.deepEqual([r.checkIn, r.checkOut, r.nights, r.guests, r.totalRwf, r.guestName], ["2027-01-12", "2027-01-16", 4, 4, 300000, "Guest One B"])
    assert.equal(r.total, Math.round((300000 / 1471) * 100) / 100)
    assert.deepEqual(await blocked(), ["2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-20", "2027-01-21"])
    // Same phone: the code stays, relabelled with the new name
    assert.deepEqual(await guide(), GUIDE_BEFORE.map((g) => (g.code === "0001" ? { ...g, label: "Guest One B" } : g)))
})

dbTest("dates on taken nights refuse the whole edit: the name is not saved either", async () => {
    await seed()
    const before = await rows()
    const { status, json } = await call("PATCH", {
        id: "BK-1",
        guestName: "Someone Else",
        guestPhone: "0788000999",
        checkIn: "2027-01-19",
        checkOut: "2027-01-21",
    })
    assert.equal(status, 409)
    assert.deepEqual(json.unavailableDates, ["2027-01-20"])
    assert.deepEqual(await rows(), before)
    assert.deepEqual(await blocked(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-20", "2027-01-21"])
    assert.deepEqual(await guide(), GUIDE_BEFORE)
})

dbTest("bad details are refused before anything is written", async () => {
    await seed()
    const before = await rows()
    const cases = [
        [{ guestName: "   " }, "The guest's name can't be empty"],
        [{ guestName: "x".repeat(121) }, "The guest's name can be at most 120 characters"],
        [{ guestName: 5 }, "The guest's name can't be empty"],
        [{ guestPhone: "1".repeat(41) }, "The phone can be at most 40 characters"],
        [{ guestEmail: "not-an-email" }, "That email doesn't look right"],
        [{ guestEmail: 7 }, "That email doesn't look right"],
        [{ guestName: "Ok", note: "x".repeat(2001) }, "The note can be at most 2000 characters"],
        [{ guestName: "Ok", totalRwf: 100 }, "Send the dates with the total or guests"],
        [{ guestName: "Ok", checkIn: "2027-01-10", checkOut: "2027-01-12", totalRwf: 0 }, "The amount paid must be more than 0"],
        [{ guestName: "Ok", checkIn: "2027-01-10", checkOut: "2027-01-12", guests: 21 }, "Guests must be a whole number from 1 to 20"],
    ]
    for (const [body, error] of cases) {
        const res = await call("PATCH", { id: "BK-1", ...body })
        assert.equal(res.status, 400, JSON.stringify(body))
        assert.equal(res.json.error, error)
    }
    assert.deepEqual(await rows(), before)
    assert.deepEqual(await guide(), GUIDE_BEFORE)
})

dbTest("an empty phone and email are allowed; fields left out are kept", async () => {
    await seed()
    const { status } = await call("PATCH", { id: "BK-1", guestPhone: "", guestEmail: "" })
    assert.equal(status, 200)
    const r = await row("BK-1")
    assert.deepEqual([r.guestName, r.guestPhone, r.guestEmail, r.note], ["Guest One", "", "", "Late arrival"])
    // No phone, no code: this booking's code goes; nothing is added
    assert.deepEqual(await guide(), GUIDE_BEFORE.filter((g) => g.code !== "0001"))
})

dbTest("a new name alone relabels this booking's guide code, never someone else's", async () => {
    await seed()
    await call("PATCH", { id: "BK-1", guestName: "Guest Renamed" })
    assert.equal((await guide()).find((g) => g.code === "0001").label, "Guest Renamed")
    // BK-3 (pending) shares no code; a code owned by another booking keeps its label
    await sql(`UPDATE bookings SET guest_phone = '0788000002', status = 'confirmed' WHERE id = 'BK-3'`)
    await call("PATCH", { id: "BK-3", guestName: "Not The Owner" })
    assert.equal((await guide()).find((g) => g.code === "0002").label, "Guest Two")
})

dbTest("a pending booking's new phone adds no guide code", async () => {
    await seed()
    const { status } = await call("PATCH", { id: "BK-3", guestPhone: "0788000333", guestName: "Guest Three" })
    assert.equal(status, 200)
    assert.equal((await row("BK-3")).guestPhone, "0788000333")
    assert.deepEqual(await guide(), GUIDE_BEFORE)
})

dbTest("a cancelled booking's details can change; its dates cannot", async () => {
    await seed()
    const ok = await call("PATCH", { id: "BK-4", guestName: "Guest Four B", note: "Refunded" })
    assert.equal(ok.status, 200)
    assert.deepEqual([(await row("BK-4")).guestName, (await row("BK-4")).note], ["Guest Four B", "Refunded"])
    const moved = await call("PATCH", { id: "BK-4", guestName: "Guest Four C", checkIn: "2027-03-05", checkOut: "2027-03-07" })
    assert.equal(moved.status, 409)
    assert.equal(moved.json.error, "A cancelled booking cannot be moved")
    assert.equal((await row("BK-4")).guestName, "Guest Four B")
    assert.deepEqual(await guide(), GUIDE_BEFORE)
})

dbTest("sending the same edit twice ends in the same state (a retry is safe)", async () => {
    await seed()
    const edit = {
        id: "BK-1",
        guestName: "Guest Uno",
        guestPhone: "0788000111",
        guestEmail: "uno@example.com",
        note: "Twice",
        checkIn: "2027-01-11",
        checkOut: "2027-01-14",
        totalRwf: 250000,
        guests: 3,
    }
    assert.equal((await call("PATCH", edit)).status, 200)
    const once = { rows: await rows(), blocked: await blocked(), guide: await guide() }
    assert.equal((await call("PATCH", edit)).status, 200)
    assert.deepEqual({ rows: await rows(), blocked: await blocked(), guide: await guide() }, once)
    assert.equal(once.guide.filter((g) => g.bookingId === "BK-1").length, 1)
    assert.deepEqual(once.guide.find((g) => g.bookingId === "BK-1"), { code: "0111", label: "Guest Uno", source: "booking", bookingId: "BK-1" })
    assert.equal(once.rows.find((r) => r.id === "BK-1").guestName, "Guest Uno")
})

dbTest("no booking: 404; signed out: 401; nothing written", async () => {
    await seed()
    const before = await rows()
    assert.equal((await call("PATCH", { id: "BK-404", guestName: "X" })).status, 404)
    assert.equal((await call("PATCH", { id: "", guestName: "X" })).status, 400)
    assert.equal((await call("PATCH", { id: "BK-1", guestName: "X" }, { auth: false })).status, 401)
    assert.deepEqual(await rows(), before)
})

dbTest("requests without guest details still take their old paths", async () => {
    await seed()
    // A note alone: only the note changes
    const n = await call("PATCH", { id: "BK-1", note: "Only the note" })
    assert.equal(n.status, 200)
    assert.equal((await row("BK-1")).note, "Only the note")
    assert.equal((await row("BK-1")).guestName, "Guest One")
    // Dates alone: the old move, guests kept
    const d = await call("PATCH", { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-12" })
    assert.equal(d.status, 200)
    assert.deepEqual([(await row("BK-1")).nights, (await row("BK-1")).guests], [2, 2])
    // A status with a name still goes to the status path (the name is ignored)
    const s = await call("PATCH", { id: "BK-3", status: "confirmed", guestName: "Ignored" })
    assert.equal(s.status, 200)
    assert.deepEqual([(await row("BK-3")).status, (await row("BK-3")).guestName], ["confirmed", "Guest Three"])
})
