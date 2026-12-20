// POST /api/airbnb-links {action: "details"}: the host records the guest of an
// Airbnb "Reserved" stay (name, guests, phone, payout, note) from the Calendar,
// on a real database. The first save adds a booking on Airbnb's dates and links
// it to the reservation; later saves update that booking. No email may go out.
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

async function post(body, { auth = true } = {}) {
    const { NextRequest } = require("next/server")
    const route = require("../app/api/airbnb-links/route.ts")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest("http://localhost/api/airbnb-links", { method: "POST", headers, body: JSON.stringify(body) })
    const response = await route.POST(request)
    return { status: response.status, json: await response.json() }
}

const bookings = () =>
    sql(`SELECT id, house, house_name AS "houseName", status, source, to_char(check_in, 'YYYY-MM-DD') AS "checkIn", to_char(check_out, 'YYYY-MM-DD') AS "checkOut",
                nights, free_nights AS "freeNights", guests, guest_name AS "guestName", guest_email AS "guestEmail", guest_phone AS "guestPhone",
                note, price_per_night AS "pricePerNight", total, total_rwf AS "totalRwf"
         FROM bookings ORDER BY id`)
const blocked = async (house = "house-23") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)
const setting = async (house = "house-23") => (await sql(`SELECT value FROM house_settings WHERE key = 'airbnb-links' AND house = $1`, [house]))[0]?.value
const guide = () => sql(`SELECT code, label, booking_id AS "bookingId" FROM guide_access ORDER BY code`)

// Dates in 2027 so "today" never matters
async function seed() {
    await sql(`DROP TRIGGER IF EXISTS fail_block ON blocked_dates`)
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`DELETE FROM house_settings`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, source, guests) VALUES
        ('BK-1', 'house-23', 'House 23', 'Aline M.', 'aline@example.com', '0788000412', '2027-03-18', '2027-03-26', 8, 0, 50, 397.69, 585000, 'confirmed', NULL, 2),
        ('BK-4', 'house-23', 'House 23', 'Didier N.', 'didier@example.com', '0788000004', '2027-04-01', '2027-04-03', 2, 0, 50, 100, 147100, 'cancelled', NULL, 1)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-23', '2027-03-30')`)
    await sql(`INSERT INTO guide_access (code, label, source, booking_id) VALUES ('0412', 'Aline M.', 'booking', 'BK-1')`)
    // Another setting of the same table, which must never be touched
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('feed-reads', 'house-23', '[{"at":"2027-01-01T00:00:00Z","userAgent":"Airbnb"}]'::jsonb)`)
    globalThis.__fakeResend.reset()
}
beforeEach(async () => {
    if (TEST_DB) await seed()
})

const DETAILS = (over = {}) => ({
    action: "details",
    house: "house-23",
    start: "2027-05-10",
    end: "2027-05-13",
    guestName: "  Grace Uwase ",
    guests: 2,
    guestPhone: " +250 788 000 777 ",
    totalRwf: 225000,
    note: " Arrives late ",
    ...over,
})
const KEY = "2027-05-10:2027-05-13"
const before = async () => ({ bookings: await bookings(), blocked: await blocked(), blocked22: await blocked("house-22"), links: await setting(), links22: await setting("house-22"), guide: await guide() })

// --- First save: a booking on Airbnb's dates, linked ---

dbTest("first save: a confirmed booking recorded by hand on Airbnb's dates, nights blocked, linked, no email", async () => {
    const { status, json } = await post(DETAILS())
    assert.equal(status, 201, JSON.stringify(json))
    const added = (await bookings()).filter((b) => b.id !== "BK-1" && b.id !== "BK-4")
    assert.equal(added.length, 1)
    const b = added[0]
    assert.deepEqual(
        { ...b, id: undefined },
        {
            id: undefined,
            house: "house-23",
            houseName: "House 23",
            status: "confirmed",
            source: "manual",
            checkIn: "2027-05-10",
            checkOut: "2027-05-13",
            nights: 3,
            freeNights: 0,
            guests: 2,
            guestName: "Grace Uwase",
            guestEmail: "",
            guestPhone: "+250 788 000 777",
            note: "Arrives late",
            pricePerNight: 50.99,
            total: 152.96,
            totalRwf: 225000,
        }
    )
    assert.equal(json.booking.id, b.id)
    assert.deepEqual(await blocked(), ["2027-03-30", "2027-05-10", "2027-05-11", "2027-05-12"])
    assert.deepEqual(await setting(), { links: { [KEY]: b.id }, dismissed: [] })
    assert.deepEqual(json.links, { links: { [KEY]: b.id }, dismissed: [] })
    // Untouched: the other house, other settings, guide codes (none added for a booking recorded by hand)
    assert.equal(await setting("house-22"), undefined)
    assert.deepEqual(await blocked("house-22"), [])
    assert.deepEqual(await guide(), [{ code: "0412", label: "Aline M.", bookingId: "BK-1" }])
    assert.equal((await sql(`SELECT count(*)::int AS n FROM house_settings WHERE key = 'feed-reads'`))[0].n, 1)
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("phone and note are optional", async () => {
    const body = DETAILS()
    delete body.guestPhone
    delete body.note
    const { status, json } = await post(body)
    assert.equal(status, 201, JSON.stringify(json))
    assert.equal(json.booking.guestPhone, "")
    assert.equal(json.booking.note, "")
})

dbTest("an existing link is kept: another reservation's link stays as it was", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-links', 'house-23', $1::jsonb)`, [
        JSON.stringify({ links: { "2027-03-18:2027-03-26": "BK-1" }, dismissed: ["2027-06-01:2027-06-03"] }),
    ])
    const { status, json } = await post(DETAILS())
    assert.equal(status, 201)
    assert.deepEqual(await setting(), { links: { "2027-03-18:2027-03-26": "BK-1", [KEY]: json.booking.id }, dismissed: ["2027-06-01:2027-06-03"] })
})

// --- Later saves: the same booking changes ---

dbTest("saving again updates the same booking: name, guests, phone, note, payout; dates and blocks stay; no email", async () => {
    const first = await post(DETAILS())
    const id = first.json.booking.id
    const { status, json } = await post(DETAILS({ guestName: "Grace U.", guests: 3, guestPhone: "", totalRwf: 240000, note: "" }))
    assert.equal(status, 200, JSON.stringify(json))
    const all = await bookings()
    assert.equal(all.length, 3, "no second booking")
    const b = all.find((x) => x.id === id)
    assert.deepEqual(
        [b.guestName, b.guests, b.guestPhone, b.note, b.totalRwf, b.total, b.pricePerNight, b.checkIn, b.checkOut, b.nights, b.status, b.source],
        ["Grace U.", 3, "", "", 240000, 163.15, 54.38, "2027-05-10", "2027-05-13", 3, "confirmed", "manual"]
    )
    assert.deepEqual(await blocked(), ["2027-03-30", "2027-05-10", "2027-05-11", "2027-05-12"])
    assert.deepEqual(await setting(), { links: { [KEY]: id }, dismissed: [] })
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("saving again with the same payout keeps the stored amounts exactly", async () => {
    const { json } = await post(DETAILS())
    const id = json.booking.id
    // Amounts as Add booking would have stored them, not the ones this route works out
    await sql(`UPDATE bookings SET total = 153, price_per_night = 51 WHERE id = $1`, [id])
    assert.equal((await post(DETAILS({ guestName: "Grace" }))).status, 200)
    const b = (await bookings()).find((x) => x.id === id)
    assert.deepEqual([b.guestName, b.totalRwf, b.total, b.pricePerNight], ["Grace", 225000, 153, 51])
})

dbTest("sent twice at the same time: one booking, one link", async () => {
    const [a, b] = await Promise.all([post(DETAILS()), post(DETAILS({ guestName: "Grace U." }))])
    assert.deepEqual([a.status, b.status].sort(), [200, 201])
    const added = (await bookings()).filter((x) => x.id !== "BK-1" && x.id !== "BK-4")
    assert.equal(added.length, 1)
    assert.deepEqual(await setting(), { links: { [KEY]: added[0].id }, dismissed: [] })
})

dbTest("a link to a cancelled booking: a new booking is recorded and the link moves to it", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-links', 'house-23', $1::jsonb)`, [JSON.stringify({ links: { [KEY]: "BK-4" }, dismissed: [] })])
    const { status, json } = await post(DETAILS())
    assert.equal(status, 201)
    assert.notEqual(json.booking.id, "BK-4")
    assert.deepEqual(await setting(), { links: { [KEY]: json.booking.id }, dismissed: [] })
    assert.equal((await bookings()).find((b) => b.id === "BK-4").status, "cancelled")
})

dbTest("a link to a booking that no longer exists: a new booking is recorded", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-links', 'house-23', $1::jsonb)`, [JSON.stringify({ links: { [KEY]: "BK-999" }, dismissed: [] })])
    const { status, json } = await post(DETAILS())
    assert.equal(status, 201)
    assert.deepEqual(await setting(), { links: { [KEY]: json.booking.id }, dismissed: [] })
})

// --- Refused, nothing written ---

dbTest("a reservation merged with a website booking: 409, the website booking is not changed", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-links', 'house-23', $1::jsonb)`, [JSON.stringify({ links: { "2027-03-19:2027-03-26": "BK-1" }, dismissed: [] })])
    const was = await before()
    const { status, json } = await post(DETAILS({ start: "2027-03-19", end: "2027-03-26" }))
    assert.equal(status, 409)
    assert.match(json.error, /merged with a website booking/)
    assert.deepEqual(await before(), was)
})

dbTest("nights held by another booking: 409 (a double booking to resolve first), nothing written", async () => {
    const was = await before()
    const { status, json } = await post(DETAILS({ start: "2027-03-24", end: "2027-03-28" }))
    assert.equal(status, 409)
    assert.match(json.error, /Resolve the double booking/)
    assert.deepEqual(await before(), was)
})

dbTest("a cancelled booking's nights are free to take; a pending one's are not", async () => {
    assert.equal((await post(DETAILS({ start: "2027-04-01", end: "2027-04-03" }))).status, 201)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights, price_per_night, total, total_rwf, status, guests)
               VALUES ('BK-5', 'house-23', 'House 23', 'Eric P.', 'eric@example.com', '', '2027-07-01', '2027-07-04', 3, 50, 150, 220650, 'pending', 1)`)
    assert.equal((await post(DETAILS({ start: "2027-07-03", end: "2027-07-05" }))).status, 409)
})

dbTest("hand-blocked nights don't stand in the way (Airbnb nights are often closed here already)", async () => {
    const { status } = await post(DETAILS({ start: "2027-03-29", end: "2027-03-31" }))
    assert.equal(status, 201)
    assert.deepEqual(await blocked(), ["2027-03-29", "2027-03-30"])
})

dbTest("bad input: 400 and nothing written", async () => {
    const was = await before()
    const cases = [
        [{ house: "house-99" }, /Unknown house/],
        [{ start: "2027-05-13", end: "2027-05-10" }, /dates are not valid/],
        [{ start: "2027-5-10" }, /dates are not valid/],
        [{ guestName: "   " }, /name can't be empty/],
        [{ guestName: "x".repeat(121) }, /at most 120/],
        [{ guests: 0 }, /Guests must be/],
        [{ guests: 21 }, /Guests must be/],
        [{ guests: 1.5 }, /Guests must be/],
        [{ guests: "two" }, /Guests must be/],
        [{ totalRwf: 0 }, /payout must be more than 0/],
        [{ totalRwf: "abc" }, /payout must be more than 0/],
        [{ guestPhone: 788 }, /phone/],
        [{ guestPhone: "1".repeat(41) }, /phone/],
        [{ note: "x".repeat(2001) }, /note can be at most/],
        [{ note: 5 }, /note can be at most/],
    ]
    for (const [over, error] of cases) {
        const { status, json } = await post(DETAILS(over))
        assert.equal(status, 400, JSON.stringify(over))
        assert.match(json.error, error, JSON.stringify(over))
    }
    assert.deepEqual(await before(), was)
    await settle()
    assert.deepEqual(emails(), [])
})

dbTest("without the admin session: 401, nothing written", async () => {
    const was = await before()
    assert.equal((await post(DETAILS(), { auth: false })).status, 401)
    assert.deepEqual(await before(), was)
})

// --- A failure part way rolls back; trying again works ---

dbTest("a failure after the booking is inserted leaves nothing behind; the retry records one booking", async () => {
    await sql(`CREATE OR REPLACE FUNCTION fail_block_fn() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'blocked_dates is down'; END $$ LANGUAGE plpgsql`)
    await sql(`CREATE TRIGGER fail_block BEFORE INSERT ON blocked_dates FOR EACH ROW EXECUTE FUNCTION fail_block_fn()`)
    const was = await before()
    await assert.rejects(post(DETAILS()), /blocked_dates is down/)
    assert.deepEqual(await before(), was, "booking insert rolled back with the failed block")
    await sql(`DROP TRIGGER fail_block ON blocked_dates`)
    const { status, json } = await post(DETAILS())
    assert.equal(status, 201)
    assert.equal((await bookings()).length, 3)
    assert.deepEqual(await setting(), { links: { [KEY]: json.booking.id }, dismissed: [] })
    await settle()
    assert.deepEqual(emails(), [])
})

// --- The Calendar then draws one stay ---

dbTest("after saving, the Calendar draws the booking with the reservation linked, not a second Airbnb bar", async () => {
    const { json } = await post(DETAILS())
    const { buildStays } = require("../lib/calendar-grid.ts")
    const all = await bookings()
    const stays = buildStays({
        bookings: all,
        airbnb: { "house-23": [{ start: "2027-05-10", end: "2027-05-13", summary: "Reserved" }] },
        blocked: { "house-23": await blocked() },
        houses: ["house-23"],
        links: { "house-23": (await setting()).links },
    })
    const may = stays.filter((s) => s.checkIn === "2027-05-10")
    assert.deepEqual(may.map((s) => [s.id, s.kind, s.guestName, s.guests, s.linkedEvent]), [[json.booking.id, "website", "Grace Uwase", 2, KEY]])
})
