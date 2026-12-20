// "Add guest details" on an Airbnb "Reserved" stay in the Calendar (option A):
// lib/airbnb-guest.ts (prefill, amounts, what is sent), the form rendered to
// HTML, and how the stay card uses it. The route is tested on a real database
// in airbnb-details-route.test.cjs. Guest names are invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const guest = require("../lib/airbnb-guest.ts")
const { AirbnbGuestForm } = require("../components/airbnb-guest-form.tsx")

const STAY = { house: "house-22", start: "2026-12-20", end: "2026-12-21" }

// --- lib/airbnb-guest.ts ---

test("set price: Add booking's nightly price times the nights", () => {
    assert.equal(guest.setPriceRwf(1), 75000)
    assert.equal(guest.setPriceRwf(3), 225000)
    assert.equal(guest.setPriceRwf(0), 75000, "never below one night")
})

test("amounts: digits only, grouped; nothing typed stays empty", () => {
    assert.equal(guest.formatAmount("225000"), "225,000")
    assert.equal(guest.formatAmount("225 000 RWF"), "225,000")
    assert.equal(guest.formatAmount("0075000"), "75,000")
    assert.equal(guest.formatAmount(""), "")
    assert.equal(guest.formatAmount("abc"), "")
    assert.equal(guest.formatAmount("0"), "0")
    assert.equal(guest.amountOf("225,000"), 225000)
    assert.equal(guest.amountOf(""), 0)
})

test("first values: a new stay starts with no name, 1 guest and the set price; a saved one with what was saved", () => {
    assert.deepEqual(guest.initialDraft(null, 2), { name: "", guests: 1, phone: "", payout: "150,000", note: "" })
    assert.deepEqual(guest.initialDraft({ guestName: "Grace U.", guests: 3, guestPhone: "0788", totalRwf: 240000.4, note: "Late" }, 2), {
        name: "Grace U.",
        guests: 3,
        phone: "0788",
        payout: "240,000",
        note: "Late",
    })
    assert.equal(guest.initialDraft({ guestName: "A", guests: 1, guestPhone: "", totalRwf: 1 }, 1).note, "", "a booking without a note")
})

test("payout line: the set price while it is used, otherwise dollars", () => {
    assert.equal(guest.payoutHint("75,000", 1, 1471), "Set price · 1 × 75,000 RWF")
    assert.equal(guest.payoutHint("150,000", 2, 1471), "Set price · 2 × 75,000 RWF")
    assert.equal(guest.payoutHint("100,000", 1, 1471), "≈ $68 · what Airbnb paid you")
    assert.equal(guest.payoutHint("", 1, 1471), "What Airbnb paid you")
})

test("what is sent: trimmed, guests kept between 1 and 20; no name or no payout is not sent", () => {
    const draft = { name: "  Grace  ", guests: 2, phone: " 0788 ", payout: "80,000", note: " Late \n" }
    assert.deepEqual(guest.detailsRequest(draft, STAY), {
        ok: true,
        body: { house: "house-22", start: "2026-12-20", end: "2026-12-21", guestName: "Grace", guests: 2, guestPhone: "0788", totalRwf: 80000, note: "Late" },
    })
    assert.equal(guest.detailsRequest({ ...draft, guests: 0 }, STAY).body.guests, 1)
    assert.equal(guest.detailsRequest({ ...draft, guests: 99 }, STAY).body.guests, 20)
    assert.deepEqual(guest.detailsRequest({ ...draft, name: "   " }, STAY), { ok: false, field: "name", error: "Add the guest's name to save." })
    assert.deepEqual(guest.detailsRequest({ ...draft, payout: "" }, STAY), { ok: false, field: "payout", error: "Add the payout to save." })
    assert.deepEqual(guest.detailsRequest({ ...draft, payout: "0" }, STAY), { ok: false, field: "payout", error: "Add the payout to save." })
})

// --- The form, rendered ---

const render = (initial = guest.initialDraft(null, 1), nights = 1) =>
    renderToStaticMarkup(
        React.createElement(AirbnbGuestForm, { stay: STAY, nights, initial, onDraft: () => {}, onSave: async () => {}, onCancel: () => {} })
    )

test("form: name, guests, payout filled with the set price; phone and note closed; no dates box, no Airbnb code", () => {
    const html = render()
    assert.match(html, /Guest name/)
    assert.match(html, /placeholder="As on the Airbnb reservation"/)
    assert.match(html, /aria-label="One guest fewer"[^>]*disabled=""/, "can't go below 1 guest")
    assert.match(html, /value="75,000"/)
    assert.match(html, /Set price · 1 × 75,000 RWF/)
    assert.doesNotMatch(html, /Use the set price/, "only shown once the amount is changed")
    assert.match(html, /aria-expanded="false" aria-controls="airbnb-guest-phone"/)
    assert.match(html, /aria-expanded="false" aria-controls="airbnb-guest-note"/)
    assert.doesNotMatch(html, /type="tel"/, "the phone field is closed")
    assert.doesNotMatch(html, /<textarea/, "the note field is closed")
    assert.match(html, />Optional</)
    assert.match(html, />Only you see it</)
    assert.match(html, /Save details/)
    assert.match(html, /Cancel/)
    assert.match(html, /Saving sends no email to the guest\./)
    for (const gone of ["Dates come from Airbnb", "confirmation code", "HMXXXXXXXX", "Airbnb code"]) assert.ok(!html.includes(gone), gone)
})

test("form for a saved guest: their values, a changed payout offers the set price back, closed rows preview phone and note", () => {
    const html = render({ name: "Grace U.", guests: 3, phone: "+250 788 000 777", payout: "240,000", note: "Late arrival\nAirport pickup" }, 1)
    assert.match(html, /value="Grace U\."/)
    assert.match(html, /aria-live="polite"[^>]*>3</)
    assert.match(html, /value="240,000"/)
    assert.match(html, /≈ \$163 · what Airbnb paid you/)
    assert.match(html, /Use the set price/)
    assert.match(html, /\+250 788 000 777/)
    assert.match(html, />Late arrival</, "first line of the note")
})

test("form fields: the border turns black on focus, with no ring or shadow around the box", () => {
    const src = fs.readFileSync(path.join(__dirname, "../components/airbnb-guest-form.tsx"), "utf8")
    const box = src.match(/const BOX = "([^"]+)"/)[1]
    assert.ok(box.includes("focus-within:border-foreground"))
    for (const halo of ["ring", "shadow"]) assert.ok(!box.includes(halo), halo)
    assert.ok(!/focus[^"\s]*:(ring|shadow)/.test(src), "no focus ring or shadow anywhere in the form")
})

// --- The stay card in the Calendar ---

const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
const panel = page.slice(page.indexOf("function StayPanel("))

test("card: a Reserved stay with no clash offers Add guest details and a small Open on Airbnb link", () => {
    assert.ok(panel.includes('const canAddDetails = stay.kind === "reserved" && !clash'))
    assert.ok(/\) : canAddDetails \? \([\s\S]*?Add guest details[\s\S]*?Open on Airbnb[\s\S]*?\) : \(/.test(panel))
    // Not Available stays, and Reserved stays in a double booking, keep Manage on Airbnb
    assert.ok(/\) : \(\s*<a\s+href="https:\/\/www\.airbnb\.com\/hosting\/calendar"[\s\S]*?Manage on Airbnb/.test(panel))
})

test("card: every booking keeps Edit booking, past stays too; a guest recorded from Airbnb also gets Edit details", () => {
    assert.ok(panel.includes('const airbnbGuest = stay.kind === "website" && !!stay.linkedEvent && booking?.source === "manual"'))
    // Cancelled bookings aside, any booking can be changed, whenever its stay was
    assert.ok(panel.includes('const canChange = !!booking && booking.status !== "cancelled"\n'))
    assert.ok(!/const canChange = [^\n]*today/.test(panel))
    const buttons = panel.slice(panel.indexOf('{stay.kind === "website" ? ('), panel.indexOf(") : canAddDetails ? ("))
    assert.ok(/Open booking[\s\S]*?\{canChange && \([\s\S]*?onClick=\{\(\) => onOpen\(true\)\}[\s\S]*?Edit booking/.test(buttons), "Edit booking for every booking that can change")
    assert.ok(/\{airbnbGuest && \(\s*<button type="button" onClick=\{\(\) => setEditing\(true\)\}[^>]*>\s*Edit details/.test(buttons), "Edit details as well, not instead")
    assert.ok(!/airbnbGuest \?/.test(buttons), "no longer one or the other")
})

test("card: the form takes the card's place; it starts from the saved booking or from nothing; it ends on save or cancel", () => {
    assert.ok(panel.includes("{editing ? (\n                <AirbnbGuestForm"))
    assert.ok(panel.includes("stay={{ house: stay.house, start: eventStart, end: eventEnd }}"))
    assert.ok(panel.includes("initial={initialDraft(airbnbGuest ? booking : null, nights)}"))
    assert.ok(panel.includes('const [eventStart, eventEnd] = (stay.linkedEvent ?? `${stay.checkIn}:${stay.checkOut}`).split(":")'))
    assert.ok(/onSave=\{async \(body\) => \{\s*await onSaveDetails\(body\)\s*setEditing\(false\)\s*setDraft\(null\)/.test(panel))
    // Picking another stay closes the form
    assert.ok(/useEffect\(\(\) => \{\s*setEditing\(false\)\s*setDraft\(null\)\s*\}, \[stay\?\.id\]\)/.test(panel))
})

test("card: the heading follows the name and guests as they are typed, and the avatar takes the first letter", () => {
    assert.ok(panel.includes('? `${typed}${draft && draft.guests > 1 ? ` + ${draft.guests - 1}` : ""}`'))
    assert.ok(panel.includes(': "Airbnb guest"'))
    assert.ok(panel.includes('<span key={typedLetter} className="m-pop">'))
    // Not editing: as before
    assert.ok(panel.includes('(stay.guestName ?? "?").trim().charAt(0).toUpperCase()'))
})

test("page: saving shows the booking at once, links it, re-reads blocked nights, and says no email was sent", () => {
    const save = page.slice(page.indexOf("const saveDetails = async"), page.indexOf("const cancelOurs = async"))
    for (const code of ["postDetails<Booking>(fetch, body)", "forgetBookings()", "setLinks((prev) => ({ ...prev, [res.house]: res.links }))", "setSelectedId(res.booking.id)", "void loadBlocked()", "No email was sent."]) {
        assert.ok(save.includes(code), code)
    }
    assert.ok(page.includes("onSaveDetails={saveDetails}"))
})

test("motion: the avatar's pop is part of the admin motion, so Reduce Motion stops it", () => {
    const css = fs.readFileSync(path.join(__dirname, "../app/globals.css"), "utf8")
    assert.ok(css.includes(".admin-motion .m-pop {"))
    assert.ok(/@media \(prefers-reduced-motion: reduce\) \{\s*\.admin-motion \*/.test(css))
})
