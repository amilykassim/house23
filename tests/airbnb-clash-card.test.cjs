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

test("closed card: only the nights from today on, what each button does, and that closing goes back to Airbnb", () => {
    const stay = { id: "airbnb:house-22:2026-12-17:2026-12-22", house: "house-22", kind: "closed", checkIn: "2026-12-17", checkOut: "2026-12-22", status: "closed", guestName: null, guests: null, eventKey: "2026-12-15:2026-12-22" }
    const t = text(React.createElement(ClosedCard, { houseLabel: "House 22", stay, today: "2026-12-19", onClose: async () => {}, onLeaveOpen: async () => {} }))
    assert.ok(t.includes("Dec 19 – Dec 21 are closed on Airbnb, but open on the website"))
    assert.ok(t.includes("3 nights a website guest can still book"))
    assert.ok(t.includes("Close Dec 19 – Dec 21 on the website too"))
    assert.ok(t.includes("Leave them open"))
    assert.ok(t.includes("our calendar link sends them back to Airbnb"))
})
