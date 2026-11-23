// Guest calendar (components/booking-card.tsx): after picking a check-in, the
// first taken night after it can still be chosen as the checkout, because the
// guest leaves that morning. Every other taken night stays greyed out.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { DayPicker } = require("react-day-picker")
const { checkoutOnlyDay, isTakenForPicking } = require("../lib/date-ranges.ts")
const { expandDateRange } = require("../lib/airbnb-ical.ts")

// The screenshot: Dec 18-25 taken, 26 free
const taken = new Set(["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"])

test("check-in the day before a taken night: that night is the checkout-only day", () => {
    assert.equal(checkoutOnlyDay("2026-12-17", taken), "2026-12-18")
})

test("free nights in between: still the first taken night after check-in", () => {
    assert.equal(checkoutOnlyDay("2026-12-10", taken), "2026-12-18")
})

test("taken nights before check-in are ignored, input order does not matter", () => {
    const mixed = ["2026-12-30", "2026-12-05", "2026-12-28"]
    assert.equal(checkoutOnlyDay("2026-12-10", mixed), "2026-12-28")
})

test("nothing taken after check-in: no checkout-only day", () => {
    assert.equal(checkoutOnlyDay("2026-12-26", taken), null)
    assert.equal(checkoutOnlyDay("2026-12-17", new Set()), null)
})

test("only the checkout-only day is released; the rest of the taken run stays disabled", () => {
    const only = checkoutOnlyDay("2026-12-17", taken)
    assert.equal(isTakenForPicking("2026-12-18", taken, only), false)
    for (const day of ["2026-12-19", "2026-12-20", "2026-12-25"]) {
        assert.equal(isTakenForPicking(day, taken, only), true, day)
    }
    // Free days are unaffected
    assert.equal(isTakenForPicking("2026-12-17", taken, only), false)
    assert.equal(isTakenForPicking("2026-12-26", taken, only), false)
})

test("control: with no check-in picked, every taken night is disabled (as before)", () => {
    for (const day of taken) assert.equal(isTakenForPicking(day, taken, null), true, day)
})

// Renders the real react-day-picker with the same matchers booking-card passes
function renderDecember(checkoutOnly) {
    const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const html = renderToStaticMarkup(
        React.createElement(DayPicker, {
            mode: "range",
            month: new Date(2026, 11, 1),
            selected: { from: new Date(2026, 11, 17), to: undefined },
            onSelect: () => { },
            showOutsideDays: false,
            disabled: [(date) => isTakenForPicking(key(date), taken, checkoutOnly)],
        })
    )
    const disabled = (day) => {
        const cell = html.match(new RegExp(`<td[^>]*data-day="2026-12-${day}"[^>]*>.*?</td>`))
        assert.ok(cell, `cell for Dec ${day}`)
        return /data-disabled="true"/.test(cell[0])
    }
    return disabled
}

test("calendar render, check-in Dec 17: Dec 18 is clickable, Dec 19 is not", () => {
    const disabled = renderDecember(checkoutOnlyDay("2026-12-17", taken))
    assert.equal(disabled("18"), false)
    assert.equal(disabled("19"), true)
    assert.equal(disabled("26"), false)
})

test("calendar render, old behaviour (no exception): Dec 18 is disabled", () => {
    const disabled = renderDecember(null)
    assert.equal(disabled("18"), true)
})

test("server agrees: a Dec 17 to Dec 18 stay is one night (Dec 17) and does not touch Dec 18", () => {
    const nights = expandDateRange("2026-12-17", "2026-12-18")
    assert.deepEqual(nights, ["2026-12-17"])
    assert.equal(nights.some((d) => taken.has(d)), false)
})
