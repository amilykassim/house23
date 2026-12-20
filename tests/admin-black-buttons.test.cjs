// Main buttons in the back office are black (the foreground colour), never
// the site's pink accent, nor red: the Calendar's "Resolve" inside the red
// double-booking box is black too (the box itself stays red).
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")

const ROOT = path.join(__dirname, "..")
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8")
const ADMIN = [
    "app/admin/bookings/page.tsx",
    "app/admin/emails/page.tsx",
    "app/admin/expenses/page.tsx",
    "app/admin/calendar/page.tsx",
    "components/admin-booking-review.tsx",
    "components/booking-details.tsx",
    "components/add-booking-form.tsx",
    "components/airbnb-guest-form.tsx",
    "components/airbnb-clash-card.tsx",
]

test("no admin button is filled with the accent colour", () => {
    for (const f of ADMIN) assert.ok(!/\bbg-primary\b(?!\/)/.test(read(f)), f)
})

test("each button that was the accent colour is black, by its label", () => {
    const black = "bg-foreground text-background"
    // The opening tag of the button or link whose text is `label` (on a line of its own)
    const near = (f, label) => {
        const src = read(f)
        const m = new RegExp(`\\n\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).exec(src)
        assert.ok(m, `${f}: ${label}`)
        const start = Math.max(src.lastIndexOf("<button", m.index), src.lastIndexOf("<Link", m.index), src.lastIndexOf("<a ", m.index))
        return src.slice(start, src.indexOf(">", src.indexOf("className=", start)))
    }
    assert.ok(near("app/admin/bookings/page.tsx", "Add a booking").includes(black))
    assert.ok(near("app/admin/emails/page.tsx", "Yes, send").includes(black))
    assert.ok(near("app/admin/expenses/page.tsx", "Add an expense").includes(black))
    const expenses = read("app/admin/expenses/page.tsx")
    for (const label of ['"Save personal expense" : "Save expense"', "{chosen.length > 0"]) {
        const button = expenses.slice(expenses.lastIndexOf("<button", expenses.indexOf(label)), expenses.indexOf(label))
        assert.ok(button.includes(black), label)
    }
    assert.ok(near("components/admin-booking-review.tsx", "Confirm Rejection").includes(black))
    assert.ok(read("components/booking-details.tsx").includes(`const DELETE_YES = "min-h-11 px-4 rounded-full ${black}`))
    // The stay card's one main button (Accept booking or Edit booking) is black
    assert.ok(read("app/admin/calendar/page.tsx").includes('primary={`w-full min-h-11 ${bare ? "text-base" : "text-sm"} rounded-full ' + black + " "), "stay card main button")
})

test("Resolve, in the double-booking warning, is black; the warning box stays red", () => {
    const page = read("app/admin/calendar/page.tsx")
    assert.ok(/onClick=\{onResolve\} className="[^"]*bg-foreground text-background[^"]*hover:bg-foreground\/85"/.test(page))
    assert.ok(!page.includes("bg-[#A1261A]"), "no red button left")
    assert.ok(page.includes('border border-[#F3C4BE] bg-[#FFF0EE]'), "the warning box keeps its red")
    assert.ok(page.includes("Double-booked: {plural(clash.nights"))
})
