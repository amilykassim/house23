// lib/monthly-profit.ts: the Dashboard's profit/loss chart. Each month must
// give the same figure as Insights' Profit card for that month and All houses.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { monthlyProfit, allTimeProfit } = require("../lib/monthly-profit.ts")
const { summarizeEarnings, periodFor } = require("../lib/earnings.ts")
const { personalForPeriod } = require("../lib/personal.ts")
const { format } = require("date-fns")

const d = (s) => new Date(`${s}T00:00:00`)
const HOUSES = ["house-23", "house-22"]
let n = 0
const booking = (checkIn, checkOut, totalRwf, status = "confirmed", createdAt = "2026-10-01", house = "house-23") => ({
    id: `B${++n}`, house, checkIn, checkOut, total: totalRwf / 1000, totalRwf, status, createdAt, nights: 0, freeNights: 0,
})
const expense = (date, amountRwf, house = "all") => ({ id: `E${++n}`, house, category: "rent", amountRwf, date, note: "", createdAt: date })
const NO_PERSONAL = { expenses: [], stipends: [] }

const BOOKINGS = [
    booking("2026-11-29", "2026-12-04", 500_000), // 5 nights: 2 in Nov, 3 in Dec
    booking("2026-12-10", "2026-12-12", 200_000, "confirmed", "2026-08-05"), // booked in Aug, stayed in Dec
    booking("2026-12-14", "2026-12-16", 900_000, "pending", "2026-12-01"), // pending: not earned
    booking("2026-12-20", "2026-12-22", 900_000, "cancelled", "2026-12-01"), // cancelled
    booking("2027-01-05", "2027-01-07", 400_000, "confirmed", "2026-12-18"), // made in Dec, stays in Jan
    booking("2026-10-30", "2026-11-02", 300_000, "confirmed", "2026-10-01", "house-22"), // 2 Oct, 1 Nov
]
const EXPENSES = [
    expense("2026-12-01", 100_000), // first day counts
    expense("2026-12-31", 50_000, "house-22"), // last day counts
    expense("2027-01-01", 999_000), // next month
    expense("2026-11-15", 700_000), // November: a loss
]

// Insights' Profit card for one month and "All houses", copied from
// components/earnings-insights.tsx, as the reference
function insightsProfit(bookings, expenses, personal, after, anchor) {
    const period = periodFor("month", anchor)
    const total = summarizeEarnings(bookings, period, HOUSES).total
    const start = format(period.start, "yyyy-MM-dd")
    const end = format(period.end, "yyyy-MM-dd")
    const spent = expenses.filter((e) => e.date >= start && e.date <= end).reduce((s, e) => s + e.amountRwf, 0)
    const personalAll = personalForPeriod(start, end, personal.expenses, personal.stipends).total
    return total - (after ? spent + personalAll : spent)
}

const run = (over = {}) =>
    monthlyProfit({ bookings: BOOKINGS, expenses: EXPENSES, personal: NO_PERSONAL, afterPersonal: false, today: d("2026-12-19"), houseSlugs: HOUSES, ...over })

test("six months, oldest first, ending with the current month", () => {
    assert.deepEqual(run().map((m) => m.key), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"])
    assert.deepEqual(run().map((m) => m.label), ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])
})

test("revenue goes to the nights stayed, not the month the booking was made; confirmed only", () => {
    const dec = run().at(-1)
    // 3 of 5 nights of 500k + the Aug-made 200k stay; not pending, cancelled or the Jan stay
    assert.equal(dec.revenue, 300_000 + 200_000)
    const aug = run().find((m) => m.key === "2026-08")
    assert.equal(aug.revenue, 0)
    const oct = run().find((m) => m.key === "2026-10")
    assert.equal(oct.revenue, 200_000)
})

test("profit is revenue minus the expenses dated in the month, first and last day included", () => {
    const dec = run().at(-1)
    assert.equal(dec.expenses, 150_000)
    assert.equal(dec.personal, 0)
    assert.equal(dec.profit, 500_000 - 150_000)
})

test("a month where expenses beat revenue is a loss (below zero)", () => {
    const nov = run().find((m) => m.key === "2026-11")
    assert.equal(nov.revenue, 200_000 + 100_000)
    assert.equal(nov.profit, 300_000 - 700_000)
})

test("taking personal money off subtracts the stipend and personal expenses, as Insights does", () => {
    const personal = { expenses: [{ amountRwf: 30_000, date: "2026-12-05" }], stipends: [] }
    const dec = run({ personal, afterPersonal: true }).at(-1)
    const expected = personalForPeriod("2026-12-01", "2026-12-31", personal.expenses, []).total
    assert.ok(expected > 30_000, "the standard stipend counts too")
    assert.equal(dec.personal, expected)
    assert.equal(dec.profit, 500_000 - 150_000 - expected)
    // and off by default
    assert.equal(run({ personal }).at(-1).profit, 350_000)
})

test("every month matches Insights' Profit card, before and after personal", () => {
    const personal = { expenses: [{ amountRwf: 30_000, date: "2026-11-05" }], stipends: [{ month: "2026-10", amountRwf: 0 }] }
    for (const after of [false, true]) {
        for (const m of run({ personal, afterPersonal: after })) {
            assert.equal(m.profit, insightsProfit(BOOKINGS, EXPENSES, personal, after, d(`${m.key}-15`)), `${m.key} after=${after}`)
        }
    }
})

test("the 31st of a month and a new year don't skip or repeat a month", () => {
    assert.deepEqual(run({ today: d("2026-12-31") }).map((m) => m.key), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"])
    assert.deepEqual(run({ today: d("2027-03-31") }).map((m) => m.key), ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"])
    assert.deepEqual(run({ today: d("2027-01-01") }).map((m) => m.key), ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"])
})

test("no data: six zero months", () => {
    const empty = monthlyProfit({ bookings: [], expenses: [], personal: NO_PERSONAL, afterPersonal: false, today: d("2026-12-19"), houseSlugs: HOUSES })
    assert.equal(empty.length, 6)
    assert.ok(empty.every((m) => m.profit === 0 && m.revenue === 0))
})

test("all-time profit: every confirmed booking minus every expense; pending, cancelled and zero-night stays left out", () => {
    const bookings = [...BOOKINGS, booking("2026-12-05", "2026-12-05", 80_000)]
    assert.deepEqual(allTimeProfit(bookings, EXPENSES), {
        revenue: 500_000 + 200_000 + 400_000 + 300_000,
        expenses: 100_000 + 50_000 + 999_000 + 700_000,
        profit: 1_400_000 - 1_849_000,
    })
    assert.deepEqual(allTimeProfit([], []), { revenue: 0, expenses: 0, profit: 0 })
})

test("all-time profit equals the chart's months added up when everything falls inside them", () => {
    const inWindow = BOOKINGS.filter((b) => b.checkIn >= "2026-07-01" && b.checkOut <= "2027-01-01")
    const spent = EXPENSES.filter((e) => e.date <= "2026-12-31")
    const months = monthlyProfit({ bookings: inWindow, expenses: spent, personal: NO_PERSONAL, afterPersonal: false, today: d("2026-12-19"), houseSlugs: HOUSES })
    const sum = months.reduce((s, m) => s + m.profit, 0)
    assert.ok(Math.abs(allTimeProfit(inWindow, spent).profit - sum) < 1e-6)
})
