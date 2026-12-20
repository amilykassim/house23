// PATCH /api/bookings on a booking merged with an Airbnb reservation: its
// dates are Airbnb's, so moving it is refused (409, nothing written) on both
// ways in (the Calendar's Edit booking and the Bookings page's Change dates),
// while guests, total, name, phone and note still change. Unlinking lets it
// move again. On a real database.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost. Guest details are invented.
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

async function request(path, routeFile, method, body) {
    const { NextRequest } = require("next/server")
    const route = require(routeFile)
    const headers = { "content-type": "application/json", cookie: await require("./helpers/admin-cookie.cjs").adminCookie() }
    const response = await route[method](new NextRequest(`http://localhost${path}`, { method, headers, body: JSON.stringify(body) }))
    return { status: response.status, json: await response.json() }
}
const patch = (body) => request("/api/bookings", "../app/api/bookings/route.ts", "PATCH", body)
const links = (body) => request("/api/airbnb-links", "../app/api/airbnb-links/route.ts", "POST", body)

const rows = () =>
    sql(`SELECT id, status, to_char(check_in, 'YYYY-MM-DD') AS "checkIn", to_char(check_out, 'YYYY-MM-DD') AS "checkOut",
                nights, guests, total, total_rwf AS "totalRwf", guest_name AS "guestName", guest_phone AS "guestPhone",
                guest_email AS "guestEmail", note
         FROM bookings ORDER BY id`)
const row = async (id) => (await rows()).find((r) => r.id === id)
const blocked = async (house = "house-22") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)
const everything = async () => ({ rows: await rows(), blocked: await blocked(), guide: await sql(`SELECT * FROM guide_access ORDER BY code`) })

// BK-1 is merged with the Airbnb reservation of the same nights; BK-2 is not. Dates in 2027 so "today" never matters.
async function seed({ linkHouse = "house-22" } = {}) {
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`DELETE FROM house_settings`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_phone, guest_email, check_in, check_out, nights, free_nights,
                   guests, price_per_night, total, total_rwf, status, source, note) VALUES
        ('BK-1', 'house-22', 'House 22', 'Guest One', '0788000001', '', '2027-01-10', '2027-01-13', 3, 0, 2, 51, 146.84, 216000, 'confirmed', 'manual', 'From Airbnb'),
        ('BK-2', 'house-22', 'House 22', 'Guest Two', '0788000002', '', '2027-01-20', '2027-01-22', 2, 0, 1, 51, 102, 150042, 'confirmed', NULL, '')`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES
        ('house-22', '2027-01-10'), ('house-22', '2027-01-11'), ('house-22', '2027-01-12'),
        ('house-22', '2027-01-20'), ('house-22', '2027-01-21')`)
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES ('0001', 'Guest One', 'booking', 'BK-1'), ('0002', 'Guest Two', 'booking', 'BK-2')`)
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-links', $1, $2::jsonb)`, [
        linkHouse,
        JSON.stringify({ links: { "2027-01-10:2027-01-13": "BK-1" }, dismissed: [] }),
    ])
}

const MOVE = { checkIn: "2027-01-14", checkOut: "2027-01-17" }

dbTest("merged: new dates from Edit booking are refused, and nothing at all is written (twice)", async () => {
    await seed()
    const before = await everything()
    for (let i = 0; i < 2; i++) {
        const { status, json } = await patch({ id: "BK-1", guestName: "Guest Uno", guestPhone: "0788000111", guestEmail: "", note: "x", ...MOVE, totalRwf: 300000, guests: 3 })
        assert.equal(status, 409)
        assert.equal(json.linked, true)
        assert.match(json.error, /merged with an Airbnb reservation/)
        assert.match(json.error, /Unlink it first/)
        // One transaction: the name, phone and note in the same request are not saved either
        assert.deepEqual(await everything(), before)
    }
})

dbTest("merged: new dates from the Bookings page's Change dates are refused, nothing written", async () => {
    await seed()
    const before = await everything()
    for (const body of [{ id: "BK-1", ...MOVE }, { id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-14" }, { id: "BK-1", checkIn: "2027-01-09", checkOut: "2027-01-13", totalRwf: 1 }]) {
        const { status, json } = await patch(body)
        assert.equal(status, 409, JSON.stringify(body))
        assert.equal(json.linked, true)
    }
    assert.deepEqual(await everything(), before)
})

dbTest("merged: guests and total change with the same dates, from both ways in", async () => {
    await seed()
    // Bookings page
    let res = await patch({ id: "BK-1", checkIn: "2027-01-10", checkOut: "2027-01-13", totalRwf: 250000, guests: 4 })
    assert.equal(res.status, 200)
    let r = await row("BK-1")
    assert.deepEqual([r.checkIn, r.checkOut, r.nights, r.guests, r.totalRwf], ["2027-01-10", "2027-01-13", 3, 4, 250000])
    // Calendar's Edit booking, with the guest's details
    res = await patch({ id: "BK-1", guestName: "Guest Uno", guestPhone: "0788000001", guestEmail: "", note: "Paid on Airbnb", checkIn: "2027-01-10", checkOut: "2027-01-13", totalRwf: 260000, guests: 2 })
    assert.equal(res.status, 200)
    r = await row("BK-1")
    assert.deepEqual([r.checkIn, r.checkOut, r.guests, r.totalRwf, r.guestName, r.note], ["2027-01-10", "2027-01-13", 2, 260000, "Guest Uno", "Paid on Airbnb"])
    // The nights stay blocked as they were
    assert.deepEqual(await blocked(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-20", "2027-01-21"])
    // And the link stays
    const setting = (await sql(`SELECT value FROM house_settings WHERE key = 'airbnb-links' AND house = 'house-22'`))[0].value
    assert.deepEqual(setting.links, { "2027-01-10:2027-01-13": "BK-1" })
})

dbTest("merged: the guest's details and note alone still save", async () => {
    await seed()
    const { status } = await patch({ id: "BK-1", guestName: "Guest Uno", guestPhone: "0788000001", guestEmail: "", note: "Gate code sent" })
    assert.equal(status, 200)
    const r = await row("BK-1")
    assert.deepEqual([r.guestName, r.note, r.checkIn, r.checkOut], ["Guest Uno", "Gate code sent", "2027-01-10", "2027-01-13"])
    assert.equal((await patch({ id: "BK-1", note: "Only the note" })).status, 200)
})

dbTest("not merged: moving works as before; another booking's link doesn't lock it", async () => {
    await seed()
    const { status, json } = await patch({ id: "BK-2", checkIn: "2027-01-24", checkOut: "2027-01-26" })
    assert.equal(status, 200)
    assert.equal(json.booking.checkIn, "2027-01-24")
    assert.deepEqual(await blocked(), ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-24", "2027-01-25"])
})

dbTest("a link stored on another house doesn't lock the booking (as the Calendar ignores it)", async () => {
    await seed({ linkHouse: "house-23" })
    assert.equal((await patch({ id: "BK-1", ...MOVE })).status, 200)
    assert.equal((await row("BK-1")).checkIn, "2027-01-14")
})

dbTest("unlinked: the booking moves again; refused, then unlink, then the same request goes through", async () => {
    await seed()
    assert.equal((await patch({ id: "BK-1", ...MOVE })).status, 409)
    const un = await links({ action: "unlink", house: "house-22", bookingId: "BK-1" })
    assert.equal(un.status, 200)
    assert.deepEqual(un.json.links.links, {})
    const { status } = await patch({ id: "BK-1", ...MOVE })
    assert.equal(status, 200)
    const r = await row("BK-1")
    assert.deepEqual([r.checkIn, r.checkOut, r.nights], ["2027-01-14", "2027-01-17", 3])
    assert.deepEqual(await blocked(), ["2027-01-14", "2027-01-15", "2027-01-16", "2027-01-20", "2027-01-21"])
    // The same request again: already there, nothing more changes
    assert.equal((await patch({ id: "BK-1", ...MOVE })).status, 200)
    assert.deepEqual(await blocked(), ["2027-01-14", "2027-01-15", "2027-01-16", "2027-01-20", "2027-01-21"])
})

dbTest("merging still sets the booking's dates (the merge path is not the locked one)", async () => {
    await seed()
    const merged = await links({
        action: "merge",
        house: "house-22",
        bookingId: "BK-2",
        start: "2027-01-24",
        end: "2027-01-26",
        checkIn: "2027-01-24",
        checkOut: "2027-01-26",
        guestName: "Guest Two",
        guestPhone: "0788000002",
        guests: 1,
        totalRwf: 150042,
    })
    assert.equal(merged.status, 200, JSON.stringify(merged.json))
    assert.deepEqual([(await row("BK-2")).checkIn, (await row("BK-2")).checkOut], ["2027-01-24", "2027-01-26"])
    // And from then on it is locked too
    assert.equal((await patch({ id: "BK-2", checkIn: "2027-01-27", checkOut: "2027-01-29" })).status, 409)
})
