// Push alerts on a real database: devices turning alerts on and off
// (/api/push, admin only), new notifications sent to every device with the
// day said relative to today, gone devices forgotten, nothing sent twice,
// a failed send never failing the booking, and the morning cron run.
// Sending goes through a stand-in that records what would reach the phone.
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
    require("../lib/push.ts").setPushSender()
    await pgClient?.end()
    await globalThis.pgPool?.end()
})

const ROUTES = {
    push: "../app/api/push/route.ts",
    bookings: "../app/api/bookings/route.ts",
    "hooks/expense": "../app/api/hooks/expense/route.ts",
    "cron/notifications": "../app/api/cron/notifications/route.ts",
}
async function call(path, method, { body, auth = true, headers: extra = {} } = {}) {
    const { NextRequest } = require("next/server")
    const headers = { "content-type": "application/json", "user-agent": "TestPhone/1.0", ...extra }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const request = new NextRequest(`http://localhost/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const response = await require(ROUTES[path])[method](request)
    return { status: response.status, json: await response.json() }
}

const push = () => require("../lib/push.ts")
const { kigaliDay } = require("../lib/notifications.ts")
const devices = async () => sql(`SELECT endpoint, p256dh, auth, user_agent FROM push_subscriptions ORDER BY endpoint`)
const PHONE = { endpoint: "https://web.push.apple.com/phone-1", keys: { p256dh: "BPhoneKey", auth: "phoneAuth" } }
const LAPTOP = { endpoint: "https://fcm.googleapis.com/fcm/send/laptop-1", keys: { p256dh: "BLaptopKey", auth: "laptopAuth" } }

// What would have reached each device, and how a device answers
let sent
let answer
beforeEach(async () => {
    if (!TEST_DB) return
    for (const t of ["notifications", "bookings", "blocked_dates", "guide_access", "expenses", "house_settings", "push_subscriptions"]) await sql(`DELETE FROM ${t}`)
    const recent = JSON.stringify([{ at: new Date().toISOString(), userAgent: "Airbnb" }])
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('feed-reads', 'house-23', $1), ('feed-reads', 'house-22', $1)`, [recent])
    sent = []
    answer = () => undefined
    push().setPushSender(async (sub, payload, keys) => {
        answer(sub)
        sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), publicKey: keys.publicKey })
    })
    require("../lib/notify.ts").resetChecks()
    delete process.env.CRON_SECRET
})

const WEBSITE_BOOKING = { house: "house-23", houseName: "House 23", guestName: "Aline K.", checkIn: "2027-04-10", checkOut: "2027-04-13", nights: 3, guests: 2, total: 150, totalRwf: 210000 }
const plusDays = (key, n) => new Date(Date.parse(`${key}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

// ---- Devices

dbTest("turning alerts on or off, and the key, need the admin session; nothing saved without it", async () => {
    await sql(`DELETE FROM app_settings WHERE key = 'vapid'`)
    assert.equal((await call("push", "GET", { auth: false })).status, 401)
    assert.equal((await call("push", "POST", { body: PHONE, auth: false })).status, 401)
    assert.equal((await call("push", "DELETE", { body: { endpoint: PHONE.endpoint }, auth: false })).status, 401)
    assert.deepEqual(await devices(), [])
    assert.deepEqual(await sql(`SELECT key FROM app_settings WHERE key = 'vapid'`), [])
})

dbTest("the public key is made once and stays the same", async () => {
    await sql(`DELETE FROM app_settings WHERE key = 'vapid'`)
    const [a, b] = await Promise.all([call("push", "GET"), call("push", "GET")])
    const c = await call("push", "GET")
    assert.equal(a.status, 200)
    assert.match(a.json.publicKey, /^[A-Za-z0-9_-]{80,}$/)
    assert.equal(b.json.publicKey, a.json.publicKey)
    assert.equal(c.json.publicKey, a.json.publicKey)
    assert.equal((await sql(`SELECT count(*)::int AS n FROM app_settings WHERE key = 'vapid'`))[0].n, 1)
    // The private key never leaves the server
    assert.deepEqual(Object.keys(a.json), ["publicKey"])
})

dbTest("a device turns alerts on (again: updated, not doubled) and off (again: fine)", async () => {
    assert.deepEqual((await call("push", "POST", { body: PHONE })).json, { ok: true })
    assert.deepEqual((await call("push", "POST", { body: { ...PHONE, keys: { p256dh: "BNewKey", auth: "newAuth" } } })).json, { ok: true })
    assert.deepEqual(await devices(), [{ endpoint: PHONE.endpoint, p256dh: "BNewKey", auth: "newAuth", user_agent: "TestPhone/1.0" }])
    assert.deepEqual((await call("push", "DELETE", { body: { endpoint: PHONE.endpoint } })).json, { ok: true, removed: true })
    assert.deepEqual((await call("push", "DELETE", { body: { endpoint: PHONE.endpoint } })).json, { ok: true, removed: false })
    assert.deepEqual(await devices(), [])
})

dbTest("a malformed subscription is refused and nothing saved", async () => {
    for (const body of [{}, { endpoint: "http://insecure.example/x", keys: PHONE.keys }, { endpoint: PHONE.endpoint }, { endpoint: PHONE.endpoint, keys: { p256dh: "", auth: "a" } }, { endpoint: "x".repeat(2001), keys: PHONE.keys }]) {
        assert.equal((await call("push", "POST", { body })).status, 400, JSON.stringify(body).slice(0, 60))
    }
    assert.equal((await call("push", "DELETE", { body: {} })).status, 400)
    assert.deepEqual(await devices(), [])
})

// ---- Sending

dbTest("a website booking alerts every device once, with the day said relative to today", async () => {
    await call("push", "POST", { body: PHONE })
    await call("push", "POST", { body: LAPTOP })
    const t = kigaliDay(Date.now())
    const res = await call("bookings", "POST", { body: { ...WEBSITE_BOOKING, checkIn: plusDays(t, 1), checkOut: plusDays(t, 4) }, auth: false })
    assert.equal(res.status, 201)
    const id = res.json.booking.id
    const publicKey = (await call("push", "GET")).json.publicKey
    assert.deepEqual(
        sent.sort((a, b) => a.endpoint.localeCompare(b.endpoint)),
        [LAPTOP, PHONE].map((d) => ({
            endpoint: d.endpoint,
            publicKey,
            payload: { title: "Booking request · House 23", body: "Aline K. · from tomorrow · 3 nights · 210,000 RWF", url: `/admin/calendar?booking=${id}`, tag: `booking:${id}` },
        }))
    )
})

dbTest("no devices: nothing is sent, and no keys are made just for that", async () => {
    await sql(`DELETE FROM app_settings WHERE key = 'vapid'`)
    const res = await call("bookings", "POST", { body: WEBSITE_BOOKING, auth: false })
    assert.equal(res.status, 201)
    assert.deepEqual(sent, [])
    assert.deepEqual(await sql(`SELECT key FROM app_settings WHERE key = 'vapid'`), [])
})

dbTest("a device that is gone (404/410) is forgotten; one that fails otherwise is kept; the booking goes through either way", async () => {
    await call("push", "POST", { body: PHONE })
    await call("push", "POST", { body: LAPTOP })
    answer = (sub) => {
        const error = new Error("push service said no")
        error.statusCode = sub.endpoint === PHONE.endpoint ? 410 : 500
        throw error
    }
    const quiet = console.error
    console.error = () => {}
    try {
        const res = await call("bookings", "POST", { body: WEBSITE_BOOKING, auth: false })
        assert.equal(res.status, 201)
    } finally {
        console.error = quiet
    }
    assert.deepEqual((await devices()).map((d) => d.endpoint), [LAPTOP.endpoint])
    assert.equal((await sql(`SELECT count(*)::int AS n FROM bookings`))[0].n, 1)
    assert.equal((await sql(`SELECT count(*)::int AS n FROM notifications`))[0].n, 1)
})

dbTest("Pennywise sending the same expense again alerts once", async () => {
    await call("push", "POST", { body: PHONE })
    const hook = (amount) => call("hooks/expense", "POST", { auth: false, headers: { "x-velstays-key": "hook-secret-for-tests" }, body: { id: "6f1c2a3b-1d2e-4f50-8a6b-7c8d9e0f1a2b", house: "house-23", category: "Cleaning", amount, day: "2027-04-02" } })
    assert.equal((await hook(15000)).status, 200)
    assert.equal((await hook(18000)).status, 200)
    assert.deepEqual(sent.map((s) => s.payload.title), ["Expense from Pennywise"])
})

// ---- The morning run

dbTest("the morning cron run alerts today's check-in once; running it again alerts nothing", async () => {
    await call("push", "POST", { body: PHONE })
    const t = kigaliDay(Date.now())
    await sql(
        `INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, guests, status)
         VALUES ('BK-7', 'house-22', 'House 22', 'Eric N.', $1, $2, 2, 1, 'confirmed')`,
        [t, plusDays(t, 2)]
    )
    const first = await call("cron/notifications", "GET", { auth: false })
    assert.deepEqual(first, { status: 200, json: { ok: true, added: 1 } })
    assert.deepEqual(sent.map((s) => [s.payload.title, s.payload.url]), [["Check-in today · House 22", "/admin/calendar?booking=BK-7"]])
    const again = await call("cron/notifications", "GET", { auth: false })
    assert.deepEqual(again.json, { ok: true, added: 0 })
    assert.equal(sent.length, 1)
})

dbTest("with CRON_SECRET set, the cron run needs it; without the right one nothing is checked", async () => {
    process.env.CRON_SECRET = "cron-secret-for-tests"
    const t = kigaliDay(Date.now())
    await sql(`INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, guests, status) VALUES ('BK-8', 'house-23', 'House 23', 'Aline K.', $1, $2, 1, 1, 'confirmed')`, [t, plusDays(t, 1)])
    assert.equal((await call("cron/notifications", "GET", { auth: false })).status, 401)
    assert.equal((await call("cron/notifications", "GET", { auth: false, headers: { authorization: "Bearer wrong" } })).status, 401)
    assert.equal((await sql(`SELECT count(*)::int AS n FROM notifications`))[0].n, 0)
    const ok = await call("cron/notifications", "GET", { auth: false, headers: { authorization: "Bearer cron-secret-for-tests" } })
    assert.equal(ok.status, 200)
    assert.equal(ok.json.added, 2) // a one-night stay: in today, out tomorrow
})
