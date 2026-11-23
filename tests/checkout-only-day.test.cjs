// Guest calendar (components/booking-card.tsx): after picking a check-in, the
// first taken night after it can still be chosen as the checkout, because the
// guest leaves that morning. Every other taken night stays greyed out, and so
// does every day after it: a stay can never run over a taken night.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { DayPicker } = require("react-day-picker")
const { addToRange } = require("react-day-picker")
const { checkoutOnlyDay, isUnpickable, stayHasTakenNight, settleGuestStay } = require("../lib/date-ranges.ts")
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
    assert.equal(isUnpickable("2026-12-18", taken, only), false)
    for (const day of ["2026-12-19", "2026-12-20", "2026-12-25"]) {
        assert.equal(isUnpickable(day, taken, only), true, day)
    }
    // Free days up to the checkout-only day are unaffected
    assert.equal(isUnpickable("2026-12-10", taken, only), false)
    assert.equal(isUnpickable("2026-12-17", taken, only), false)
})

test("check-in picked: free days after the taken stretch are greyed out (stay would cover taken nights)", () => {
    const only = checkoutOnlyDay("2026-12-17", taken)
    for (const day of ["2026-12-26", "2026-12-27", "2026-12-31", "2027-01-15"]) {
        assert.equal(isUnpickable(day, taken, only), true, day)
    }
})

test("control: check-in picked with nothing taken after it: every later day stays open", () => {
    const only = checkoutOnlyDay("2026-12-26", taken)
    assert.equal(only, null)
    for (const day of ["2026-12-27", "2026-12-31", "2027-01-15"]) {
        assert.equal(isUnpickable(day, taken, only), false, day)
    }
})

test("control: with no check-in picked, free days after a taken stretch stay open", () => {
    assert.equal(isUnpickable("2026-12-26", taken, null), false)
    assert.equal(isUnpickable("2026-12-17", taken, null), false)
})

test("stayHasTakenNight: the checkout day is not a night", () => {
    assert.equal(stayHasTakenNight("2026-12-17", "2026-12-18", taken), false)
    assert.equal(stayHasTakenNight("2026-12-17", "2026-12-19", taken), true)
    assert.equal(stayHasTakenNight("2026-12-17", "2026-12-26", taken), true)
    assert.equal(stayHasTakenNight("2026-12-26", "2026-12-31", taken), false)
    assert.equal(stayHasTakenNight("2026-12-17", "2026-12-17", taken), false)
    // across a month and year end
    assert.equal(stayHasTakenNight("2026-12-30", "2027-01-03", new Set(["2027-01-01"])), true)
})

test("settleGuestStay: a free stay is kept as picked", () => {
    assert.deepEqual(settleGuestStay("2026-12-10", "2026-12-14", "2026-12-14", taken), { from: "2026-12-10", to: "2026-12-14" })
    assert.deepEqual(settleGuestStay("2026-12-17", "2026-12-18", "2026-12-18", taken), { from: "2026-12-17", to: "2026-12-18" })
    // first click: the calendar reports from = to
    assert.deepEqual(settleGuestStay("2026-12-17", "2026-12-17", "2026-12-17", taken), { from: "2026-12-17", to: "2026-12-17" })
})

test("check-in Dec 26, then clicking Dec 17: the calendar's backwards stay is replaced by a fresh Dec 17 check-in", () => {
    const d = (day) => new Date(2026, 11, day)
    const key = (date) => `2026-12-${String(date.getDate()).padStart(2, "0")}`
    // What react-day-picker hands to onSelect for this click
    const range = addToRange(d(17), { from: d(26), to: undefined })
    assert.equal(key(range.from), "2026-12-17")
    assert.equal(key(range.to), "2026-12-26")
    assert.deepEqual(settleGuestStay(key(range.from), key(range.to), "2026-12-17", taken), { from: "2026-12-17", to: null })
})

test("settleGuestStay: a stay over taken nights whose clicked day is itself taken is ignored", () => {
    assert.equal(settleGuestStay("2026-12-17", "2026-12-20", "2026-12-20", taken), null)
})

test("control: with no check-in picked, every taken night is disabled (as before)", () => {
    for (const day of taken) assert.equal(isUnpickable(day, taken, null), true, day)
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
            disabled: [(date) => isUnpickable(key(date), taken, checkoutOnly)],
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
    assert.equal(disabled("26"), true)
    assert.equal(disabled("31"), true)
    assert.equal(disabled("16"), false)
})

test("calendar render, no check-in picked: Dec 18 is disabled, Dec 26 is open", () => {
    const disabled = renderDecember(null)
    assert.equal(disabled("18"), true)
    assert.equal(disabled("26"), false)
})

test("server agrees: a Dec 17 to Dec 18 stay is one night (Dec 17) and does not touch Dec 18", () => {
    const nights = expandDateRange("2026-12-17", "2026-12-18")
    assert.deepEqual(nights, ["2026-12-17"])
    assert.equal(nights.some((d) => taken.has(d)), false)
})
