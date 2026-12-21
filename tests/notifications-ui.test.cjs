// The notification bell in the back office header (components/admin-notifications.tsx),
// and the Calendar opening what a notification points at. Read from the source,
// like the other shell and Calendar tests.
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")

const bell = () => read("components/admin-notifications.tsx")
const layout = () => read("app/admin/layout.tsx")
const calendar = () => read("app/admin/calendar/page.tsx")

test("header: one bell, on phones and desktop; the website link stays, shown from lg up", () => {
    const src = layout()
    assert.equal(src.split("<NotificationBell />").length - 1, 1)
    // The pill row and the desktop nav are as they were
    assert.ok(src.includes('className="md:hidden -mx-4 px-4 flex-1 min-w-0 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"'))
    assert.ok(src.includes('<nav className="hidden md:flex items-center gap-1">'))
    assert.ok(src.includes('className="hidden lg:inline text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"'))
    assert.ok(src.includes('<div className="flex h-16 items-center justify-between">'))
})

test("bell: no timer, so an open tab doesn't keep the database awake; reads on page change and tab return", () => {
    const src = bell()
    for (const timer of ["setInterval", "usePolling", "setTimeout"]) assert.ok(!src.includes(timer), timer)
    assert.ok(src.includes("}, [pathname, load])"))
    assert.ok(src.includes('document.addEventListener("visibilitychange", onVisible)'))
})

test("bell: a red count badge, 9+ past nine, and a label that says how many", () => {
    const src = bell()
    assert.ok(src.includes("bg-[#E31C25] text-white text-[11px] font-bold"))
    assert.ok(src.includes('export const badgeText = (unread: number) => (unread > 9 ? "9+" : String(unread))'))
    assert.ok(src.includes("aria-label={unread > 0 ? `Notifications, ${unread} unread` : \"Notifications\"}"))
})

test("bell: a dropdown on a computer, the admin bottom sheet on a phone, sent to the page body", () => {
    const src = bell()
    assert.ok(src.includes("{narrow ? ("))
    assert.ok(src.includes('<AdminSheet open={open} onClose={() => setOpen(false)} label="Notifications" title="Notifications">'))
    assert.ok(src.includes("document.body"))
    assert.ok(src.includes('role="dialog"'))
    // Main button look is black, red is kept for the badge and the clash icon
    assert.ok(src.includes("bg-[#222222] text-white text-[13px] font-semibold"))
    assert.ok(!src.includes("bg-primary"))
})

test("Calendar: opens a booking or a house from the address or the bell, reading bookings afresh first", () => {
    const src = calendar()
    assert.ok(src.includes("const t = readCalendarTarget(search, HOUSES)"))
    assert.ok(src.includes("window.addEventListener(CALENDAR_TARGET_EVENT, onTarget)"))
    assert.ok(src.includes("return () => window.removeEventListener(CALENDAR_TARGET_EVENT, onTarget)"))
    const take = src.slice(src.indexOf("const take = async"), src.indexOf("void take(window.location.search)"))
    assert.ok(take.indexOf("forgetBookings()") < take.indexOf("setTarget(t.booking)"))
    // Picked like a tap, once the calendars are in
    assert.ok(src.includes("if (!target || loading) return"))
    assert.ok(src.includes("showStay(stay)\n        pickStay(stay)"))
    // The New booking form's own links still open the form, as before
    assert.ok(src.includes("const prefill = readBookingPrefill(search, HOUSES)"))
})
