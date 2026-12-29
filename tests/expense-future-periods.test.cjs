// The Expenses page can move on to future weeks, months and years, and
// expenses can be dated, edited and copied into them.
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

const personalSrc = fs.readFileSync(path.join(__dirname, "../components/personal-card.tsx"), "utf8")

test("the add form and both edit forms take a future date", () => {
    for (const s of [src, personalSrc]) {
        assert.ok(!/key > today|date <= today|max=\{today\}/.test(s))
    }
})

test("control: the forms still need an amount and a whole date, and start on today", () => {
    for (const s of [src, personalSrc]) assert.ok(s.includes("const valid = amount > 0 && /^\\d{4}-\\d{2}-\\d{2}$/.test(value.date)"))
    assert.ok(src.includes("const [date, setDate] = useState(today)"))
})

test("copy to: three months ahead, this month, and the eleven before as always", () => {
    const months = report.copyTargets("2026-12")
    assert.deepEqual(months.slice(0, 5), ["2027-03", "2027-02", "2027-01", "2026-12", "2026-11"])
    assert.equal(months.at(-1), "2026-01")
    assert.equal(months.length, 15)
})

test("copy from: starts on last month, and never on a future month when an earlier one exists", () => {
    assert.equal(report.copySource(["2027-01", "2026-12", "2026-11"], "2026-12"), "2026-11")
    assert.equal(report.copySource(["2027-01", "2026-12", "2026-09"], "2026-12"), "2026-09")
    assert.equal(report.copySource(["2027-01", "2026-12"], "2026-12"), "2027-01")
    assert.equal(report.copySource(["2026-12"], "2026-12"), "2026-12")
})

test("control: an expense dated ahead leaves the Dashboard's months alone, and counts in all-time profit", () => {
    const { monthlyProfit, allTimeProfit } = require("../lib/monthly-profit.ts")
    const now = [{ amountRwf: 100, date: "2026-12-05" }]
    const ahead = [...now, { amountRwf: 900, date: "2027-01-01" }]
    const run = (expenses) =>
        monthlyProfit({ bookings: [], expenses, personal: { expenses: [], stipends: [] }, afterPersonal: false, today: new Date(2026, 11, 29), houseSlugs: houses.map((h) => h.slug) })
    assert.deepEqual(run(ahead), run(now))
    assert.equal(allTimeProfit([], ahead).expenses, 1000)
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

test("saving a future expense opens its week, month or year; any other save stays put", () => {
    const today = "2026-12-29"
    const december = report.monthSpan("2026-12")
    const january = report.monthSpan("2027-01")
    assert.deepEqual(report.spanAfterSaving(december, "2027-01-01", today), january)
    assert.deepEqual(report.spanAfterSaving(report.monthSpan("2027-03"), "2027-01-15", today), january)
    assert.deepEqual(report.spanAfterSaving(report.spanFor("year", today), "2027-01-01", today), report.spanFor("year", "2027-01-01"))
    assert.deepEqual(report.spanAfterSaving(report.spanFor("week", today), "2027-01-05", today), report.spanFor("week", "2027-01-05"))
    // Same span back: today, a past day, or a future day already on screen
    assert.equal(report.spanAfterSaving(december, today, today), december)
    assert.equal(report.spanAfterSaving(december, "2026-11-10", today), december)
    assert.equal(report.spanAfterSaving(december, "2026-12-31", today), december)
    assert.equal(report.spanAfterSaving(january, today, today), january)
})

test("the add form jumps only after a save that worked", () => {
    const save = src.slice(src.indexOf("const handleSave = async"), src.indexOf("const handleSavePersonal = async"))
    const at = (text) => save.indexOf(text)
    assert.ok(at("spanAfterSaving(span, date, today)") > at("if (!res.ok) throw"))
    assert.ok(at("spanAfterSaving(span, date, today)") < at("} catch"))
})

test("control: a personal expense still always opens its own period", () => {
    const save = src.slice(src.indexOf("const handleSavePersonal = async"))
    assert.ok(save.slice(0, save.indexOf("} catch")).includes("showSpan(spanFor(span.kind, date))"))
})
