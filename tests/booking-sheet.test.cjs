// components/booking-sheet.tsx: the Calendar's booking as a quiet receipt, and
// Edit booking as grouped rows (guest, stay, price, note) saved in one go.
// Also the inline calendar it uses and the hook's saveEdit. Guest details are
// invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { BookingSheet, BookingButtons, SetByAirbnb } = require("../components/booking-sheet.tsx")
const { BookingDetails } = require("../components/booking-details.tsx")
const { useBookingActions } = require("../components/booking-details.tsx")
const { rangeCells } = require("../components/date-range-picker.tsx")

const base = {
    id: "VS-TEST1",
    house: "house-23",
    houseName: "House 23",
    guestName: "Test Guest",
    guestEmail: "guest@example.com",
    guestPhone: "+250 700 000 000",
    checkIn: "2099-03-10",
    checkOut: "2099-03-14",
    nights: 4,
    guests: 2,
    pricePerNight: 51,
    cleaningFee: 0,
    serviceFee: 0,
    total: 214,
    totalRwf: 314_000,
    source: "website",
    momoTransactionId: "MOMO-TEST-1",
    specialRequests: "A late arrival",
    note: "Pays the rest on arrival",
    status: "confirmed",
    createdAt: "2099-01-02T09:30:00.000Z",
}
const past = { checkIn: "2020-03-10", checkOut: "2020-03-14" }

const noop = () => {}
const state = (over = {}) => ({
    updatingStatus: null,
    deletingBooking: null,
    editingDates: null,
    setEditingDates: noop,
    datesDraft: { checkIn: base.checkIn, checkOut: base.checkOut, amount: "314000", guests: "2" },
    setDatesDraft: noop,
    takenForMove: null,
    handleStatusChange: noop,
    openDatesForm: noop,
    handleDelete: noop,
    savingEdit: false,
    saveEdit: noop,
    ...over,
})
const render = (booking, over) => renderToStaticMarkup(React.createElement(BookingSheet, { booking, actions: state(over) }))
const editing = (booking, over = {}) => render(booking, { editingDates: booking.id, ...over })
// The text of the buttons, in order
const buttons = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim()).filter(Boolean)

// --- The receipt ---

test("receipt: the stay, the guest, what was paid, the note, and one main button", () => {
    const html = render(base)
    for (const text of [
        "House 23 · Mar 10 → Mar 14 · 4 nights",
        "Confirmed",
        "Check-in</span><span",
        "Tue, Mar 10 · 2:00 PM",
        "Sat, Mar 14 · 11:00 AM",
        "+250 700 000 000",
        "guest@example.com",
        "Total paid",
        "314,000 RWF",
        "≈ $214",
        "MoMo: MOMO-TEST-1",
        "A late arrival",
        "Pays the rest on arrival",
        "VS-TEST1 · booked Jan 2, 2099",
    ]) {
        assert.ok(html.includes(text), `missing ${text}`)
    }
    assert.deepEqual(buttons(html), ["Edit booking", "Cancel booking", "Delete"])
    // No pop-up is open, and nothing is drawn for one on the server
    assert.ok(!html.includes("alertdialog"))
})

test("receipt: the buttons follow the booking's status and whether it is over", () => {
    assert.deepEqual(buttons(render({ ...base, status: "pending" })), ["Accept booking", "Edit booking", "Reject", "Delete"])
    assert.deepEqual(buttons(render({ ...base, status: "cancelled" })), ["Edit booking", "Confirm it again", "Delete"])
    // Over: no cancelling, rejecting or confirming again (as before), but it can still be edited and deleted
    assert.deepEqual(buttons(render({ ...base, ...past })), ["Edit booking", "Delete"])
    assert.deepEqual(buttons(render({ ...base, ...past, status: "pending" })), ["Edit booking", "Delete"])
    assert.deepEqual(buttons(render({ ...base, ...past, status: "cancelled" })), ["Edit booking", "Delete"])
    // Accepting shows it is under way
    assert.ok(buttons(render({ ...base, status: "pending" }, { updatingStatus: base.id })).includes("Accepting..."))
})

test("receipt: what is missing is left out or said plainly", () => {
    const html = render({ ...base, guestEmail: "", guestPhone: "", momoTransactionId: "", specialRequests: "", note: "", cleaningFee: 0 })
    assert.ok(!html.includes(">Email<"))
    assert.ok(html.includes("None given"))
    for (const gone of ["MoMo:", "Guest&#x27;s request", "only you see it", "cleaning"]) assert.ok(!html.includes(gone), gone)
    // An added-by-hand price shows in francs, with its cleaning
    const manual = render({ ...base, source: "manual", cleaningFee: 10 })
    assert.ok(/ × 4 nights \+ [\d,]+ RWF cleaning/.test(manual))
})

test("receipt: the main buttons are black, Delete is a quiet link", () => {
    const html = render(base)
    assert.ok(/<button type="button" class="w-full min-h-12 rounded-xl bg-foreground text-background[^"]*">Edit booking/.test(html))
    assert.ok(/class="min-h-11 px-1 text-\[13px\] font-semibold underline underline-offset-4 text-primary">Delete/.test(html))
})

// --- Edit booking ---

test("edit: grouped rows with today's values; Save waits for a change", () => {
    const html = editing(base)
    for (const caption of [">Guest<", ">Stay<", ">Price<", ">Note · only you see it<"]) assert.ok(html.includes(caption), caption)
    assert.ok(html.includes("House 23 · VS-TEST1"))
    assert.ok(/<span class="w-\[84px\][^"]*">Name<\/span><input[^>]*value="Test Guest"/.test(html))
    assert.ok(/<span class="w-\[84px\][^"]*">Phone<\/span><input[^>]*type="tel"[^>]*value="\+250 700 000 000"/.test(html))
    assert.ok(/<span class="w-\[84px\][^"]*">Email<\/span><input[^>]*type="email"[^>]*value="guest@example.com"/.test(html))
    assert.ok(html.includes("Mar 10 → Mar 14"))
    assert.ok(/aria-label="Total paid, RWF"[^>]*value="314000"|value="314000"[^>]*aria-label="Total paid, RWF"/.test(html))
    assert.ok(html.includes("Set price · 4 nights × 75,000 = 300,000"))
    assert.ok(html.includes(">Pays the rest on arrival</textarea>"))
    assert.ok(html.includes("New dates move the booking on the calendar. No email goes to the guest."))
    // Every field is 16px, so an iPhone doesn't zoom in
    for (const input of html.match(/<(input|textarea)[^>]*>/g)) assert.ok(input.includes("text-[16px]"), input)
    assert.ok(/<button type="submit" disabled=""[^>]*>Save changes/.test(html))
    assert.deepEqual(buttons(html).slice(-2), ["Cancel", "Save changes"])
    // The calendar starts folded away
    assert.ok(html.includes('aria-expanded="false"'))
})

test("edit: a changed total or guest count lets Save go; half-picked dates or no total hold it", () => {
    const enabled = (over) => !/<button type="submit" disabled=""/.test(editing(base, { datesDraft: { ...state().datesDraft, ...over } }))
    assert.equal(enabled({}), false)
    assert.equal(enabled({ amount: "300000" }), true)
    assert.equal(enabled({ guests: "3" }), true)
    assert.equal(enabled({ checkOut: "2099-03-15" }), true)
    assert.equal(enabled({ checkOut: null }), false)
    assert.equal(enabled({ amount: "" }), false)
    // Saving shows it
    assert.ok(editing(base, { savingEdit: true }).includes("Saving..."))
})

test("edit: free nights stay free in the set price", () => {
    assert.ok(editing({ ...base, freeNights: 1 }).includes("Set price · 3 nights × 75,000 = 225,000"))
})

test("edit: a cancelled booking changes only its guest and note", () => {
    const html = editing({ ...base, status: "cancelled" })
    assert.ok(html.includes(">Guest<") && html.includes(">Note · only you see it<"))
    for (const gone of [">Stay<", ">Price<", "Set price", "New dates move"]) assert.ok(!html.includes(gone), gone)
    assert.ok(html.includes("No email goes to the guest."))
})

test("edit: a pending booking doesn't say the calendar moves", () => {
    const html = editing({ ...base, status: "pending" })
    assert.ok(html.includes(">Stay<"))
    assert.ok(!html.includes("New dates move"))
})

// --- The inline calendar ---

test("rangeCells: taken nights are crossed out; a check-out may land on one if the nights before are free", () => {
    const taken = new Set(["2099-03-12", "2099-03-20"])
    const month = new Date(2099, 2, 1)
    const at = (cells, key) => cells.find((c) => c && c.key === key)
    const asStart = rangeCells(month, taken, "start", null)
    assert.deepEqual([at(asStart, "2099-03-12").disabled, at(asStart, "2099-03-12").struck], [true, true])
    assert.equal(at(asStart, "2099-03-11").disabled, false)
    // Picking the check-out from the 10th: the 12th may be the check-out, the 13th runs over it
    const asEnd = rangeCells(month, taken, "end", "2099-03-10")
    assert.deepEqual([at(asEnd, "2099-03-12").disabled, at(asEnd, "2099-03-12").struck], [false, false])
    assert.deepEqual([at(asEnd, "2099-03-13").disabled, at(asEnd, "2099-03-13").struck], [true, false])
    // Monday-first, like every calendar in the back office
    assert.equal(rangeCells(month, undefined, "start", null).filter((c) => c === null).length, (new Date(2099, 2, 1).getDay() + 6) % 7)
})

test("the dates row opens the back office's own calendar, not a new one", () => {
    const src = fs.readFileSync(path.join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    assert.ok(src.includes('import { RangeCalendar } from "@/components/date-range-picker"'))
    const picker = fs.readFileSync(path.join(__dirname, "../components/date-range-picker.tsx"), "utf8")
    const inline = picker.slice(picker.indexOf("export function RangeCalendar("))
    assert.ok(inline.includes("<CalendarPanel"), "RangeCalendar draws the shared CalendarPanel")
})

// --- Pop-ups and motion ---

test("pop-ups go on the body, above the sheet, and take Escape and Tab before it", () => {
    const src = fs.readFileSync(path.join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    const dialog = src.slice(src.indexOf("export function ConfirmDialog("))
    assert.ok(dialog.includes("createPortal("))
    assert.ok(dialog.includes("document.body"))
    assert.ok(dialog.includes('window.addEventListener("keydown", onKey, true)'))
    assert.ok(dialog.includes("e.stopPropagation()"))
    assert.ok(dialog.includes("fixed inset-0 z-[60]"))
    assert.ok(dialog.includes('role="alertdialog"'))
    // They fade the backdrop's colour and scale the card in and out, and keep still for Reduce Motion
    assert.ok(dialog.includes('animate={{ backgroundColor: "rgba(0, 0, 0, 0.45)" }}'))
    assert.ok(dialog.includes("initial={still ? false : { opacity: 0, scale: 0.94, y: 8 }}"))
    assert.ok(dialog.includes("exit={still ?"))
    // Black buttons, never red
    assert.ok(!/bg-(red|primary|\[#B42318\])/.test(src))
    // Each one asks first: cancel, reject, confirm again, delete
    for (const title of ["Cancel this booking?", "Reject this booking?", "Confirm this booking again?", "Delete this booking for good?"]) {
        assert.ok(src.includes(title), title)
    }
})

test("switching between the receipt and Edit rises in, staggered; the first opening doesn't", () => {
    const src = fs.readFileSync(path.join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    assert.ok(src.includes("initial={on && !still ? { opacity: 0, y: 14 } : false}"))
    assert.ok(src.includes("if (shownFirst.current !== editing) switched.current = true"))
    assert.equal((src.match(/delay=\{0\.05\}/g) || []).length, 2)
    assert.equal((src.match(/delay=\{0\.1\}/g) || []).length, 2)
    // A first render plays nothing
    assert.ok(!render(base).includes("opacity:0"))
})

// --- saveEdit: what it sends ---

function hookWith({ list = [base] } = {}) {
    const calls = { set: [], changed: [] }
    let actions
    let current = list
    const setBookings = (update) => {
        current = typeof update === "function" ? update(current) : update
        calls.set.push(current)
    }
    function Probe() {
        actions = useBookingActions(list, setBookings, { onChanged: (id) => calls.changed.push(id) })
        return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    return { actions, calls }
}
function fakeFetch(respond) {
    const sent = []
    global.fetch = async (url, init = {}) => {
        sent.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined })
        const r = respond(url, init)
        if (r === "throw") throw new Error("offline")
        const { ok = true, status = 200, json = {} } = r || {}
        return { ok, status, json: async () => json }
    }
    return sent
}
const details = { guestName: "New Name", guestPhone: "+250 700 000 111", guestEmail: "", note: "Gate code given" }

test("saveEdit: one PATCH with the guest's details and note; the stay only when it changed", async () => {
    let sent = fakeFetch(() => ({ json: { booking: { ...base, guestName: "New Name" } } }))
    let probe = hookWith()
    assert.equal(await probe.actions.saveEdit(base, details), true)
    assert.deepEqual(sent, [{ url: "/api/bookings", method: "PATCH", body: { id: base.id, ...details } }])
    assert.equal(probe.calls.set.at(-1)[0].guestName, "New Name")
    // The calendar's blocks didn't move, so it isn't re-read
    assert.deepEqual(probe.calls.changed, [])

    const stay = { checkIn: "2099-03-11", checkOut: "2099-03-15", totalRwf: 300000, guests: 3 }
    sent = fakeFetch(() => ({ json: { booking: { ...base, ...stay } } }))
    probe = hookWith()
    assert.equal(await probe.actions.saveEdit(base, { ...details, stay }), true)
    assert.deepEqual(sent[0].body, { id: base.id, ...details, ...stay })
    assert.deepEqual(probe.calls.changed, [base.id])
})

test("saveEdit: a refusal or no connection changes nothing and says false", async () => {
    fakeFetch(() => ({ ok: false, status: 409, json: { error: "Some of the selected dates are not available", unavailableDates: ["2099-03-12"] } }))
    let probe = hookWith()
    assert.equal(await probe.actions.saveEdit(base, details), false)
    assert.deepEqual([probe.calls.set, probe.calls.changed], [[], []])

    fakeFetch(() => "throw")
    probe = hookWith()
    assert.equal(await probe.actions.saveEdit(base, details), false)
    assert.deepEqual([probe.calls.set, probe.calls.changed], [[], []])
})

// --- The same buttons on the Calendar's stay card ---

const cardButtons = (booking, over) =>
    renderToStaticMarkup(React.createElement(BookingButtons, { booking, actions: state(over), onEdit: noop, primary: "CARD-PILL" }))

test("stay card buttons: the receipt's buttons, for every status and past stays, in the card's look", () => {
    for (const b of [
        base,
        { ...base, status: "pending" },
        { ...base, status: "cancelled" },
        { ...base, ...past },
        { ...base, ...past, status: "pending" },
    ]) {
        assert.deepEqual(buttons(cardButtons(b)), buttons(render(b)).filter((t) => t !== "Cancel" && t !== "Save changes"), b.status)
    }
    assert.deepEqual(buttons(cardButtons(base)), ["Edit booking", "Cancel booking", "Delete"])
    assert.deepEqual(buttons(cardButtons({ ...base, status: "pending" })), ["Accept booking", "Edit booking", "Reject", "Delete"])
    // The main button takes the look it is given; the receipt keeps its own
    assert.ok(cardButtons(base).startsWith('<button type="button" class="CARD-PILL">Edit booking'))
    assert.ok(cardButtons({ ...base, status: "pending" }).includes('class="CARD-PILL">Accept booking'))
    assert.ok(!render(base).includes("CARD-PILL"))
    assert.ok(!cardButtons(base).includes("alertdialog"))
})

// --- Edit booking, merged with Airbnb: the dates are Airbnb's ---

const editLinked = (booking, linked, over = {}) =>
    renderToStaticMarkup(React.createElement(BookingSheet, { booking, linked, actions: state({ editingDates: booking.id, ...over }) }))
const otherDraft = { datesDraft: { checkIn: "2099-04-01", checkOut: "2099-04-03", amount: "314000", guests: "2" } }

test("edit, merged with Airbnb: the dates show as set by Airbnb and can't be picked; guests and total still change", () => {
    const html = editLinked(base, true)
    assert.ok(html.includes("Mar 10 → Mar 14"))
    assert.ok(html.includes("Set by Airbnb"))
    assert.ok(!html.includes("aria-expanded"), "no date picker")
    assert.ok(!html.includes("New dates move the booking"))
    assert.ok(html.includes('aria-label="One guest more"'))
    assert.ok(html.includes('aria-label="Total paid, RWF"'))
    // Whatever the draft says, the booking's own dates are used (4 nights for the set price)
    const drifted = editLinked(base, true, otherDraft)
    assert.ok(drifted.includes("Mar 10 → Mar 14"))
    assert.ok(drifted.includes("Set price · 4 nights"))
    assert.ok(!drifted.includes("Apr 1"))
})

test("edit, not merged: unchanged, the dates are picked as before", () => {
    for (const html of [editLinked(base, false), editing(base)]) {
        assert.ok(html.includes('aria-expanded="false"'))
        assert.ok(!html.includes("Set by Airbnb"))
        assert.ok(html.includes("New dates move the booking on the calendar."))
    }
    const drifted = editLinked(base, false, otherDraft)
    assert.ok(drifted.includes("Apr 1 → Apr 3"))
    assert.ok(drifted.includes("Set price · 2 nights"))
})

test("Set by Airbnb: the lock, the words and an Unlink button; nothing pops up until it is pressed", () => {
    const html = renderToStaticMarkup(React.createElement(SetByAirbnb, { onUnlink: noop }))
    assert.ok(html.includes("Set by Airbnb"))
    assert.deepEqual(buttons(html), ["Unlink"])
    assert.ok(!html.includes("alertdialog"))
    // The pop-up asks first with the stay card's words; it closes, then unlinks
    const src = fs.readFileSync(path.join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    const part = src.slice(src.indexOf("export function SetByAirbnb("), src.indexOf("// --- The pop-up that asks first ---"))
    for (const t of ['title="Unlink from Airbnb?"', 'confirm="Unlink"', 'keep="Keep linked"', "<UnlinkWarning />"]) assert.ok(part.includes(t), t)
    assert.ok(/onConfirm=\{\(\) => \{\s*setAsk\(false\)\s*void onUnlink\(\)/.test(part))
})

test("edit, merged with Airbnb: Unlink sits beside the fixed dates", () => {
    const html = editLinked(base, true)
    assert.ok(buttons(html).includes("Unlink"))
    assert.ok(!buttons(editLinked(base, false)).includes("Unlink"))
})

// --- The Bookings page's Change dates ---

const detailsPanel = (booking, linked, over = {}) =>
    renderToStaticMarkup(React.createElement(BookingDetails, { booking, linked, actions: { ...state(over), saveNote: noop, setConfirmDelete: noop, setRejectingBooking: noop, setConfirmingBooking: noop, setSelectedReason: noop, ...over } }))

test("Bookings page, merged: Change total or guests; the dates show as set by Airbnb with Unlink; total and guests stay editable", () => {
    const html = detailsPanel(base, true, { editingDates: base.id, ...otherDraft })
    assert.ok(html.includes("Change total or guests"))
    assert.ok(!html.includes("Change dates, total or guests"))
    assert.ok(html.includes("Set by Airbnb"))
    assert.ok(html.includes("Tue, Mar 10 → Sat, Mar 14"), "the booking's own dates, not the draft's")
    assert.ok(!html.includes("Check-out</"), "no date picker")
    assert.ok(!html.includes("The calendar moves with the booking"))
    assert.ok(html.includes("Total, RWF"))
    assert.ok(html.includes("Guests</span>"))
})

test("Bookings page, not merged: unchanged, the date picker and its words as before", () => {
    for (const html of [detailsPanel(base, false, { editingDates: base.id }), detailsPanel(base, undefined, { editingDates: base.id })]) {
        assert.ok(html.includes("Change dates, total or guests"))
        assert.ok(!html.includes("Set by Airbnb"))
        assert.ok(html.includes("The calendar moves with the booking"))
        assert.ok(html.includes("Check-out"))
    }
})
