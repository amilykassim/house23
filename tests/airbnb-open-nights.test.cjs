// "Checked on Airbnb": which bookings ask for the host's tick and when the
// tick holds (lib/airbnb-open-nights.ts), the card and banners
// (components/open-on-airbnb.tsx), the Calendar wiring, /api/airbnb-checked,
// and the sync route's linked: false. Guest names here are invented.
//
// The route tests need a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
require("./helpers/tsx-loader.cjs")
const { test, after, beforeEach } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const o = require("../lib/airbnb-open-nights.ts")
const a = require("../lib/calendar-actions.ts")
const { CheckOnAirbnbCard, CheckBanner, FeedSilenceBanner, checkTitle, nightsLabel } = require("../components/open-on-airbnb.tsx")

const TODAY = "2026-12-20"
const booking = (checkIn, checkOut, status = "confirmed") => ({ house: "house-23", checkIn, checkOut, status })
const read = (dates, extra = {}) => ({ dates, ...extra })

// --- Which nights are open on Airbnb ---

test("a night of a confirmed booking missing from Airbnb's link is open", () => {
    // The case found live: the guest's 2 nights, Airbnb shows only the first
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), read(["2026-12-26"]), TODAY), ["2026-12-27"])
})

test("nights shown on Airbnb, Reserved or closed by hand, are not open", () => {
    // airbnb.dates holds every event's nights, whatever its summary
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), read(["2026-12-25", "2026-12-26", "2026-12-27"]), TODAY), [])
})

test("the checkout day is not a night: a 1-night booking needs only its one night", () => {
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-27"), read(["2026-12-26"]), TODAY), [])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-27"), read(["2026-12-27"]), TODAY), ["2026-12-26"])
})

test("past nights are never reported; tonight is", () => {
    // Under way: checked in on the 18th, leaves the 22nd; Airbnb shows none of it
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-18", "2026-12-22"), read([]), TODAY), ["2026-12-20", "2026-12-21"])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-10", "2026-12-12"), read([]), TODAY), [])
})

test("guard: pending and cancelled bookings are not checked (they hold no nights)", () => {
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28", "pending"), read([]), TODAY), [])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28", "cancelled"), read([]), TODAY), [])
})

test("guard: nothing is reported when Airbnb wasn't read or the house has no Airbnb link", () => {
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), null, TODAY), [])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), undefined, TODAY), [])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), read([], { linked: false }), TODAY), [])
})

test("the same read twice gives the same answer (nothing is kept between calls)", () => {
    const r = read(["2026-12-26"])
    assert.deepEqual(o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), r, TODAY), o.openOnAirbnb(booking("2026-12-26", "2026-12-28"), r, TODAY))
})

test("upcomingNightsOf: the booking's nights from today on", () => {
    assert.deepEqual(o.upcomingNightsOf(booking("2026-12-18", "2026-12-22"), TODAY), ["2026-12-20", "2026-12-21"])
})

// --- Which bookings ask for the tick, and when it holds ---

const B = (id, checkIn, checkOut, status = "confirmed") => ({ id, ...booking(checkIn, checkOut, status) })

test("a confirmed booking with nights Airbnb doesn't show asks until ticked for its dates", () => {
    const b = B("BK-1", "2026-12-26", "2026-12-28")
    assert.equal(o.needsAirbnbCheck(b, read([]), {}, TODAY), true)
    assert.equal(o.needsAirbnbCheck(b, read([]), { "BK-1": "2026-12-26:2026-12-28" }, TODAY), false)
})

test("a tick for other dates doesn't hold: the booking moved, so it asks again", () => {
    const moved = B("BK-1", "2026-12-27", "2026-12-29")
    assert.equal(o.needsAirbnbCheck(moved, read([]), { "BK-1": "2026-12-26:2026-12-28" }, TODAY), true)
    // Another booking's tick doesn't count either
    assert.equal(o.needsAirbnbCheck(B("BK-2", "2026-12-26", "2026-12-28"), read([]), { "BK-1": "2026-12-26:2026-12-28" }, TODAY), true)
})

test("nights Airbnb shows (reservation, closed by hand) are proof: no tick asked", () => {
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-26", "2026-12-28"), read(["2026-12-26", "2026-12-27"]), {}, TODAY), false)
})

test("guard: past, pending, cancelled, no Airbnb read, no Airbnb link: no tick asked", () => {
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-10", "2026-12-12"), read([]), {}, TODAY), false)
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-26", "2026-12-28", "pending"), read([]), {}, TODAY), false)
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-26", "2026-12-28", "cancelled"), read([]), {}, TODAY), false)
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-26", "2026-12-28"), null, {}, TODAY), false)
    assert.equal(o.needsAirbnbCheck(B("BK-1", "2026-12-26", "2026-12-28"), read([], { linked: false }), {}, TODAY), false)
})

test("readChecked keeps well-formed ticks only; withChecked adds and takes away", () => {
    assert.deepEqual(o.readChecked({ "BK-1": "2026-12-26:2026-12-28", "BK-2": 5, "BK-3": "nonsense" }), { "BK-1": "2026-12-26:2026-12-28" })
    assert.deepEqual(o.readChecked(null), {})
    assert.deepEqual(o.readChecked(["x"]), {})
    const m = o.withChecked({}, "BK-1", "2026-12-26:2026-12-28")
    assert.deepEqual(m, { "BK-1": "2026-12-26:2026-12-28" })
    assert.deepEqual(o.withChecked(m, "BK-1", "2026-12-26:2026-12-28"), m) // twice: the same
    assert.deepEqual(o.withChecked(m, "BK-1", null), {})
    assert.deepEqual(o.withChecked({}, "BK-1", null), {}) // taking away twice: no error
    assert.equal(o.checkedKey({ checkIn: "2026-12-26", checkOut: "2026-12-28" }), "2026-12-26:2026-12-28")
})

// --- Airbnb gone quiet on our calendar link ---

const NOW = Date.parse("2026-12-20T16:00:00Z")
const r = (at, userAgent = "Airbnb calendar importer v1.0") => ({ at, userAgent })

test("a read within the last hours: no warning", () => {
    assert.equal(o.feedSilence([r("2026-12-20T15:03:59.000Z")], NOW), null)
    // Just under the limit
    assert.equal(o.feedSilence([r("2026-12-20T12:00:01.000Z")], NOW), null)
})

test("Airbnb's last read 4 hours or more ago: warning with the hours", () => {
    assert.deepEqual(o.feedSilence([r("2026-12-20T12:00:00.000Z")], NOW), { hours: 4 })
    assert.deepEqual(o.feedSilence([r("2026-12-20T09:00:00.000Z"), r("2026-12-20T08:00:00.000Z")], NOW), { hours: 7 })
})

test("other readers don't count as Airbnb", () => {
    assert.deepEqual(o.feedSilence([r("2026-12-20T15:59:00.000Z", "Google-Calendar-Importer"), r("2026-12-20T08:00:00.000Z")], NOW), { hours: 8 })
    assert.deepEqual(o.feedSilence([r("2026-12-20T15:59:00.000Z", "curl/8.0")], NOW), { hours: null })
    assert.deepEqual(o.feedSilence([], NOW), { hours: null })
})

test("guard: reads that couldn't be loaded give no warning", () => {
    assert.equal(o.feedSilence(null, NOW), null)
    assert.equal(o.feedSilence(undefined, NOW), null)
})

test("silence titles", () => {
    assert.equal(o.silenceTitle({ hours: 7 }), "Airbnb hasn't read your calendar for 7 hours")
    assert.equal(o.silenceTitle({ hours: 50 }), "Airbnb hasn't read your calendar for 2 days")
    assert.equal(o.silenceTitle({ hours: null }), "Airbnb hasn't read your calendar lately")
})

// --- What the client reads from the sync route ---

function fakeServer(json) {
    return async () => ({ ok: true, status: 200, json: async () => json })
}

test("readAirbnb passes linked: false through when the house has no Airbnb link", async () => {
    const got = await a.readAirbnb(fakeServer({ dates: [], events: [], linked: false, message: "No Airbnb iCal URL configured for this house" }), "house-22")
    assert.deepEqual(got, { dates: [], events: [], linked: false })
})

test("control: a house with a link reads exactly as before (no linked key)", async () => {
    const got = await a.readAirbnb(fakeServer({ dates: ["2026-12-26"], events: [{ start: "2026-12-26", end: "2026-12-27", summary: "Reserved" }] }), "house-23")
    assert.deepEqual(got, { dates: ["2026-12-26"], events: [{ start: "2026-12-26", end: "2026-12-27", summary: "Reserved" }] })
})

test("ticks: GET /api/airbnb-checked; POST {bookingId, checked}; a refusal rejects", async () => {
    const sent = []
    const fetcher = async (url, init = {}) => {
        sent.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined })
        return { ok: true, status: 200, json: async () => (init.method ? { house: "house-23", checked: { "BK-1": "2026-12-26:2026-12-28" } } : { houses: { "house-23": {} } }) }
    }
    assert.deepEqual(await a.readAirbnbChecked(fetcher), { "house-23": {} })
    assert.deepEqual(await a.postAirbnbChecked(fetcher, "BK-1", true), { house: "house-23", checked: { "BK-1": "2026-12-26:2026-12-28" } })
    assert.deepEqual(sent, [
        { url: "/api/airbnb-checked", method: "GET", body: undefined },
        { url: "/api/airbnb-checked", method: "POST", body: { bookingId: "BK-1", checked: true } },
    ])
    const refused = async () => ({ ok: false, status: 404, json: async () => ({}) })
    await assert.rejects(a.postAirbnbChecked(refused, "BK-9", true))
    await assert.rejects(a.readAirbnbChecked(refused))
})

// --- The card and the banners ---

const html = (el) => renderToStaticMarkup(el)
const noop = () => {}
const later = async () => {}

test("card: asks about the nights, opens Airbnb, ticks, offers changing dates", () => {
    const out = html(React.createElement(CheckOnAirbnbCard, { nights: ["2026-12-26", "2026-12-27"], onTick: later, onChangeDates: noop }))
    assert.ok(out.includes("Are both nights closed on Airbnb?"))
    assert.ok(out.includes("Dec 26 – Dec 27. The website can&#x27;t see Airbnb&#x27;s calendar. Have a look, then tick it. If the dates change, it asks again."))
    assert.ok(out.includes('href="https://www.airbnb.com/hosting/calendar"'))
    assert.ok(out.includes('target="_blank"'))
    assert.ok(out.includes("Open Airbnb calendar"))
    assert.ok(out.includes("Yes, both are closed"))
    assert.ok(out.includes("One is open: change dates here"))
})

test("card wording for one night and for longer stays", () => {
    const one = html(React.createElement(CheckOnAirbnbCard, { nights: ["2026-12-26"], onTick: later, onChangeDates: noop }))
    assert.ok(one.includes("Is Sat, Dec 26 closed on Airbnb?"))
    assert.ok(one.includes("Yes, it&#x27;s closed"))
    assert.ok(one.includes("It&#x27;s open: change dates here"))
    assert.equal(checkTitle(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]), "Are all 4 nights closed on Airbnb?")
    assert.equal(nightsLabel(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]), "Dec 28 – Dec 31")
})

test("banners: bookings to check, and Airbnb gone quiet (her words)", () => {
    const one = html(React.createElement(CheckBanner, { count: 1, first: ["2026-12-26"], onReview: noop }))
    assert.ok(one.includes("1 booking to check on Airbnb (Sat, Dec 26)"))
    assert.ok(one.includes("Review"))
    assert.ok(html(React.createElement(CheckBanner, { count: 3, first: ["2026-12-26"], onReview: noop })).includes("3 bookings to check on Airbnb"))
    const s = html(React.createElement(FeedSilenceBanner, { silence: { hours: 7 } }))
    assert.ok(s.includes("Airbnb hasn&#x27;t read your calendar for 7 hours"))
    assert.ok(s.includes("Usually it&#x27;s every hour. Until it reads again, nights booked here may still be open on Airbnb."))
    assert.ok(s.includes("Check the connection on Airbnb"))
})

// --- The Calendar wiring (source checks, like calendar-polish) ---

const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")

test("the Calendar asks per booking from its house's Airbnb read and ticks; only website stays get the card", () => {
    assert.ok(page.includes('s.kind === "website" && needsAirbnbCheck(s, data[s.house]?.airbnb, checked[s.house] ?? {}, todayKey)'))
    assert.ok(page.includes('!editing && stay.kind === "website" && needsCheck'))
    assert.ok(page.includes("onChangeDates={() => onOpen(true)}"))
    // Nothing asks before the ticks are read
    assert.ok(page.includes("if (!checked) return out"))
    // The ticks are read with everything else, on load, Sync now and pull to refresh
    assert.equal(page.split("loadChecked()").length - 1, 3)
})

test("a failed tick changes nothing shown; Undo takes the tick away", () => {
    const fn = page.slice(page.indexOf("const tickChecked"), page.indexOf("const copy = "))
    assert.ok(fn.includes("postAirbnbChecked(fetch, stay.id, true)"))
    assert.ok(fn.includes("postAirbnbChecked(fetch, stay.id, false)"))
    const failure = fn.slice(fn.lastIndexOf("} catch {"))
    assert.ok(!failure.includes("setChecked"))
})

test("option A is gone: no Check again, no per-night open warning", () => {
    assert.ok(!page.includes("recheckAirbnb"))
    assert.ok(!page.includes("OpenOnAirbnbCard"))
})

// --- The sync route on a real database ---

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
beforeEach(async () => {
    if (!TEST_DB) return
    await sql(`DELETE FROM house_settings WHERE key IN ('calendar-config', 'airbnb-checked')`)
    await sql(`DELETE FROM bookings WHERE id LIKE 'TICK-%'`)
})

async function sync(house) {
    const { NextRequest } = require("next/server")
    const route = require("../app/api/airbnb-sync/route.ts")
    const res = await route.GET(new NextRequest(`http://localhost/api/airbnb-sync${house ? `?house=${house}` : ""}`))
    return { status: res.status, json: await res.json() }
}

dbTest("no Airbnb link: linked false, with the same message and empty lists as before", async () => {
    const res = await sync("house-22")
    assert.equal(res.status, 200)
    assert.deepEqual(res.json, { dates: [], events: [], linked: false, message: "No Airbnb iCal URL configured for this house" })
})

dbTest("control: with a link, the answer is Airbnb's nights and events, no linked key", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('calendar-config', 'house-23', $1::jsonb)`, [JSON.stringify({ airbnbIcalUrl: "https://airbnb.test/feed.ics" })])
    const realFetch = globalThis.fetch
    globalThis.fetch = async () =>
        new Response("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261226\r\nDTEND;VALUE=DATE:20261227\r\nSUMMARY:Airbnb (Not available)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
    try {
        const res = await sync("house-23")
        assert.equal(res.status, 200)
        assert.deepEqual(res.json, { dates: ["2026-12-26"], events: [{ start: "2026-12-26", end: "2026-12-27", summary: "Airbnb (Not available)" }] })
    } finally {
        globalThis.fetch = realFetch
    }
})

dbTest("control: Airbnb down is still a 502, and a missing house a 400", async () => {
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('calendar-config', 'house-23', $1::jsonb)`, [JSON.stringify({ airbnbIcalUrl: "https://airbnb.test/feed.ics" })])
    const realFetch = globalThis.fetch
    globalThis.fetch = async () => new Response("down", { status: 503, statusText: "Service Unavailable" })
    try {
        assert.equal((await sync("house-23")).status, 502)
    } finally {
        globalThis.fetch = realFetch
    }
    assert.equal((await sync(null)).status, 400)
})

// --- /api/airbnb-checked on a real database ---

async function tick(body, { auth = true, method = "POST" } = {}) {
    const { NextRequest } = require("next/server")
    const route = require("../app/api/airbnb-checked/route.ts")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const req = new NextRequest("http://localhost/api/airbnb-checked", { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const res = await route[method](req)
    return { status: res.status, json: await res.json() }
}
const addBooking = (id, house, checkIn, checkOut) =>
    sql(`INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, nights, status, source)
         VALUES ($1, $2, $3, 'Test Guest', $4, $5, 2, 'confirmed', 'manual')`, [id, house, house === "house-23" ? "House 23" : "House 22", checkIn, checkOut])
const stored = async (house) => (await sql(`SELECT value FROM house_settings WHERE key = 'airbnb-checked' AND house = $1`, [house]))[0]?.value
const bookingSnapshot = () => sql(`SELECT * FROM bookings WHERE id LIKE 'TICK-%' ORDER BY id`)

dbTest("without the admin session: 401 and nothing stored", async () => {
    await addBooking("TICK-1", "house-23", "2026-12-26", "2026-12-28")
    assert.equal((await tick({ bookingId: "TICK-1", checked: true }, { auth: false })).status, 401)
    assert.equal((await tick(undefined, { auth: false, method: "GET" })).status, 401)
    assert.equal(await stored("house-23"), undefined)
})

dbTest("a tick stores the booking's own dates, in its own house; the booking is untouched", async () => {
    await addBooking("TICK-1", "house-23", "2026-12-26", "2026-12-28")
    const before = await bookingSnapshot()
    // A checkIn sent by the client is ignored: the dates come from the booking
    const res = await tick({ bookingId: "TICK-1", checked: true, checkIn: "2030-01-01" })
    assert.equal(res.status, 200)
    assert.deepEqual(res.json, { house: "house-23", checked: { "TICK-1": "2026-12-26:2026-12-28" } })
    assert.deepEqual(await stored("house-23"), { "TICK-1": "2026-12-26:2026-12-28" })
    assert.equal(await stored("house-22"), undefined)
    assert.deepEqual(await bookingSnapshot(), before)
    const all = await tick(undefined, { method: "GET" })
    assert.deepEqual(all.json, { houses: { "house-23": { "TICK-1": "2026-12-26:2026-12-28" }, "house-22": {} } })
})

dbTest("ticking twice, and taking the tick away twice, end the same as once", async () => {
    await addBooking("TICK-1", "house-23", "2026-12-26", "2026-12-28")
    await addBooking("TICK-2", "house-23", "2027-01-02", "2027-01-04")
    await tick({ bookingId: "TICK-1", checked: true })
    await tick({ bookingId: "TICK-1", checked: true })
    await tick({ bookingId: "TICK-2", checked: true })
    assert.deepEqual(await stored("house-23"), { "TICK-1": "2026-12-26:2026-12-28", "TICK-2": "2027-01-02:2027-01-04" })
    await tick({ bookingId: "TICK-1", checked: false })
    const again = await tick({ bookingId: "TICK-1", checked: false })
    assert.equal(again.status, 200)
    // The other booking's tick stays
    assert.deepEqual(await stored("house-23"), { "TICK-2": "2027-01-02:2027-01-04" })
})

dbTest("the booking moves after its tick: the stored dates no longer match, so it asks again; a new tick holds", async () => {
    await addBooking("TICK-1", "house-23", "2026-12-26", "2026-12-28")
    await tick({ bookingId: "TICK-1", checked: true })
    await sql(`UPDATE bookings SET check_in = '2026-12-27', check_out = '2026-12-29' WHERE id = 'TICK-1'`)
    const moved = B("TICK-1", "2026-12-27", "2026-12-29")
    assert.equal(o.needsAirbnbCheck(moved, read([]), await stored("house-23"), TODAY), true)
    await tick({ bookingId: "TICK-1", checked: true })
    assert.equal(o.needsAirbnbCheck(moved, read([]), await stored("house-23"), TODAY), false)
})

dbTest("refusals: unknown booking 404, bad body 400, nothing stored", async () => {
    assert.equal((await tick({ bookingId: "TICK-404", checked: true })).status, 404)
    assert.equal((await tick({ bookingId: "TICK-1" })).status, 400)
    assert.equal((await tick({ checked: true })).status, 400)
    assert.equal((await tick({ bookingId: "TICK-1", checked: "yes" })).status, 400)
    assert.equal(await stored("house-23"), undefined)
})

dbTest("a stored value someone mangled is cleaned on the next tick, not trusted", async () => {
    await addBooking("TICK-1", "house-23", "2026-12-26", "2026-12-28")
    await sql(`INSERT INTO house_settings (key, house, value) VALUES ('airbnb-checked', 'house-23', '{"junk": 5, "OLD": "2026-11-01:2026-11-03"}'::jsonb)`)
    await tick({ bookingId: "TICK-1", checked: true })
    assert.deepEqual(await stored("house-23"), { OLD: "2026-11-01:2026-11-03", "TICK-1": "2026-12-26:2026-12-28" })
})
