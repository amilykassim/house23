// The Sync on Airbnb bottom sheet (components/airbnb-sync.tsx): it comes up
// after a booking is added, moved or deleted, only when that opens or closes
// nights on Airbnb from today on (lib/airbnb-feed-health.ts changesAirbnbNights).
require("./helpers/tsx-loader.cjs")
const { test, beforeEach } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { changesAirbnbNights } = require("../lib/airbnb-feed-health.ts")
const sync = require("../components/airbnb-sync.tsx")
const { useBookingActions } = require("../components/booking-details.tsx")

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
const TODAY = "2099-03-10"
const stay = (checkIn, checkOut, status = "confirmed") => ({ status, checkIn, checkOut })

// --- When a change matters to Airbnb ---

test("added: a confirmed booking with nights from today on asks; past or not confirmed doesn't", () => {
    assert.equal(changesAirbnbNights(null, stay("2099-03-12", "2099-03-14"), TODAY), true)
    assert.equal(changesAirbnbNights(null, stay("2099-03-09", "2099-03-11"), TODAY), true) // still going
    assert.equal(changesAirbnbNights(null, stay("2099-03-01", "2099-03-10"), TODAY), false) // left today
    assert.equal(changesAirbnbNights(null, stay("2099-03-12", "2099-03-14", "pending"), TODAY), false)
})

test("deleted: a confirmed upcoming booking asks; pending, cancelled or past doesn't", () => {
    assert.equal(changesAirbnbNights(stay("2099-03-12", "2099-03-14"), null, TODAY), true)
    assert.equal(changesAirbnbNights(stay("2099-03-12", "2099-03-14", "pending"), null, TODAY), false)
    assert.equal(changesAirbnbNights(stay("2099-03-12", "2099-03-14", "cancelled"), null, TODAY), false)
    assert.equal(changesAirbnbNights(stay("2099-02-01", "2099-02-04"), null, TODAY), false)
    assert.equal(changesAirbnbNights(undefined, null, TODAY), false) // not in the list
})

test("edited: moved dates ask; same dates (name, note, total, guests) don't", () => {
    const b = stay("2099-03-12", "2099-03-14")
    assert.equal(changesAirbnbNights(b, { ...b }, TODAY), false)
    assert.equal(changesAirbnbNights(b, stay("2099-03-12", "2099-03-15"), TODAY), true)
    assert.equal(changesAirbnbNights(b, stay("2099-03-11", "2099-03-14"), TODAY), true)
    // A stay under way: moving its start, all in the past, changes nothing on Airbnb
    assert.equal(changesAirbnbNights(stay("2099-03-05", "2099-03-14"), stay("2099-03-04", "2099-03-14"), TODAY), false)
    // A past stay moved within the past
    assert.equal(changesAirbnbNights(stay("2099-02-01", "2099-02-03"), stay("2099-02-02", "2099-02-04"), TODAY), false)
})

// --- The sheet ---

beforeEach(() => sync.dismissSyncOnAirbnb())

test("asked for a house, then dismissed", () => {
    assert.equal(sync.syncOnAirbnbAsked(), false)
    sync.askToSyncOnAirbnb("house-22")
    assert.equal(sync.syncOnAirbnbAsked(), true)
    assert.equal(sync.syncOnAirbnbHouse(), "house-22")
    sync.dismissSyncOnAirbnb()
    assert.equal(sync.syncOnAirbnbAsked(), false)
})

test("it waits while another modal or sheet is open", () => {
    assert.equal(sync.otherDialogOpen({ querySelector: (q) => (q === '[aria-modal="true"]' ? {} : null) }), true)
    assert.equal(sync.otherDialogOpen({ querySelector: () => null }), false)
})

test("closed until asked: renders nothing on the server", () => {
    assert.equal(renderToStaticMarkup(React.createElement(sync.SyncOnAirbnbSheet)), "")
})

test("each house opens its own Airbnb calendar; unknown houses get the host calendar", () => {
    assert.equal(sync.airbnbCalendarUrl("house-23"), "https://www.airbnb.com/multicalendar/1386016117652787910")
    assert.equal(sync.airbnbCalendarUrl("house-22"), "https://www.airbnb.com/multicalendar/1665868630097310364")
    assert.equal(sync.airbnbCalendarUrl("house-99"), "https://www.airbnb.com/hosting/calendar")
    assert.equal(sync.airbnbCalendarUrl(null), "https://www.airbnb.com/hosting/calendar")
    // The listings are the ones in each house's Airbnb calendar link
    const config = JSON.parse(read("data/calendar-config.json"))
    for (const [house, id] of Object.entries(sync.AIRBNB_LISTINGS)) assert.ok(config[house].airbnbIcalUrl.includes(`/ical/${id}.ics`), house)
    // With the house known, the steps start at Availability
    const own = renderToStaticMarkup(React.createElement(sync.SyncOnAirbnb, { house: "house-22" }))
    assert.ok(own.includes('href="https://www.airbnb.com/multicalendar/1665868630097310364"'))
    assert.ok(own.includes("Availability → Connect calendars → Refresh Calendar") && !own.includes("Pick the listing"))
    const any = renderToStaticMarkup(React.createElement(sync.SyncOnAirbnb))
    assert.ok(any.includes("Pick the listing → Availability → Connect calendars → Refresh Calendar"))
})

test("the button inside closes the sheet when tapped, and still opens Airbnb in a new tab", () => {
    let tapped = 0
    const el = sync.SyncOnAirbnb({ house: "house-23", onOpen: () => tapped++ })
    const a = el.props.children[0]
    assert.equal(a.props.href, "https://www.airbnb.com/multicalendar/1386016117652787910")
    assert.equal(a.props.target, "_blank")
    a.props.onClick()
    assert.equal(tapped, 1)
    // Without onOpen it renders as before
    assert.equal(sync.SyncOnAirbnb().props.children[0].props.onClick, undefined)
})

test("the sheet is in the admin layout, so the Calendar and Bookings pages both get it", () => {
    const layout = read("app/admin/layout.tsx")
    assert.ok(layout.includes('import { SyncOnAirbnbSheet } from "@/components/airbnb-sync"'))
    assert.ok(layout.includes("<SyncOnAirbnbSheet />"))
    const src = read("components/airbnb-sync.tsx")
    assert.ok(src.includes("<SyncOnAirbnb house={house} onOpen={close} />"))
    assert.ok(src.includes('title={name ? `Update ${name} on Airbnb` : "Update Airbnb now"}'))
})

test("Add booking asks after a save, from the saved booking", () => {
    const src = read("components/add-booking-form.tsx")
    const at = src.indexOf("onSaved(booking)")
    assert.ok(at > 0)
    assert.ok(src.indexOf("if (changesAirbnbNights(null, booking, today)) askToSyncOnAirbnb(booking.house)") > at)
})

// --- The booking actions (Calendar and Bookings page) ---

const base = {
    id: "VS-TEST1", house: "house-22", houseName: "House 22", guestName: "Guest", guestEmail: "", guestPhone: "",
    checkIn: "2099-03-12", checkOut: "2099-03-14", nights: 2, guests: 2, total: 100, totalRwf: 150000, status: "confirmed",
}
function hookWith(list = [base]) {
    let actions
    function Probe() {
        actions = useBookingActions(list, () => {}, {})
        return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    return actions
}
function fakeFetch(json, ok = true) {
    global.fetch = async () => ({ ok, status: ok ? 200 : 500, json: async () => json })
}
const details = { guestName: "New", guestPhone: "", guestEmail: "", note: "" }
const flush = () => new Promise((r) => setTimeout(r, 5))

test("edit that moves the dates asks; an edit of details only doesn't", async () => {
    const moved = { ...base, checkOut: "2099-03-15" }
    fakeFetch({ booking: moved })
    assert.equal(await hookWith().saveEdit(base, { ...details, stay: { checkIn: moved.checkIn, checkOut: moved.checkOut, totalRwf: 1, guests: 2 } }), true)
    assert.equal(sync.syncOnAirbnbAsked(), true)
    assert.equal(sync.syncOnAirbnbHouse(), "house-22")

    sync.dismissSyncOnAirbnb()
    fakeFetch({ booking: { ...base, guestName: "New" } })
    assert.equal(await hookWith().saveEdit(base, details), true)
    assert.equal(sync.syncOnAirbnbAsked(), false)

    // Total only: the dates are the same, Airbnb has nothing to change
    fakeFetch({ booking: { ...base, totalRwf: 1 } })
    assert.equal(await hookWith().saveEdit(base, { ...details, stay: { checkIn: base.checkIn, checkOut: base.checkOut, totalRwf: 1, guests: 2 } }), true)
    assert.equal(sync.syncOnAirbnbAsked(), false)
})

test("a refused edit doesn't ask", async () => {
    fakeFetch({ error: "taken" }, false)
    assert.equal(await hookWith().saveEdit(base, { ...details, stay: { checkIn: base.checkIn, checkOut: "2099-03-20", totalRwf: 1, guests: 2 } }), false)
    assert.equal(sync.syncOnAirbnbAsked(), false)
})

test("the dates form: moved asks", async () => {
    fakeFetch({ booking: { ...base, checkIn: "2099-03-11" } })
    await hookWith().handleDatesSave(base)
    assert.equal(sync.syncOnAirbnbAsked(), true)
    assert.equal(sync.syncOnAirbnbHouse(), "house-22")
})

test("delete: a confirmed upcoming booking asks; a pending one, or a refused delete, doesn't", async () => {
    fakeFetch({})
    const h23 = { ...base, id: "VS-TEST9", house: "house-23" }
    await hookWith([base, h23]).handleDelete(h23.id)
    await flush()
    assert.equal(sync.syncOnAirbnbAsked(), true)
    assert.equal(sync.syncOnAirbnbHouse(), "house-23")

    sync.dismissSyncOnAirbnb()
    const pending = { ...base, status: "pending" }
    await hookWith([pending]).handleDelete(pending.id)
    await flush()
    assert.equal(sync.syncOnAirbnbAsked(), false)

    fakeFetch({}, false)
    await hookWith().handleDelete(base.id)
    await flush()
    assert.equal(sync.syncOnAirbnbAsked(), false)
})

test("control: a status change doesn't ask (not part of this change)", async () => {
    fakeFetch({ success: true })
    await hookWith().handleStatusChange(base.id, "cancelled")
    await flush()
    assert.equal(sync.syncOnAirbnbAsked(), false)
})
