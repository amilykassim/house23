// components/add-booking-form.tsx: the compact New booking form on the Calendar,
// and the opt-in compact date cards it uses (components/date-range-picker.tsx).
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { AddBookingForm } = require("../components/add-booking-form.tsx")
const { DateRangePicker } = require("../components/date-range-picker.tsx")
const { ADMIN_NIGHTLY_PRICE_RWF } = require("../lib/currency.ts")

const form = (props = {}) =>
    renderToStaticMarkup(
        React.createElement(AddBookingForm, {
            initialHouse: "house-23",
            takenOf: () => new Set(),
            onSaved: () => {},
            onDone: () => {},
            ...props,
        }),
    )

const picker = (props = {}) =>
    renderToStaticMarkup(
        React.createElement(DateRangePicker, { startLabel: "Check-in", endLabel: "Check-out", start: "2099-12-16", end: "2099-12-17", onChange: () => {}, ...props }),
    )

// The other screens that use the date cards (Bookings insights, Emails, Earnings,
// booking details) leave `compact` out and must look exactly as before.
test("date cards: without compact, the cards keep their full size", () => {
    const html = picker()
    assert.ok(html.includes("py-[15px] rounded-2xl border-2"))
    assert.ok(html.includes("text-[17px] font-medium"))
    assert.ok(!html.includes("rounded-xl"))
})

test("date cards: compact makes them smaller, same labels and dates", () => {
    const html = picker({ compact: true })
    assert.ok(html.includes("py-2 rounded-xl border"))
    assert.ok(html.includes("text-[15px] leading-6 font-medium"))
    assert.ok(!html.includes("border-2"))
    for (const text of ["Check-in", "Check-out", "Wed 16 Dec", "Thu 17 Dec"]) assert.ok(html.includes(text), text)
})

test("form: every field is still there, with the same names and limits", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    for (const text of ["Check-in", "Check-out", "Guest name", "Guests", "Free nights", "Amount paid", "RWF", "Note · only you see it", "Save booking"]) {
        assert.ok(html.includes(text), text)
    }
    for (const label of ["One guest fewer", "One guest more", "One free night fewer", "One free night more"]) {
        assert.ok(html.includes(`aria-label="${label}"`), label)
    }
    assert.ok(html.includes('maxLength="80"'))
    assert.ok(html.includes('inputMode="numeric"'))
    assert.ok(html.includes("<textarea"))
})

test("form: compact layout (side-by-side fields, small date cards, sticky Save)", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.ok(html.includes("grid grid-cols-2 gap-2"))
    assert.ok(html.includes("py-2 rounded-xl border"))
    assert.ok(html.includes("sticky bottom-0"))
    // The old tall boxes and the 34px amount are gone
    assert.ok(!html.includes("text-[34px]"))
    assert.ok(!html.includes("py-[14px]"))
})

test("form: one night picked offers the set price, guests start at 2, no free nights", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.ok(html.includes(`Use the set price · 1 × ${ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} RWF`))
    assert.ok(html.includes("Wed 16 Dec to Thu 17 Dec · 1 night"))
    assert.ok(html.includes('aria-live="polite">2</span>'))
    assert.ok(html.includes('aria-live="polite">None</span>'))
    // One night: no free night can be given, and guests can still go down to 1
    assert.match(html, /aria-label="One free night more"[^>]*disabled=""/)
    assert.match(html, /aria-label="One free night fewer"[^>]*disabled=""/)
    assert.doesNotMatch(html, /aria-label="One guest fewer"[^>]*disabled=""/)
})

test("form: with no amount, Save is disabled and shows no total", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.match(html, /<button type="button" disabled=""[^>]*>Save booking<\/button>/)
})

test("form: with no dates, the set price waits for them", () => {
    const html = form()
    assert.ok(html.includes("Pick the dates to see the set price"))
    assert.ok(html.includes("Tap a card to pick the dates."))
    assert.ok(html.includes("Add date"))
})

test("form: house picked on the Calendar: no house switch, everything else the same", () => {
    const fixed = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17", houseFixed: true })
    const free = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.ok(!fixed.includes("House 22") && !fixed.includes("aria-pressed"))
    assert.ok(free.includes("House 22") && free.includes("House 23"))
    for (const text of ["Check-in", "Guest name", "Free nights", "Amount paid", "Save booking"]) assert.ok(fixed.includes(text), text)
})

test("calendar: the form names the house in its heading unless it was opened without one", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("setAdding(prefill ?? { house: HOUSES[0], checkIn: null, checkOut: null, chooseHouse: true })"))
    assert.ok(page.includes("houseFixed={!a.chooseHouse}"))
    assert.ok(page.includes('const addTitle = (a: NewBooking | null) => (a && !a.chooseHouse ? `New booking · ${houseName(a.house)}` : "New booking")'))
    assert.ok(page.includes("title={addTitle(adding)}") && page.includes("title={addTitle(lastAdding.current)}"))
    // Opening from a night, a stay or an Airbnb card never asks for the house again
    assert.ok(page.includes("setAdding({ house, checkIn, checkOut })"))
})

test("Save booking is black like the back office's other main buttons, not the accent colour", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../components/add-booking-form.tsx"), "utf8")
    const save = src.slice(src.lastIndexOf("<button", src.indexOf("Save booking")), src.indexOf("Save booking"))
    assert.ok(save.includes("bg-foreground text-background"))
    assert.ok(save.includes("disabled:opacity-45"), "still faded until it can be saved")
    assert.ok(!save.includes("bg-primary"))
})

test("Booking saved: no How to cross-check section; What happened and Done stay", () => {
    const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "components/add-booking-form.tsx"), "utf8")
    assert.ok(!src.includes("How to cross-check"))
    assert.ok(!src.includes("Open Airbnb hosting"))
    assert.ok(!src.includes("on the website\n"))
    assert.ok(src.includes("What happened"))
    assert.ok(src.includes("<SavedBookingReport saved={saved} />"))
})
