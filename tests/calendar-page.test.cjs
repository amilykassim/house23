// The admin Calendar: what it sends (lib/calendar-actions.ts), how its modal
// moves focus (components/admin-modal.tsx) and what its month grid draws
// (components/calendar-month.tsx). Guest names here are invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const a = require("../lib/calendar-actions.ts")
const g = require("../lib/calendar-grid.ts")
const { nextFocusIndex } = require("../components/admin-modal.tsx")
const { CalendarMonth, stayLabel } = require("../components/calendar-month.tsx")

function fakeServer(respond = () => ({})) {
    const sent = []
    const fetcher = async (url, init = {}) => {
        sent.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined, keepalive: init.keepalive })
        const r = respond(url, init) || {}
        if (r.throws) throw new Error("network down")
        return { ok: r.ok ?? true, status: r.status ?? 200, json: async () => r.json ?? {} }
    }
    return { sent, fetcher }
}

// --- Block and unblock: same endpoint and body as the old page ---

test("block: POST /api/blocked-dates {house, dates, action}, resolves to the server's list", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: { dates: ["2026-12-20", "2026-12-21"] } }))
    const dates = await a.postBlockedDates(fetcher, "house-23", ["2026-12-21"], "block")
    assert.deepEqual(sent, [{ url: "/api/blocked-dates", method: "POST", body: { house: "house-23", dates: ["2026-12-21"], action: "block" }, keepalive: undefined }])
    assert.deepEqual(dates, ["2026-12-20", "2026-12-21"])
})

test("unblock sends action unblock", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: { dates: [] } }))
    await a.postBlockedDates(fetcher, "house-22", ["2026-12-21"], "unblock")
    assert.equal(sent[0].body.action, "unblock")
    assert.equal(sent[0].body.house, "house-22")
})

test("a refused block rejects instead of wiping the house's blocked nights", async () => {
    const { fetcher } = fakeServer(() => ({ ok: false, status: 500, json: { error: "x" } }))
    await assert.rejects(a.postBlockedDates(fetcher, "house-23", ["2026-12-21"], "block"))
})

test("blocking the same nights twice sends the same request twice (the server keeps one copy)", async () => {
    const { sent, fetcher } = fakeServer(() => ({ json: { dates: ["2026-12-21"] } }))
    await a.postBlockedDates(fetcher, "house-23", ["2026-12-21"], "block")
    await a.postBlockedDates(fetcher, "house-23", ["2026-12-21"], "block")
    assert.deepEqual(sent[0].body, sent[1].body)
})

// --- Unblock from Coming up, with Undo ---

function undoHarness({ respond, press }) {
    const log = []
    const { sent, fetcher } = fakeServer(respond)
    let pending
    const undoable = (o) => {
        log.push(`toast:${o.title}`)
        pending = o
    }
    a.unblockWithUndo({
        house: "house-23",
        nights: ["2026-12-24", "2026-12-25"],
        title: "Unblocked 2 nights",
        description: "Thu 24 Dec → Fri 25 Dec · House 23",
        fetcher,
        undoable,
        remove: () => log.push("remove"),
        putBack: () => log.push("putBack"),
        apply: (d) => log.push(`apply:${d.join(",")}`),
        failed: () => log.push("failed"),
    })
    if (press === "undo") pending.undo()
    else pending.send()
    return { log, sent }
}

test("unblock with undo: the nights leave at once and nothing is sent before the toast runs out", () => {
    const { log, sent } = undoHarness({ press: "undo" })
    assert.deepEqual(log, ["remove", "toast:Unblocked 2 nights", "putBack"])
    assert.deepEqual(sent, [])
})

test("unblock with undo: when the toast runs out the request goes, with keepalive, and the server's list is applied", async () => {
    const { log, sent } = undoHarness({ respond: () => ({ json: { dates: ["2026-12-31"] } }) })
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(sent.map((s) => [s.url, s.body.action, s.body.dates.join(","), s.keepalive]), [["/api/blocked-dates", "unblock", "2026-12-24,2026-12-25", true]])
    assert.deepEqual(log, ["remove", "toast:Unblocked 2 nights", "apply:2026-12-31"])
})

test("unblock with undo: a failed request puts the nights back and says so", async () => {
    const { log } = undoHarness({ respond: () => ({ ok: false, status: 500 }) })
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(log, ["remove", "toast:Unblocked 2 nights", "putBack", "failed"])
})

test("unblock with undo: a network error is handled the same way", async () => {
    const { log } = undoHarness({ respond: () => ({ throws: true }) })
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(log.slice(-2), ["putBack", "failed"])
})

// --- Sync and reads ---

test("sync reads blocked nights and Airbnb per house from the same endpoints as before", async () => {
    const { sent, fetcher } = fakeServer((url) =>
        url.startsWith("/api/airbnb-sync") ? { json: { dates: ["2026-12-18"], events: [{ start: "2026-12-18", end: "2026-12-19", summary: "Reserved" }] } } : { json: { dates: ["2026-12-01"] } }
    )
    assert.deepEqual(await a.readBlockedDates(fetcher, "house-23"), ["2026-12-01"])
    const airbnb = await a.readAirbnb(fetcher, "house-23")
    assert.equal(airbnb.events[0].summary, "Reserved")
    assert.deepEqual(sent.map((s) => s.url), ["/api/blocked-dates?house=house-23", "/api/airbnb-sync?house=house-23"])
})

test("an Airbnb read that fails rejects, so the page keeps what it showed", async () => {
    const { fetcher } = fakeServer(() => ({ ok: false, status: 502, json: { error: "Airbnb down" } }))
    await assert.rejects(a.readAirbnb(fetcher, "house-23"))
})

test("a house with no Airbnb link reads as no events", async () => {
    const { fetcher } = fakeServer(() => ({ json: { dates: [], events: [], message: "No Airbnb iCal URL configured for this house" } }))
    assert.deepEqual(await a.readAirbnb(fetcher, "house-22"), { dates: [], events: [] })
})

test("reads: the list, an empty list (the 'nothing has read' warning), or null when unreadable", async () => {
    let s = fakeServer(() => ({ json: { reads: [{ at: "2026-12-19T09:04:00Z", userAgent: "Airbnb" }] } }))
    assert.equal((await a.readFeedReads(s.fetcher, "house-23"))[0].userAgent, "Airbnb")
    assert.equal(s.sent[0].url, "/api/calendar/house-23/reads")
    s = fakeServer(() => ({ json: { reads: [] } }))
    assert.deepEqual(await a.readFeedReads(s.fetcher, "house-23"), [])
    s = fakeServer(() => ({ throws: true }))
    assert.equal(await a.readFeedReads(s.fetcher, "house-23"), null)
})

test("the export link is the house's /ical feed, and the page never fetches it (a fetch counts as a read)", () => {
    assert.equal(a.exportUrl("https://example.com", "house-23"), "https://example.com/api/calendar/house-23/ical")
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!/fetch\([^)]*ical/.test(page))
})

test("the Calendar shows one house at a time: House 23 first, no Both houses option", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("useState<string>(HOUSES[0])"))
    assert.ok(page.includes("options={houses.map((h) => ({ id: h.slug, label: h.name }))}"))
    assert.ok(!page.includes("Both houses"))
})

test("a double booking in the house not on screen still warns, and clicking it switches house", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("doubleBookings(allStays)"))
    assert.ok(/const showStay = \(stay: CalendarStay\) => \{\s*if \(stay\.house !== view\) pickView\(stay\.house\)/.test(page))
})

test("a stay closed on Airbnb offers to record it as a booking: the form opens on the Calendar, dates filled in", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("Record this booking"))
    assert.ok(page.includes("onRecord={() => selected && openNewBooking(selected.house, selected.checkIn, selected.checkOut)}"))
    assert.ok(page.includes("onRecord={() => openNewBooking(closedOpen.house, closedOpen.checkIn, closedOpen.checkOut)}"))
    assert.ok(!page.includes("addBookingHref"), "no link away to Add booking")
    assert.ok(!page.includes("/admin/add"))
})

test("clicking an open night opens the New booking form in a modal, that night to the next filled in", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("onAddBooking={(day) => openNewBooking(view, day)}"))
    assert.ok(page.includes("checkOut: string | null = checkIn ? nextDay(checkIn) : null"))
    // Wider screens: the modal. Phones: a bottom sheet, like the picked stay
    assert.ok(page.includes('<AdminModal open={!narrow && !!adding} onClose={() => setAdding(null)} labelledBy="new-booking" title={addTitle(adding)} width="max-w-[440px]" animated>'))
    assert.ok(page.includes('<AdminSheet open={narrow && !!adding} onClose={() => setAdding(null)} label="New booking" title={addTitle(lastAdding.current)}>'))
    assert.ok(page.includes("{adding && addForm(adding)}"))
    assert.ok(page.includes('{lastAdding.current && <div className="-mx-4">{addForm(lastAdding.current)}</div>}'))
    assert.ok(page.includes("takenOf={(h) => takenForNew[h] ?? new Set()}"))
    // A night can start a booking unless the server would refuse it
    assert.ok(page.includes("const bookable = !both && !takenForNew[view].has(day)"))
    assert.ok(page.includes("takenForNewBooking({ house: h, bookings, blocked: blockedOf[h], today: todayKey })"))
    // The saved booking joins the list at once and its blocked nights are read again
    assert.ok(/const bookingAdded = \(booking: Booking\) => \{\s*setBookings\(\(prev\) => \[booking, \.\.\.prev\.filter\(\(b\) => b\.id !== booking\.id\)\]\)\s*setSelectedId\(booking\.id\)\s*void loadBlocked\(\)/.test(page))
})

test("a link with ?add=1 or a house and dates opens the form once; the address is cleaned so a reload doesn't reopen it", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("const prefill = readBookingPrefill(search, HOUSES)"))
    assert.ok(page.includes('const asked = new URLSearchParams(search).has("add")'))
    assert.ok(page.includes("if (!prefill && !asked) return"))
    assert.ok(page.includes('window.history.replaceState(null, "", window.location.pathname)'))
})

test("no help text under the legend or in the Airbnb box; the footer only shows for a message", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!page.includes("Click a stay to see it"))
    assert.ok(!page.includes("Airbnb reservations are imported"))
    assert.ok(page.includes("{message && ("))
    assert.ok(!page.includes("Click open nights to block them"))
})

test("Coming up: a stay going on today says 'Currently hosting'; blocked nights keep 'Now'", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes('{row.now && row.kind === "stay" ? "Currently hosting" : whenText(row.start, today)}'))
    assert.equal(g.whenText("2026-12-18", "2026-12-19"), "Now")
    assert.equal(g.whenText("2026-12-20", "2026-12-19"), "Tomorrow")
})

test("the Stays / Block dates switch and block mode are gone; Coming up still unblocks", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!page.includes("calendar-mode-thumb"))
    assert.ok(!page.includes("Block dates"))
    assert.ok(!page.includes("blockMode"))
    assert.ok(!page.includes("postBlockedDates"))
    assert.ok(page.includes("onUnblock={unblockRow}"))
    assert.ok(page.includes("unblockWithUndo({"))
})

test("layout: Coming up sits below both columns; the floating house switch is as wide as the side column", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const side = page.indexOf('className="m-rise flex-[1_1_340px]')
    const coming = page.indexOf("<ComingUp ")
    assert.ok(side > 0 && coming > side, "Coming up comes after the side column")
    assert.equal(page.split("<ComingUp ").length - 1, 1)
    assert.ok(page.includes('className="pointer-events-auto w-full max-w-[340px] rounded-full')) 
    assert.ok(page.includes('itemClassName="flex-1 px-4 sm:px-[18px] whitespace-nowrap"'))
})

test("phones: a tapped stay opens in a bottom sheet with the same panel; the side column keeps it on wider screens", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes('<div className="hidden md:block">{stayPanel(false)}</div>'))
    assert.ok(page.includes('<AdminSheet open={narrow && sheetOpen && !!selected && !resolving} onClose={() => setSheetOpen(false)} label="Selected stay">'))
    assert.ok(page.includes("{stayPanel(true)}"))
    assert.equal(page.split("<StayPanel").length - 1, 1, "one StayPanel, shared by both places")
    // A stay with a card to decide on opens that card, not the sheet
    assert.ok(/else if \(attention\.has\(stay\.id\)\) setResolving\(\{ kind: "closed", stayId: stay\.id \}\)\s*\/\/[^\n]*\n\s*else setSheetOpen\(true\)/.test(page))
    // Opening the booking or resolving closes the sheet first
    assert.equal(page.match(/setSheetOpen\(false\)\n\s*(if \(selected\) openBooking|pickStay\(selected\))/g).length, 2)
})

test("the stay panel: 'Edit booking' and no 'empty nights after' line", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes("Edit booking"))
    assert.ok(!page.includes("Change dates"))
    assert.ok(!page.includes("empty night"))
    assert.ok(!page.includes("Same-day changeover"))
    assert.ok(!page.includes("shares dates only"))
})

test("the stay panel offers no 'Record this booking' on Airbnb's booking-window stretch", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes('{stay.kind === "closed" && !pastBookingWindow(stay, today) && ('))
})

test("admin pages hide scrollbars; the public site keeps its own", () => {
    const css = require("fs").readFileSync(require("path").join(__dirname, "../app/globals.css"), "utf8")
    assert.ok(/html:has\(\.admin-motion\),\s*\.admin-motion,\s*\.admin-motion \* \{\s*scrollbar-width: none;/.test(css))
    assert.ok(/html:has\(\.admin-motion\)::-webkit-scrollbar,\s*\.admin-motion::-webkit-scrollbar,\s*\.admin-motion \*::-webkit-scrollbar \{\s*display: none;/.test(css))
    assert.ok(/html \{\s*scroll-behavior: smooth;\s*scrollbar-width: thin;/.test(css), "the site-wide rule is unchanged")
})

test("phones: Coming up sits between the month and Airbnb sync; wider screens keep it below both columns", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes('<div className="flex flex-wrap gap-6 items-start max-md:contents">'))
    assert.ok(page.includes('className="m-rise flex-[999_1_640px] min-w-0 flex flex-col gap-6 max-md:order-1 max-md:basis-auto"'))
    assert.ok(page.includes('<div className="max-md:order-2">'))
    assert.ok(page.includes('className="m-rise flex-[1_1_340px] min-w-0 flex flex-col gap-6 max-md:order-3 max-md:basis-auto"'))
})

test("phones: the stacked columns hug their cards, so no empty gap is left under Airbnb sync; desktop widths unchanged", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const cols = [...page.matchAll(/className="m-rise (flex-\[[^\]]+\])[^"]*"/g)].map((m) => m[0])
    assert.equal(cols.length, 2)
    for (const c of cols) assert.ok(c.includes(" max-md:basis-auto"), c)
    assert.ok(cols[0].includes("flex-[999_1_640px]") && cols[1].includes("flex-[1_1_340px]"), "desktop flex sizes kept")
})

test("one house switch, always floating under the top bar, on every screen; the page starts below it", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(page.includes('<div className="fixed z-40 top-[84px] left-0 right-0 flex justify-center px-4 pointer-events-none">'))
    assert.ok(page.includes('<div className="pointer-events-auto w-full max-w-[340px] rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.16)]">'))
    // Only one switch, and no scroll watcher to show or hide it
    assert.equal(page.match(/value=\{view\}\s*onChange=\{pickView\}/g).length, 1)
    for (const gone of ["switchRef", "switchGone", "IntersectionObserver", "AnimatePresence"]) assert.ok(!page.includes(gone), gone)
    // Room at the top so the floating switch covers nothing at rest
    assert.ok(page.includes('<div className="[zoom:0.88] px-4 pt-[80px] pb-14 max-w-[1360px] mx-auto flex flex-col gap-6">'))
})

test("less noise: no page description, no Coming up description; month arrows held to the right", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!page.includes("Website bookings, Airbnb reservations and blocked nights in one place"))
    // No visible "Calendar" title; a heading stays for screen readers
    assert.ok(page.includes('<h1 className="sr-only">Calendar</h1>'))
    assert.equal(page.split("<h1").length - 1, 1)
    assert.ok(!page.includes("From today on · stays, Airbnb reservations and nights you blocked"))
    // Coming up: just its title, no "N stays · N blocked stretches" count
    assert.ok(!page.includes("blocked stretch"))
    assert.ok(!page.includes("stayCount") && !page.includes("blockedCount"))
    assert.ok(page.includes('<div className="px-5 sm:px-6 pt-[18px] pb-3.5 border-b border-[#EBEBEB]">\n                <h3 id="coming-up"'))
    // The month name takes the free width, so Today and the arrows sit at the right end
    assert.ok(/<h2 className="flex-1 min-w-0 truncate[^"]*">\{format\(parseISO\(`\$\{month\}-01`\), "MMMM yyyy"\)\}<\/h2>\s*\{month !== todayKey\.slice\(0, 7\) && \([\s\S]{0,300}Today[\s\S]{0,200}aria-label="Previous month"[\s\S]{0,400}aria-label="Next month"/.test(page))
    // The nights-taken line stays, under the month
    assert.ok(page.includes('<span className="min-h-5 text-sm text-muted-foreground">{loading ? "" : takenText}</span>'))
})

test("the Airbnb sync card has no 'Imported from Airbnb' list", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!page.includes("Imported from Airbnb"))
    assert.ok(!page.includes("eventsOpen"))
    assert.ok(page.includes("Airbnb calendar sync"), "the card itself stays")
})

test("no legend under the month", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(!page.includes("<Legend"))
    assert.ok(!page.includes("function Legend"))
    assert.ok(!page.includes("Confirmed stay"))
    assert.ok(!page.includes("Double-booked night"))
})

// --- Modal focus ---

test("Tab wraps from the last control to the first, Shift+Tab the other way", () => {
    assert.equal(nextFocusIndex(3, 0, false), 1)
    assert.equal(nextFocusIndex(3, 2, false), 0)
    assert.equal(nextFocusIndex(3, 0, true), 2)
    assert.equal(nextFocusIndex(3, -1, false), 0)
    assert.equal(nextFocusIndex(3, -1, true), 2)
    assert.equal(nextFocusIndex(0, -1, false), -1)
})

// --- The month grid ---

const H23 = "house-23"
const H22 = "house-22"
const booking = (id, house, checkIn, checkOut, status = "confirmed", guestName = "Test Guest", guests = 1) => ({ id, house, guestName, guests, checkIn, checkOut, status })

function renderMonth({ stays, both = false, selectedId = null, cell = () => ({ blockedBy: [], clash: 0, taken: false, free: false, bookable: false }) }) {
    const month = "2026-12"
    return renderToStaticMarkup(
        React.createElement(CalendarMonth, {
            month,
            weeks: g.monthWeeks(month),
            today: "2026-12-19",
            stays,
            lanes: g.assignLanes(stays),
            houseOrder: [H23, H22],
            both,
            shortName: (h) => h.replace("house-", ""),
            selectedId,
            clashing: new Set(g.doubleBookings(stays).flatMap((c) => [c.first.id, c.second.id])),
            cell,
            onPickStay: () => {},
            onAddBooking: () => {},
        })
    )
}
const stays = (bookings, airbnb = {}) => g.buildStays({ bookings, airbnb, blocked: {}, houses: [H23, H22] })

test("bar labels: guest and party, pending, Airbnb Reserved and Not available", () => {
    const list = stays([booking("A", H23, "2026-12-03", "2026-12-07", "confirmed", "Aline", 3), booking("B", H23, "2026-12-09", "2026-12-10", "pending", "Bruno")], {
        [H23]: [{ start: "2026-12-12", end: "2026-12-14", summary: "Reserved" }, { start: "2026-12-15", end: "2026-12-16", summary: "Airbnb (Not available)" }],
    })
    assert.deepEqual(list.map(stayLabel), ["Aline + 2", "Bruno · Pending", "Airbnb · Reserved", "Airbnb · Not available"])
})

test("Both houses: each bar starts with its house; both houses are black, in one-house view too", () => {
    const list = stays([booking("A", H23, "2026-12-03", "2026-12-05", "confirmed", "Aline"), booking("B", H22, "2026-12-03", "2026-12-05", "confirmed", "Bruno")])
    const bothHtml = renderMonth({ stays: list, both: true }).replace(/\s/g, "")
    assert.ok(bothHtml.includes("23·Aline"))
    assert.ok(bothHtml.includes("22·Bruno"))
    assert.equal(bothHtml.match(/background:#222222/g).length, 2)
    assert.ok(!/#1F6FCC|#C2410C|#8A6A55/.test(bothHtml))
    const oneHtml = renderMonth({ stays: list.filter((s) => s.house === H22) }).replace(/\s/g, "")
    assert.ok(oneHtml.includes(">Bruno<"))
    assert.ok(oneHtml.includes("background:#222222"))
    assert.ok(!/#C2410C|#8A6A55/.test(oneHtml))
})

test("a pending bar is white with a dashed outline", () => {
    const html = renderMonth({ stays: stays([booking("P", H23, "2026-12-09", "2026-12-11", "pending", "Bruno")]) })
    assert.ok(/background:#FFFFFF;color:#222222;border:2px dashed #222222/.test(html))
})

test("a stay past the month's end says where it continues to", () => {
    const html = renderMonth({ stays: stays([booking("A", H23, "2026-12-28", "2027-01-02", "confirmed", "Aline")]) })
    assert.ok(html.includes("Aline → Jan 2"))
})

test("double-booked stays carry the ! badge and say so to screen readers", () => {
    const html = renderMonth({ stays: stays([booking("A", H23, "2026-12-28", "2027-01-02", "confirmed", "Aline"), booking("B", H23, "2026-12-30", "2027-01-01", "pending", "Bruno")]) })
    assert.equal((html.match(/overlaps another stay/g) || []).length, 2)
    assert.equal((html.match(/>!</g) || []).length, 2)
})

test("overlapping stays make their week taller", () => {
    const html = renderMonth({ stays: stays([booking("A", H23, "2026-12-28", "2027-01-02"), booking("B", H23, "2026-12-29", "2027-01-01"), booking("C", H23, "2026-12-30", "2026-12-31")]) })
    assert.ok(html.includes("height:124px"))
})

test("the selected stay has the brick-red ring; bars are never faded", () => {
    const list = stays([booking("A", H23, "2026-12-03", "2026-12-05")])
    const html = renderMonth({ stays: list, selectedId: "A" })
    assert.ok(html.includes("0 0 0 5px #B8473F"))
    assert.ok(!html.includes("opacity:0.3"))
    assert.ok(!html.includes("pointer-events:none"))
})

test("cells: today circled, past crossed out, hand blocks striped with Blocked, clashes say N stays", () => {
    const cell = (day) => ({
        blockedBy: day === "2026-12-22" ? ["23"] : [],
        clash: day === "2026-12-30" ? 2 : 0,
        taken: day < "2026-12-19",
        free: false,
        bookable: false,
    })
    const html = renderMonth({ stays: [], cell })
    assert.ok(/bg-\[#B8473F\][^>]*>19</.test(html))
    assert.ok(/line-through[^>]*>18</.test(html))
    assert.ok(html.includes("repeating-linear-gradient"))
    assert.ok(html.includes(">Blocked<"))
    assert.ok(html.includes(">2 stays<"))
    assert.ok(!html.includes("selected to"))
    assert.ok(!html.includes("2px solid"))
})

test("an open night is a button that adds a booking; a taken night is not clickable", () => {
    const cell = (day) => ({ blockedBy: [], clash: 0, taken: false, free: false, bookable: day === "2026-12-23" })
    const html = renderMonth({ stays: [], cell })
    const tag = (label) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))[0]
    const open = tag("Wed Dec 23, add a booking")
    assert.ok(!/ disabled=""/.test(open))
    assert.ok(open.includes('title="Add a booking"'))
    assert.ok(open.includes("cursor-pointer"))
    const shut = tag("Thu Dec 24")
    assert.ok(/ disabled=""/.test(shut))
    assert.ok(shut.includes("cursor-default"))
    assert.equal((html.match(/add a booking/g) || []).length, 1)
})

test("clicking an open night hands that night to onAddBooking", () => {
    const { CalendarMonth } = require("../components/calendar-month.tsx")
    const seen = []
    // Walk the rendered element tree (no DOM): find the day cell's button and press it
    const tree = CalendarMonth({
        month: "2026-12", weeks: g.monthWeeks("2026-12"), today: "2026-12-19", stays: [], lanes: new Map(), houseOrder: [H23, H22], both: false,
        shortName: (h) => h, selectedId: null, clashing: new Set(),
        cell: (day) => ({ blockedBy: [], clash: 0, taken: false, free: false, bookable: day === "2026-12-23" }),
        onPickStay: () => {}, onAddBooking: (day) => seen.push(day),
    })
    const cells = []
    const walk = (node) => {
        if (!node || typeof node !== "object") return
        if (Array.isArray(node)) return node.forEach(walk)
        if (node.props && node.props.day && node.props.onPick) cells.push(node)
        walk(node.props && node.props.children)
    }
    walk(tree)
    const dec23 = cells.find((c) => c.props.day === "2026-12-23")
    const button = dec23.type(dec23.props)
    assert.equal(button.type, "button")
    assert.equal(button.props.disabled, false)
    button.props.onClick()
    assert.deepEqual(seen, ["2026-12-23"])
})

// A free night's cell is green: the cell holding a given day number, and whether it is
const dayCell = (html, n) => html.split("<button").find((b) => new RegExp(`>${n}</span>`).test(b) && b.includes("rounded-xl")) || ""
const GREEN = "background:#E3F3EA;border:1.5px solid #3E9B6A"
const isGreen = (html, n) => dayCell(html, n).includes(GREEN)

test("Both houses: a hand block reads '23 blocked'; a night free in both is green", () => {
    const cell = (day) => ({ blockedBy: day === "2026-12-22" ? ["23"] : [], clash: 0, taken: false, free: day === "2026-12-23", bookable: false })
    const html = renderMonth({ stays: [], both: true, cell })
    assert.ok(html.includes(">23 blocked<"))
    assert.ok(isGreen(html, 23))
    assert.ok(html.includes("Wed Dec 23, both free"))
    assert.ok(!isGreen(html, 22))
    assert.ok(!html.includes("repeating-linear-gradient"))
})

test("a past night is crossed out only when taken; a free night's cell is green, past or not", () => {
    const cell = (day) => ({ blockedBy: [], clash: 0, taken: day === "2026-12-10", free: day === "2026-12-16" || day === "2026-12-24", bookable: false })
    const html = renderMonth({ stays: [], cell })
    assert.ok(/line-through[^>]*>10</.test(html))
    assert.ok(!/line-through[^>]*>16</.test(html))
    // A past night neither taken nor free (a pending booking's) is not crossed out and not green
    assert.ok(!/line-through[^>]*>17</.test(html))
    assert.equal(html.split(GREEN).length - 1, 2)
    assert.ok(isGreen(html, 16) && isGreen(html, 24))
    assert.ok(!isGreen(html, 17) && !isGreen(html, 10))
    // Taken past days and open days keep their old fills
    assert.ok(dayCell(html, 10).includes("background:#F7F7F7;border:1px solid #E4E4E4"))
    assert.ok(dayCell(html, 17).includes("background:#F7F7F7;border:1px solid #E4E4E4"))
    assert.ok(dayCell(html, 25).includes("background:#FFFFFF;border:1px solid #E4E4E4"))
    assert.ok(html.includes("Wed Dec 16, free"))
    assert.ok(!html.includes("Thu Dec 17, free"))
    // No dot and no words
    assert.ok(!html.includes("data-free"))
    assert.ok(!/>(Both )?[Ff]ree</.test(html))
})

test("a free night's day number is dark green and bold, never crossed out; the same on phones and desktop", () => {
    const cell = (day) => ({ blockedBy: [], clash: 0, taken: false, free: day === "2026-12-16", bookable: false })
    const num = dayCell(renderMonth({ stays: [], cell }), 16).match(/<span class="([^"]*)" style="([^"]*)">16<\/span>/)
    assert.ok(num)
    const classes = num[1].split(/\s+/)
    assert.ok(classes.includes("font-bold"))
    assert.ok(!classes.includes("line-through") && !classes.some((c) => c.includes("hidden")))
    assert.ok(num[2].includes("color:#145C37"))
})

test("a cramped week (stacked bars) still shows free nights green", () => {
    const list = stays([booking("A", H23, "2026-12-28", "2027-01-02"), booking("B", H23, "2026-12-29", "2027-01-01")])
    const cell = (day) => ({ blockedBy: [], clash: 0, taken: false, free: day === "2026-12-27" || day === "2026-12-03", bookable: false })
    const html = renderMonth({ stays: list, cell })
    assert.ok(isGreen(html, 27) && isGreen(html, 3))
})

test("a free night you can book: green fill, and clicking it adds a booking; a free today keeps its circle", () => {
    const cell = (day) => ({ blockedBy: [], clash: 0, taken: false, free: day === "2026-12-23" || day === "2026-12-19", bookable: day === "2026-12-23" || day === "2026-12-19" })
    const html = renderMonth({ stays: [], cell })
    assert.ok(dayCell(html, 23).includes("background:#E3F3EA;border:1.5px solid #3E9B6A"))
    assert.ok(html.includes("Wed Dec 23, free, add a booking"))
    assert.ok(/bg-\[#B8473F\][^>]*>19</.test(html))
    assert.ok(html.includes("Sat Dec 19, today, free, add a booking"))
})

test("control: Blocked stays a desktop-only note with its old look", () => {
    const cell = (day) => ({ blockedBy: day === "2026-12-22" ? ["23"] : [], clash: 0, taken: true, free: false, bookable: false })
    const html = renderMonth({ stays: [], cell })
    // Compared by what a desktop shows: hidden on phones; bold, small, bottom-left from sm up
    const note = html.match(/<span class="([^"]*)">Blocked</)[1].split(/\s+/)
    for (const c of ["hidden", "sm:block", "absolute", "right-1", "truncate", "text-xs", "font-bold", "text-foreground"]) assert.ok(note.includes(c), c)
    assert.ok(note.includes("bottom-2") || note.includes("sm:bottom-2"))
    assert.ok(note.includes("left-3") || note.includes("sm:left-3"))
    assert.ok(!html.includes("#E3F3EA"))
})

test("open nights show no price", () => {
    const html = renderMonth({ stays: [] })
    assert.ok(!/RWF/.test(html))
})

test("a booking merged with Airbnb shows the house mark and says so; a Not available bar that needs a look gets the amber ring", () => {
    const list = g.buildStays({
        bookings: [booking("A", H23, "2026-12-19", "2026-12-26", "confirmed", "Aline")],
        airbnb: { [H23]: [{ start: "2026-12-19", end: "2026-12-26", summary: "Reserved" }], [H22]: [{ start: "2026-12-27", end: "2026-12-30", summary: "Airbnb (Not available)" }] },
        blocked: {},
        houses: [H23, H22],
        links: { [H23]: { "2026-12-19:2026-12-26": "A" } },
    })
    const month = "2026-12"
    const html = renderToStaticMarkup(
        React.createElement(CalendarMonth, {
            month, weeks: g.monthWeeks(month), today: "2026-12-19", stays: list, lanes: g.assignLanes(list), houseOrder: [H23, H22], both: true,
            shortName: (h) => h.replace("house-", ""), selectedId: null, clashing: new Set(),
            attention: new Set(["airbnb:house-22:2026-12-27:2026-12-30"]),
            cell: () => ({ blockedBy: [], clash: 0, taken: false, free: false, bookable: false }),
            onPickStay: () => {}, onAddBooking: () => {},
        })
    )
    assert.ok(html.includes("merged with an Airbnb reservation"))
    assert.ok(!html.includes("Airbnb · Reserved"))
    assert.ok(html.includes("closed on Airbnb but not recorded here"))
    assert.ok(html.includes("0 0 0 4px #E0A35A"))
})
