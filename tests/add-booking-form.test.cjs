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

// --- More details: phone, email, free nights and note start folded away ---

test("More details: folded by default, with phone, email, free nights and note inside it", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.match(html, /<button type="button" aria-expanded="false" aria-controls="new-booking-more"[^>]*>/)
    assert.ok(html.includes("More details"))
    assert.ok(html.includes("Phone, email, free nights, note"))
    const region = html.slice(html.indexOf('id="new-booking-more"') - 5)
    assert.match(region, /^<div id="new-booking-more" hidden=""/)
    // All four live inside the folded part, nowhere above it
    const above = html.slice(0, html.indexOf('id="new-booking-more"'))
    for (const text of ['>Phone<', '>Email<', 'Free nights<', 'Note · only you see it', "<textarea"]) {
        assert.ok(region.includes(text), text)
        assert.ok(!above.includes(text), `${text} is not above More details`)
    }
    assert.ok(region.includes('type="tel"') && region.includes('maxLength="40"'))
    assert.ok(region.includes('type="email"') && region.includes('maxLength="200"'))
})

test("More details: guest name, guests and amount stay out in the open", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    const above = html.slice(0, html.indexOf('id="new-booking-more"'))
    for (const text of ["Guest name", "Guests", "Amount paid", "Use the set price"]) assert.ok(above.includes(text), text)
})

test("Email the guest: no switch until an email is typed", () => {
    const html = form({ initialCheckIn: "2099-12-16", initialCheckOut: "2099-12-17" })
    assert.ok(!html.includes('role="switch"'))
    assert.ok(!html.includes("Email the guest"))
})

test("the form sends phone, email and emailGuest, and the email check matches the server's", () => {
    const fs = require("fs")
    const path = require("path")
    const src = fs.readFileSync(path.join(__dirname, "../components/add-booking-form.tsx"), "utf8")
    const route = fs.readFileSync(path.join(__dirname, "../app/api/bookings/route.ts"), "utf8")
    assert.ok(src.includes("guestPhone: phone.trim(),"))
    assert.ok(src.includes("guestEmail: emailTrimmed,"))
    assert.ok(src.includes("emailGuest: willEmail,"))
    // Only an email that passes is ever asked to be sent, and Save waits for a good one
    assert.ok(src.includes("const willEmail = canEmail && emailGuest"))
    assert.ok(src.includes("const canSave = nights > 0 && paid > 0 && emailOk && !saving"))
    const re = (s) => s.match(/const EMAIL_RE = (\/.*\/)/)[1]
    assert.equal(re(src), re(route))
    for (const limit of ["PHONE_MAX = 40", "EMAIL_MAX = 200"]) assert.ok(src.includes(limit) && route.includes(limit), limit)
    // Emailing is on once an email is in; the host can switch it off
    assert.ok(src.includes("const [emailGuest, setEmailGuest] = useState(true)"))
    assert.ok(src.includes("const [moreOpen, setMoreOpen] = useState(false)"))
})

test("Booking saved: says whether the confirmation email went", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../components/add-booking-form.tsx"), "utf8")
    assert.ok(src.includes("the confirmation went to ${saved.guestEmail.to}."))
    assert.ok(src.includes("couldn't send the confirmation to ${saved.guestEmail.to}. Send it from Emails."))
})
