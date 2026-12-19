// Admin session on the routes that change bookings and nights, or list
// guests' contact details: GET and PATCH /api/bookings, POST /api/blocked-dates.
// Without the session they refuse and write nothing; with it they work as
// before. The guest's own booking form and the public dates read stay open.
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

const ROUTES = { bookings: "../app/api/bookings/route.ts", "blocked-dates": "../app/api/blocked-dates/route.ts" }
async function call(path, method, { body, query = "", auth = true } = {}) {
    const { NextRequest } = require("next/server")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest(`http://localhost/api/${path}${query}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await require(ROUTES[path])[method](request)
    return { status: response.status, json: await response.json() }
}

const status = async (id) => (await sql(`SELECT status FROM bookings WHERE id = $1`, [id]))[0]?.status
const blocked = async (house = "house-23") =>
    (await sql(`SELECT to_char(date, 'YYYY-MM-DD') AS d FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])).map((r) => r.d)

// Dates in 2027 so "today" never matters
beforeEach(async () => {
    if (!TEST_DB) return
    await sql(`DELETE FROM bookings`)
    await sql(`DELETE FROM blocked_dates`)
    await sql(`DELETE FROM guide_access`)
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out, nights, free_nights,
                   price_per_night, total, total_rwf, status, guests) VALUES
        ('BK-1', 'house-23', 'House 23', 'Aline M.', 'aline@example.com', '0788000412', '2027-03-18', '2027-03-20', 2, 0, 50, 100, 147100, 'confirmed', 2),
        ('BK-2', 'house-22', 'House 22', 'Bruno K.', 'bruno@example.com', '0788000002', '2027-03-05', '2027-03-07', 2, 0, 50, 100, 147100, 'pending', 1)`)
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-23', '2027-03-18'), ('house-23', '2027-03-19')`)
    globalThis.__fakeResend.reset()
})

// ---- GET /api/bookings: the guest list

dbTest("listing bookings without the session: 401, no guest details", async () => {
    const res = await call("bookings", "GET", { auth: false })
    assert.equal(res.status, 401)
    assert.deepEqual(res.json, { error: "Unauthorized" })
    assert.ok(!JSON.stringify(res.json).includes("aline@example.com"))
})

dbTest("control: with the session, the list comes back as before, house filter too", async () => {
    const all = await call("bookings", "GET")
    assert.equal(all.status, 200)
    assert.deepEqual(all.json.bookings.map((b) => b.id).sort(), ["BK-1", "BK-2"])
    const one = await call("bookings", "GET", { query: "?house=house-22" })
    assert.deepEqual(one.json.bookings.map((b) => b.id), ["BK-2"])
})

// ---- PATCH /api/bookings: status changes

for (const [what, body] of [
    ["confirming", { id: "BK-2", status: "confirmed" }],
    ["cancelling", { id: "BK-1", status: "cancelled", rejectionReason: "dates_unavailable" }],
    ["moving back to pending", { id: "BK-1", status: "pending" }],
]) {
    dbTest(`${what} without the session: 401, nothing changes, no email`, async () => {
        const res = await call("bookings", "PATCH", { body, auth: false })
        assert.equal(res.status, 401)
        assert.equal(await status("BK-1"), "confirmed")
        assert.equal(await status("BK-2"), "pending")
        assert.deepEqual(await blocked("house-23"), ["2027-03-18", "2027-03-19"])
        assert.deepEqual(await blocked("house-22"), [])
        await settle()
        assert.deepEqual(emails(), [])
    })
}

dbTest("a forged cookie is refused the same way", async () => {
    const { NextRequest } = require("next/server")
    const request = new NextRequest("http://localhost/api/bookings", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie: "admin_auth=authenticated" },
        body: JSON.stringify({ id: "BK-2", status: "confirmed" }),
    })
    const res = await require(ROUTES.bookings).PATCH(request)
    assert.equal(res.status, 401)
    assert.equal(await status("BK-2"), "pending")
})

dbTest("control: with the session, confirming blocks the nights and emails the guest, as before; again changes nothing", async () => {
    const first = await call("bookings", "PATCH", { body: { id: "BK-2", status: "confirmed" } })
    assert.equal(first.status, 200)
    assert.equal(await status("BK-2"), "confirmed")
    assert.deepEqual(await blocked("house-22"), ["2027-03-05", "2027-03-06"])
    await settle()
    assert.equal(emails().length, 1)
    assert.ok(JSON.stringify(emails()[0].to).includes("bruno@example.com"))
    const again = await call("bookings", "PATCH", { body: { id: "BK-2", status: "confirmed" } })
    assert.equal(again.status, 200)
    assert.deepEqual(await blocked("house-22"), ["2027-03-05", "2027-03-06"])
})

dbTest("control: with the session, cancelling frees the nights", async () => {
    const res = await call("bookings", "PATCH", { body: { id: "BK-1", status: "cancelled" } })
    assert.equal(res.status, 200)
    assert.equal(await status("BK-1"), "cancelled")
    assert.deepEqual(await blocked("house-23"), [])
})

dbTest("control: with the session, bad input still gets 400 and an unknown booking 404", async () => {
    assert.equal((await call("bookings", "PATCH", { body: { id: "BK-1", status: "done" } })).status, 400)
    assert.equal((await call("bookings", "PATCH", { body: { id: "BK-404", status: "cancelled" } })).status, 404)
})

dbTest("moving dates without the session: still 401, nothing moves", async () => {
    const res = await call("bookings", "PATCH", { body: { id: "BK-1", checkIn: "2027-03-21", checkOut: "2027-03-23" }, auth: false })
    assert.equal(res.status, 401)
    assert.deepEqual(await blocked("house-23"), ["2027-03-18", "2027-03-19"])
})

// ---- POST /api/blocked-dates: closing and opening nights

for (const action of ["block", "unblock"]) {
    dbTest(`${action} without the session: 401, nights untouched`, async () => {
        const res = await call("blocked-dates", "POST", { body: { house: "house-23", dates: ["2027-03-19", "2027-03-25"], action }, auth: false })
        assert.equal(res.status, 401)
        assert.deepEqual(await blocked("house-23"), ["2027-03-18", "2027-03-19"])
    })
}

dbTest("control: with the session, block and unblock work as before, and twice is the same as once", async () => {
    const body = { house: "house-23", dates: ["2027-03-25"], action: "block" }
    for (let i = 0; i < 2; i++) {
        const res = await call("blocked-dates", "POST", { body })
        assert.equal(res.status, 200)
        assert.deepEqual(res.json.dates, ["2027-03-18", "2027-03-19", "2027-03-25"])
    }
    for (let i = 0; i < 2; i++) {
        const res = await call("blocked-dates", "POST", { body: { ...body, action: "unblock" } })
        assert.equal(res.status, 200)
        assert.deepEqual(res.json.dates, ["2027-03-18", "2027-03-19"])
    }
    assert.equal((await call("blocked-dates", "POST", { body: { house: "house-23" } })).status, 400)
})

// ---- what stays open to guests

dbTest("control: reading blocked nights needs no session", async () => {
    const res = await call("blocked-dates", "GET", { query: "?house=house-23", auth: false })
    assert.equal(res.status, 200)
    assert.deepEqual(res.json.dates, ["2027-03-18", "2027-03-19"])
})

dbTest("control: a guest booking from the website needs no session", async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = async () => {
        throw new Error("no network in tests")
    }
    try {
        const res = await call("bookings", "POST", {
            auth: false,
            body: {
                house: "house-23", houseName: "House 23", guestName: "Test Guest", guestEmail: "guest@example.com", guestPhone: "0788000999",
                checkIn: "2027-05-01", checkOut: "2027-05-03", nights: 2, guests: 1, pricePerNight: 50, total: 100, totalRwf: 147100,
            },
        })
        assert.equal(res.status, 201)
        assert.equal(res.json.booking.status, "pending")
    } finally {
        globalThis.fetch = realFetch
    }
})
