// "Open on Airbnb": nights of a confirmed booking that Airbnb's calendar link
// doesn't show as taken (lib/airbnb-open-nights.ts), the warning card and
// banners (components/open-on-airbnb.tsx), the Calendar wiring, and the
// sync route's linked: false. Guest names here are invented.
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
const { OpenOnAirbnbCard, OpenNightsBanner, FeedSilenceBanner, nightsText } = require("../components/open-on-airbnb.tsx")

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

test("titles count against the nights still to come", () => {
    assert.equal(o.upcomingNights(booking("2026-12-18", "2026-12-22"), TODAY), 2)
    assert.equal(o.openTitle(1, 2), "1 of 2 nights is open on Airbnb")
    assert.equal(o.openTitle(2, 5), "2 of 5 nights are open on Airbnb")
    assert.equal(o.openTitle(1, 1), "This night is open on Airbnb")
    assert.equal(o.openTitle(2, 2), "Both nights are open on Airbnb")
    assert.equal(o.openTitle(4, 4), "All 4 nights are open on Airbnb")
})

test("nightRuns groups consecutive nights, across a month end too", () => {
    assert.deepEqual(o.nightRuns(["2026-12-31", "2026-12-30", "2027-01-01", "2027-01-03"]), [
        { first: "2026-12-30", last: "2027-01-01" },
        { first: "2027-01-03", last: "2027-01-03" },
    ])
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

// --- The card and the banners ---

const html = (el) => renderToStaticMarkup(el)
const noop = () => {}
const later = async () => {}

test("card: title, which nights, the three fixes", () => {
    const out = html(React.createElement(OpenOnAirbnbCard, { nights: ["2026-12-26", "2026-12-27"], open: ["2026-12-27"], onChangeDates: noop, onRecheck: later }))
    assert.ok(out.includes("1 of 2 nights is open on Airbnb"))
    assert.ok(out.includes("Airbnb guests can book Sun, Dec 27. Close it there, or change this booking."))
    assert.ok(out.includes("Close Dec 27 on Airbnb"))
    assert.ok(out.includes('href="https://www.airbnb.com/hosting/calendar"'))
    assert.ok(out.includes('target="_blank"'))
    assert.ok(out.includes("Change dates here"))
    assert.ok(out.includes("I closed it · Check again"))
    // One chip per night: the first closed, the second open
    assert.ok(out.includes("Sat, Dec 26"))
    assert.ok(out.includes("Closed ✓"))
    assert.ok(out.includes(">Open<"))
})

test("card: one-night booking has no chips; several open nights name the count", () => {
    const one = html(React.createElement(OpenOnAirbnbCard, { nights: ["2026-12-26"], open: ["2026-12-26"], onChangeDates: noop, onRecheck: later }))
    assert.ok(one.includes("This night is open on Airbnb"))
    assert.ok(!one.includes("Nights on Airbnb"))
    const many = html(React.createElement(OpenOnAirbnbCard, { nights: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], open: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], onChangeDates: noop, onRecheck: later }))
    assert.ok(many.includes("All 4 nights are open on Airbnb"))
    assert.ok(many.includes("Close 4 nights on Airbnb"))
    assert.ok(many.includes("Close them there"))
})

test("nightsText lists up to three nights, then counts the rest", () => {
    assert.equal(nightsText(["2026-12-27"]), "Sun, Dec 27")
    assert.equal(nightsText(["2026-12-27", "2026-12-28"]), "Sun, Dec 27 and Mon, Dec 28")
    assert.equal(nightsText(["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]), "Dec 27, Dec 28, Dec 29 and 2 more nights")
})

test("banners: a booking's open nights, and Airbnb gone quiet (her words)", () => {
    const b = html(React.createElement(OpenNightsBanner, { who: "Test Guest's booking", open: ["2026-12-27"], onReview: noop }))
    assert.ok(b.includes("Test Guest&#x27;s booking: 1 night open on Airbnb (Sun, Dec 27)"))
    assert.ok(b.includes("Review"))
    const s = html(React.createElement(FeedSilenceBanner, { silence: { hours: 7 } }))
    assert.ok(s.includes("Airbnb hasn&#x27;t read your calendar for 7 hours"))
    assert.ok(s.includes("Usually it&#x27;s every hour. Until it reads again, nights booked here may still be open on Airbnb."))
    assert.ok(s.includes("Check the connection on Airbnb"))
})

// --- The Calendar wiring (source checks, like calendar-polish) ---

const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")

test("the Calendar checks every booking against its house's Airbnb read, and only website stays get the card", () => {
    assert.ok(page.includes("openOnAirbnb(s, data[s.house]?.airbnb, todayKey)"))
    assert.ok(page.includes('!editing && stay.kind === "website" && openNights.length > 0'))
    // Change dates opens the booking with its dates form, as Edit booking does
    assert.ok(page.includes("onChangeDates={() => onOpen(true)}"))
})

test("Check again reads Airbnb afresh for that house and keeps what was shown when it fails", () => {
    const fn = page.slice(page.indexOf("const recheckAirbnb"), page.indexOf("const copy = "))
    assert.ok(fn.includes("await readAirbnb(fetch, stay.house)"))
    assert.ok(fn.includes("setHouse(stay.house, { airbnb: fresh })"))
    // The failure path writes nothing to the house's data
    const failure = fn.slice(fn.indexOf("catch"))
    assert.ok(!failure.includes("setHouse"))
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
    if (TEST_DB) await sql(`DELETE FROM house_settings WHERE key = 'calendar-config'`)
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
