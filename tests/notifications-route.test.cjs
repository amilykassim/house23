// The admin's notifications on a real database: /api/notifications (admin
// only), a guest's website booking and a Pennywise expense telling the bell,
// the checks run when the bell asks, and saving the same thing twice telling
// it once. A failed notification never fails the booking or the expense.
//
// Needs a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost. Guest names are invented.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
process.env.RESEND_API_KEY = "re_fake_key_for_tests"
process.env.PENNYWISE_HOOK_SECRET = "hook-secret-for-tests"
require("./helpers/ts-loader.cjs")
const { test, after, beforeEach } = require("node:test")
const assert = require("node:assert/strict")

const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)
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

const ROUTES = {
    notifications: "../app/api/notifications/route.ts",
    bookings: "../app/api/bookings/route.ts",
    "hooks/expense": "../app/api/hooks/expense/route.ts",
}
async function call(path, method, { body, query = "", auth = true, headers: extra = {} } = {}) {
    const { NextRequest } = require("next/server")
    const headers = { "content-type": "application/json", ...extra }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest(`http://localhost/api/${path}${query}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await require(ROUTES[path])[method](request)
    return { status: response.status, json: await response.json() }
}

const notify = () => require("../lib/notify.ts")
const saved = async () => sql(`SELECT key, kind, title, body, href, read_at IS NOT NULL AS read FROM notifications ORDER BY id`)
const kigaliDay = (ms) => require("../lib/notifications.ts").kigaliDay(ms)

const WEBSITE_BOOKING = {
    house: "house-23",
    houseName: "House 23",
    guestName: "Aline K.",
    guestEmail: "aline@example.com",
    guestPhone: "0788000412",
    checkIn: "2027-04-10",
    checkOut: "2027-04-13",
    nights: 3,
    guests: 2,
    pricePerNight: 50,
    total: 150,
    totalRwf: 210000,
    momoTransactionId: "MP123",
}
const PW_ID = "6f1c2a3b-1d2e-4f50-8a6b-7c8d9e0f1a2b"
const pennywise = (over = {}) => ({ id: PW_ID, house: "house-23", category: "Cleaning", amount: 15000, day: "2027-04-02", note: "", ...over })
const hook = (body) => call("hooks/expense", "POST", { body, auth: false, headers: { "x-velstays-key": "hook-secret-for-tests" } })

beforeEach(async () => {
    if (!TEST_DB) return
    for (const t of ["notifications", "bookings", "blocked_dates", "guide_access", "expenses", "house_settings"]) await sql(`DELETE FROM ${t}`)
    // Airbnb has just read both calendar links, so the checks have nothing to say unless a test sets that up
    const recent = JSON.stringify([{ at: new Date().toISOString(), userAgent: "Airbnb" }])
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('feed-reads', 'house-23', $1), ('feed-reads', 'house-22', $1)`, [recent])
    globalThis.__fakeResend.reset()
    notify().resetChecks()
})

// ---- Admin only

dbTest("without the session: GET and PATCH answer 401 and change nothing", async () => {
    await sql(`INSERT INTO notifications (key, kind, title) VALUES ('booking:BK-9', 'booking-request', 'Booking request · House 23')`)
    const get = await call("notifications", "GET", { auth: false })
    assert.equal(get.status, 401)
    assert.deepEqual(get.json, { error: "Unauthorized" })
    for (const body of [{ all: true }, { ids: [1] }]) {
        const patch = await call("notifications", "PATCH", { body, auth: false })
        assert.equal(patch.status, 401)
    }
    assert.deepEqual((await saved()).map((n) => n.read), [false])
})

// ---- A guest books on the website

dbTest("website booking: saved as before, admin and guest emailed as before, and one unread notification", async () => {
    const res = await call("bookings", "POST", { body: WEBSITE_BOOKING, auth: false })
    assert.equal(res.status, 201)
    const id = res.json.booking.id
    assert.equal(res.json.booking.status, "pending")
    assert.equal((await sql(`SELECT count(*)::int AS n FROM bookings WHERE id = $1`, [id]))[0].n, 1)
    await settle()
    // Control: the same two emails as before this change
    assert.equal(globalThis.__fakeResend.attempts.length, 2)

    assert.deepEqual(await saved(), [
        {
            key: `booking:${id}`,
            kind: "booking-request",
            title: "Booking request · House 23",
            body: "Aline K. · from {day} · 3 nights · 210,000 RWF",
            href: `/admin/calendar?booking=${id}`,
            read: false,
        },
    ])
    const list = await call("notifications", "GET")
    assert.equal(list.status, 200)
    assert.equal(list.json.unread, 1)
    assert.equal(list.json.notifications[0].title, "Booking request · House 23")
    assert.equal(list.json.notifications[0].day, "2027-04-10")
    assert.equal(list.json.notifications[0].read, false)
})

dbTest("control: a booking added by hand in the admin tells no one (the admin made it)", async () => {
    const res = await call("bookings", "POST", { body: { manual: true, house: "house-23", guestName: "Eric N.", checkIn: "2027-05-01", checkOut: "2027-05-03", totalRwf: 140000 } })
    assert.equal(res.status, 201)
    assert.deepEqual(await saved(), [])
})

dbTest("control: a refused website booking (dates taken) tells nothing", async () => {
    await sql(`INSERT INTO blocked_dates (house, date) VALUES ('house-23', '2027-04-11')`)
    const res = await call("bookings", "POST", { body: WEBSITE_BOOKING, auth: false })
    assert.equal(res.status, 409)
    assert.deepEqual(await saved(), [])
})

dbTest("no notifications table (or any save failing): the booking still goes through", async () => {
    await sql(`ALTER TABLE notifications RENAME TO notifications_away`)
    const quiet = console.error
    console.error = () => {}
    try {
        const res = await call("bookings", "POST", { body: WEBSITE_BOOKING, auth: false })
        assert.equal(res.status, 201)
        assert.equal((await sql(`SELECT count(*)::int AS n FROM bookings`))[0].n, 1)
        const hooked = await hook(pennywise())
        assert.equal(hooked.status, 200)
        assert.equal((await sql(`SELECT count(*)::int AS n FROM expenses`))[0].n, 1)
    } finally {
        console.error = quiet
        await sql(`ALTER TABLE notifications_away RENAME TO notifications`)
    }
    assert.deepEqual(await saved(), [])
})

// ---- Pennywise

dbTest("Pennywise expense: saved as before, told once even when Pennywise sends it again", async () => {
    const first = await hook(pennywise())
    assert.deepEqual(first, { status: 200, json: { ok: true, id: `PW-${PW_ID}` } })
    // Pennywise re-sends it with a new amount: the expense changes, the bell doesn't ring twice
    const again = await hook(pennywise({ amount: 18000 }))
    assert.equal(again.status, 200)
    assert.deepEqual(await sql(`SELECT id, amount_rwf FROM expenses`), [{ id: `PW-${PW_ID}`, amount_rwf: 18000 }])
    assert.deepEqual(await saved(), [
        { key: `expense:PW-${PW_ID}`, kind: "expense", title: "Expense from Pennywise", body: "Cleaning · House 23 · 15,000 RWF", href: "/admin/expenses", read: false },
    ])
})

dbTest("control: a refused Pennywise call (wrong key, bad body) tells nothing", async () => {
    const wrong = await call("hooks/expense", "POST", { body: pennywise(), auth: false, headers: { "x-velstays-key": "nope" } })
    assert.equal(wrong.status, 404)
    const bad = await hook(pennywise({ amount: -5 }))
    assert.equal(bad.status, 400)
    assert.deepEqual(await saved(), [])
})

// ---- Checks when the bell asks

const today = () => kigaliDay(Date.now())
const plusDays = (key, n) => new Date(Date.parse(`${key}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

dbTest("asking runs the checks: a check-in today is told, and asking again tells it once", async () => {
    const t = today()
    await sql(
        `INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, guests, status)
         VALUES ('BK-7', 'house-22', 'House 22', 'Eric N.', $1, $2, 2, 1, 'confirmed')`,
        [t, plusDays(t, 2)]
    )

    const first = await call("notifications", "GET")
    assert.equal(first.status, 200)
    assert.deepEqual(first.json.notifications.map((n) => n.kind), ["check-in"])
    assert.equal(first.json.notifications[0].href, "/admin/calendar?booking=BK-7")
    assert.equal(first.json.unread, 1)

    notify().resetChecks()
    const second = await call("notifications", "GET")
    assert.equal(second.json.notifications.length, 1)
    assert.equal((await saved()).length, 1)
})

dbTest("the checks run at most once a minute, however often the bell asks", async () => {
    await sql(`UPDATE house_settings SET value = '[]' WHERE key = 'feed-reads'`)
    await call("notifications", "GET")
    assert.equal((await saved()).length, 2) // both links never read by Airbnb
    const t = today()
    await sql(
        `INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, guests, status)
         VALUES ('BK-8', 'house-23', 'House 23', 'Aline K.', $1, $2, 1, 1, 'confirmed')`,
        [plusDays(t, 1), plusDays(t, 2)]
    )
    await call("notifications", "GET")
    assert.equal((await saved()).length, 2, "not checked again within the minute")
    notify().resetChecks()
    await call("notifications", "GET")
    assert.deepEqual((await saved()).map((n) => n.kind).sort(), ["check-in", "feed-silent", "feed-silent"])
})

dbTest("a double booking with Airbnb is told; an Airbnb calendar that can't be read is skipped, the rest still checked", async () => {
    const t = today()
    const a = plusDays(t, 10)
    await sql(
        `INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, guests, status)
         VALUES ('BK-9', 'house-23', 'House 23', 'Aline K.', $1, $2, 3, 2, 'confirmed'),
                ('BK-10', 'house-22', 'House 22', 'Eric N.', $3, $4, 1, 1, 'confirmed')`,
        [a, plusDays(a, 3), t, plusDays(t, 1)]
    )
    const fetchAirbnb = async (house) => {
        if (house === "house-22") throw new Error("Airbnb down")
        return { dates: [], events: [{ start: plusDays(a, 1), end: plusDays(a, 4), summary: "Reserved" }] }
    }
    const added = await notify().runChecks(Date.now(), fetchAirbnb)
    assert.equal(added, 3)
    const rows = await saved()
    assert.deepEqual(rows.map((n) => n.kind).sort(), ["airbnb-clash", "check-in", "check-out"])
    const clash = rows.find((n) => n.kind === "airbnb-clash")
    assert.equal(clash.title, "Double booking on House 23")
    assert.equal(clash.href, "/admin/calendar?booking=BK-9")
    // Run again: nothing new
    assert.equal(await notify().runChecks(Date.now(), fetchAirbnb), 0)
    assert.equal((await saved()).length, 3)
})

dbTest("old notifications are forgotten after 90 days; newer ones, read or not, stay", async () => {
    await sql(`INSERT INTO notifications (key, kind, title, created_at, read_at) VALUES
        ('expense:old', 'expense', 'Old', now() - interval '91 days', now()),
        ('expense:mid', 'expense', 'Mid', now() - interval '30 days', now()),
        ('expense:new', 'expense', 'New', now(), NULL)`)
    await notify().runChecks(Date.now(), async () => null)
    assert.deepEqual((await sql(`SELECT key FROM notifications ORDER BY key`)).map((r) => r.key), ["expense:mid", "expense:new"])
})

// ---- Marking read

dbTest("mark one read, then all; again changes nothing", async () => {
    await sql(`INSERT INTO notifications (key, kind, title) VALUES ('a', 'expense', 'A'), ('b', 'expense', 'B'), ('c', 'expense', 'C')`)
    const ids = (await sql(`SELECT id FROM notifications ORDER BY key`)).map((r) => Number(r.id))

    const one = await call("notifications", "PATCH", { body: { ids: [ids[0]] } })
    assert.deepEqual(one, { status: 200, json: { ok: true, changed: 1 } })
    const oneAgain = await call("notifications", "PATCH", { body: { ids: [ids[0]] } })
    assert.deepEqual(oneAgain.json, { ok: true, changed: 0 })
    const readAt = (await sql(`SELECT read_at FROM notifications WHERE id = $1`, [ids[0]]))[0].read_at

    assert.equal((await call("notifications", "GET")).json.unread, 2)
    const all = await call("notifications", "PATCH", { body: { all: true } })
    assert.deepEqual(all.json, { ok: true, changed: 2 })
    assert.equal((await call("notifications", "GET")).json.unread, 0)
    assert.deepEqual((await call("notifications", "PATCH", { body: { all: true } })).json, { ok: true, changed: 0 })
    // Read earlier keeps its time
    assert.deepEqual((await sql(`SELECT read_at FROM notifications WHERE id = $1`, [ids[0]]))[0].read_at, readAt)
})

dbTest("PATCH with a bad body: 400, nothing marked", async () => {
    await sql(`INSERT INTO notifications (key, kind, title) VALUES ('a', 'expense', 'A')`)
    for (const body of [{}, { ids: [] }, { ids: ["1"] }, { ids: [0] }, { ids: [1.5] }, { all: "yes" }, { ids: Array.from({ length: 101 }, (_, i) => i + 1) }]) {
        const res = await call("notifications", "PATCH", { body })
        assert.equal(res.status, 400, JSON.stringify(body))
    }
    assert.deepEqual((await saved()).map((n) => n.read), [false])
})

dbTest("the list is the newest 30, the unread count is of all", async () => {
    await sql(`INSERT INTO notifications (key, kind, title, created_at)
               SELECT 'k' || i, 'expense', 'E' || i, now() - make_interval(mins => i) FROM generate_series(1, 35) i`)
    const res = await call("notifications", "GET")
    assert.equal(res.json.notifications.length, 30)
    assert.equal(res.json.notifications[0].title, "E1")
    assert.equal(res.json.unread, 35)
})
