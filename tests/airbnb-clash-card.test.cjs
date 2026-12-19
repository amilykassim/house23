// components/airbnb-clash-card.tsx: what the merge card and the closed-nights
// card show when they open. Rendered to HTML, no browser. Names are invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { MergeCard, ClosedCard } = require("../components/airbnb-clash-card.tsx")

const booking = { id: "BK-1", guestName: "Aline M.", guests: 2, checkIn: "2026-12-18", checkOut: "2026-12-26", nights: 8, freeNights: 0, totalRwf: 585000 }
const event = (checkIn, checkOut) => ({ id: `airbnb:house-23:${checkIn}:${checkOut}`, house: "house-23", kind: "reserved", checkIn, checkOut, status: "reserved", guestName: null, guests: null, eventKey: `${checkIn}:${checkOut}` })
const text = (el) => renderToStaticMarkup(el).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
const merge = (ev) => React.createElement(MergeCard, { house: "house-23", houseLabel: "House 23", booking, event: ev, onMerge: async () => {}, onCancelOurs: async () => {} })

test("merge card, dates differ: Airbnb's dates picked first, our details filled in, total at the old nightly rate, no email", () => {
    const t = text(merge(event("2026-12-19", "2026-12-26")))
    assert.ok(t.includes("Looks like one guest, booked twice"))
    assert.ok(t.includes("Website · Aline M. + 1 · Dec 18 – Dec 26 · 8 nights"))
    assert.ok(t.includes("Airbnb · Reserved · Dec 19 – Dec 26 · 7 nights"))
    assert.ok(t.includes("Which dates?"))
    assert.ok(t.includes("73,125 RWF × 7 nights"))
    assert.ok(t.includes("511,875 RWF"))
    assert.ok(t.includes("Merge into one booking"))
    assert.ok(t.includes("No email goes to the guest, whichever you choose"))
    const html = renderToStaticMarkup(merge(event("2026-12-19", "2026-12-26")))
    assert.ok(/aria-pressed="true"[^>]*>\s*<span[^>]*>Airbnb(&#x27;|')s</.test(html), "Airbnb's dates are the default")
})

test("merge card, same dates: no date choice, and the total is what was paid", () => {
    const t = text(merge(event("2026-12-18", "2026-12-26")))
    assert.ok(t.includes("Same dates"))
    assert.ok(!t.includes("Which dates?"))
    assert.ok(t.includes("585,000 RWF"))
})

test("closed card: offers to record the booking (the form opens in place, dates filled in), or to leave it; no email", () => {
    const stay = { id: "airbnb:house-23:2026-12-26:2026-12-28", house: "house-23", kind: "closed", checkIn: "2026-12-26", checkOut: "2026-12-28", status: "closed", guestName: null, guests: null, eventKey: "2026-12-26:2026-12-28" }
    const html = renderToStaticMarkup(React.createElement(ClosedCard, { houseLabel: "House 23", stay, onRecord: () => {}, onLeaveOpen: async () => {} }))
    const t = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
    assert.ok(t.includes("Dec 26 → Dec 28 · 2 nights closed on Airbnb, with no booking here"))
    assert.ok(t.includes("booked on WhatsApp or by phone"))
    assert.ok(t.includes("Record the booking for Dec 26 → Dec 28"))
    // A button that opens the New booking form on the Calendar, not a link away from it
    assert.ok(/<button type="button"[^>]*>Record the booking for Dec 26 → Dec 28<\/button>/.test(html))
    assert.ok(!html.includes("/admin/add"))
    assert.ok(t.includes("Not a booking: leave it"))
    assert.ok(t.includes("No email goes to the guest"))
    assert.ok(!t.includes("Close "), "closing on the website is no longer offered")
})
