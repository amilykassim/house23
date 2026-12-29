// The Expenses page can move on to future weeks, months and years. Expenses
// themselves still can't be dated in the future from its forms.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const report = require("../lib/expense-report.ts")
const { stipendForMonth, personalForPeriod } = require("../lib/personal.ts")
const { houses } = require("../lib/houses.ts")

const src = fs.readFileSync(path.join(__dirname, "../app/admin/expenses/page.tsx"), "utf8")
const page = () => renderToStaticMarkup(React.createElement(require("../app/admin/expenses/page.tsx").default))
const button = (html, label) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))[0]
const off = (tag) => /\sdisabled(=|\s|>)/.test(tag)

test("on the current month the next arrow works", () => {
    assert.equal(off(button(page(), "Next month")), false)
})

test("control: the back arrow is still off with nothing older to show", () => {
    assert.equal(off(button(page(), "Previous month")), true)
})

test("control: the forms still refuse a future date", () => {
    assert.ok(src.includes("disabled: key > today"))
    assert.ok(src.includes("value.date <= today"))
    assert.ok(src.includes("max={today}"))
})

test("control: a future month reports only what is dated in it, and December is untouched", () => {
    const [h] = houses
    const expenses = [{ id: "EX-a", house: h.slug, category: "Rent", amountRwf: 900, date: "2026-12-31", note: "", createdAt: "2026-12-31" }]
    const bookings = [{ id: "B-1", house: h.slug, checkIn: "2026-12-30", checkOut: "2027-01-03", total: 0, totalRwf: 400_000, status: "confirmed", createdAt: "2026-12-01" }]
    const december = report.monthSpan("2026-12")
    const january = report.shiftSpan(december, 1)
    assert.deepEqual(january, { kind: "month", start: "2027-01-01", end: "2027-01-31" })
    const next = report.spanReport(expenses, bookings, january, "all")
    assert.equal(next.total, 0)
    assert.equal(next.lines.length, 0)
    assert.equal(next.nights, 2)
    assert.equal(Math.round(next.revenue), 200_000)
    assert.equal(next.previousTotal, 900)
    assert.equal(report.spanReport(expenses, bookings, report.shiftSpan(january, -1), "all").total, 900)
})

test("control: a stipend changed for a future month leaves this month alone", () => {
    const changed = [{ month: "2027-01", amountRwf: 0 }]
    assert.equal(stipendForMonth("2027-01", changed), 0)
    assert.equal(stipendForMonth("2026-12", changed), stipendForMonth("2026-12", []))
    assert.deepEqual(personalForPeriod("2026-12-01", "2026-12-31", [], changed), personalForPeriod("2026-12-01", "2026-12-31", [], []))
})
