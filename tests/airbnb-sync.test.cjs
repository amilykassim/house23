// Keeping Airbnb in step with the website: the "Sync on Airbnb" button and the
// "Airbnb hasn't read your calendar" warning (components/airbnb-sync.tsx,
// lib/airbnb-feed-health.ts), their place on the Calendar, and the sync
// route's linked: false. The "Checked on Airbnb" tick was taken out for the
// button; tests below pin that it is gone.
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
const h = require("../lib/airbnb-feed-health.ts")
const a = require("../lib/calendar-actions.ts")
const { SyncOnAirbnb, FeedSilenceBanner } = require("../components/airbnb-sync.tsx")

const html = (el) => renderToStaticMarkup(el)

// --- Sync on Airbnb ---

test("Sync on Airbnb opens Airbnb's host calendar in a new tab, with the way to Refresh Calendar", () => {
    const out = html(React.createElement(SyncOnAirbnb))
    assert.ok(out.includes(">Sync on Airbnb<"))
    assert.ok(out.includes('href="https://www.airbnb.com/hosting/calendar"'))
    assert.ok(out.includes('target="_blank"'))
    assert.ok(out.includes('rel="noopener noreferrer"'))
    assert.ok(out.includes("Pick the listing → Availability → Connect calendars → Refresh Calendar"))
    // A main button: black, not the accent
    assert.ok(out.includes("bg-foreground text-background"))
})

const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")

test("the button left the Airbnb calendar sync card: it's in the sheet after a booking change", () => {
    const card = page.slice(page.indexOf('aria-labelledby="airbnb-sync"'), page.indexOf("</section>", page.indexOf('aria-labelledby="airbnb-sync"')))
    assert.ok(!card.includes("SyncOnAirbnb"))
    assert.ok(!page.includes("SyncOnAirbnb"))
    // The card keeps Sync now, which still reads blocked nights, Airbnb, reads and links, as before
    assert.ok(card.includes("Sync now"))
    assert.ok(page.includes("await Promise.all([loadBlocked(), loadAirbnb(), loadReads(), loadLinks()])"))
})

test("the tick is gone: no card, no banner, no route, no stored setting", () => {
    for (const gone of ["CheckOnAirbnbCard", "CheckBanner", "needsAirbnbCheck", "airbnb-checked", "loadChecked", "OpenOnAirbnbCard", "recheckAirbnb"]) {
        assert.ok(!page.includes(gone), gone)
    }
    assert.ok(!fs.existsSync(path.join(__dirname, "../app/api/airbnb-checked/route.ts")))
    assert.ok(!fs.readFileSync(path.join(__dirname, "../lib/store.ts"), "utf8").includes('"airbnb-checked"'))
    assert.ok(!fs.readFileSync(path.join(__dirname, "../lib/calendar-actions.ts"), "utf8").includes("AirbnbChecked"))
})

// --- Airbnb gone quiet on our calendar link ---

const NOW = Date.parse("2026-12-20T16:00:00Z")
const r = (at, userAgent = "Airbnb calendar importer v1.0") => ({ at, userAgent })

test("a read within the last hours: no warning", () => {
    assert.equal(h.feedSilence([r("2026-12-20T15:03:59.000Z")], NOW), null)
    assert.equal(h.feedSilence([r("2026-12-20T12:00:01.000Z")], NOW), null)
})

test("Airbnb's last read 4 hours or more ago: warning with the hours", () => {
    assert.deepEqual(h.feedSilence([r("2026-12-20T12:00:00.000Z")], NOW), { hours: 4 })
    assert.deepEqual(h.feedSilence([r("2026-12-20T09:00:00.000Z"), r("2026-12-20T08:00:00.000Z")], NOW), { hours: 7 })
})

test("other readers don't count as Airbnb", () => {
    assert.deepEqual(h.feedSilence([r("2026-12-20T15:59:00.000Z", "Google-Calendar-Importer"), r("2026-12-20T08:00:00.000Z")], NOW), { hours: 8 })
    assert.deepEqual(h.feedSilence([r("2026-12-20T15:59:00.000Z", "curl/8.0")], NOW), { hours: null })
    assert.deepEqual(h.feedSilence([], NOW), { hours: null })
})

test("guard: reads that couldn't be loaded give no warning", () => {
    assert.equal(h.feedSilence(null, NOW), null)
    assert.equal(h.feedSilence(undefined, NOW), null)
})

test("silence titles and the banner (her words)", () => {
    assert.equal(h.silenceTitle({ hours: 7 }), "Airbnb hasn't read your calendar for 7 hours")
    assert.equal(h.silenceTitle({ hours: 50 }), "Airbnb hasn't read your calendar for 2 days")
    assert.equal(h.silenceTitle({ hours: null }), "Airbnb hasn't read your calendar lately")
    const s = html(React.createElement(FeedSilenceBanner, { silence: { hours: 7 } }))
    assert.ok(s.includes("Airbnb hasn&#x27;t read your calendar for 7 hours"))
    assert.ok(s.includes("Usually it&#x27;s every hour. Until it reads again, nights booked here may still be open on Airbnb."))
    assert.ok(s.includes("Check the connection on Airbnb"))
})

test("the Calendar shows the warning for the house on screen, once loaded", () => {
    assert.ok(page.includes("feedSilence(data[view]?.reads, Date.now())"))
    assert.ok(page.includes("{!loading && silence && <FeedSilenceBanner silence={silence} />}"))
})

// --- What the client reads from the sync route ---

const fakeServer = (json) => async () => ({ ok: true, status: 200, json: async () => json })

test("readAirbnb passes linked: false through when the house has no Airbnb link", async () => {
    const got = await a.readAirbnb(fakeServer({ dates: [], events: [], linked: false, message: "No Airbnb iCal URL configured for this house" }), "house-22")
    assert.deepEqual(got, { dates: [], events: [], linked: false })
})

test("control: a house with a link reads exactly as before (no linked key)", async () => {
    const got = await a.readAirbnb(fakeServer({ dates: ["2026-12-26"], events: [{ start: "2026-12-26", end: "2026-12-27", summary: "Reserved" }] }), "house-23")
    assert.deepEqual(got, { dates: ["2026-12-26"], events: [{ start: "2026-12-26", end: "2026-12-27", summary: "Reserved" }] })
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
