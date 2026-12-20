// components/booking-details.tsx: one booking's details and actions, shared by
// the Bookings page and the Calendar's booking modal. It was moved out of the
// Bookings page unchanged; these tests render it next to a frozen copy of the
// page's old markup (tests/fixtures/legacy-booking-details.tsx) and check the
// HTML is the same, then pin what the actions send. Guest details are invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { BookingDetails, NotePanel, useBookingActions } = require("../components/booking-details.tsx")
const { LegacyBookingDetails } = require("./fixtures/legacy-booking-details.tsx")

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
    cleaningFee: 10,
    serviceFee: 0,
    total: 214,
    totalRwf: 314_000,
    source: "website",
    momoTransactionId: "MOMO-TEST-1",
    specialRequests: "A late arrival",
    status: "confirmed",
    createdAt: "2099-01-02T09:30:00.000Z",
}

const noop = () => {}
const state = (over = {}) => ({
    updatingStatus: null,
    deletingBooking: null,
    confirmDelete: null,
    setConfirmDelete: noop,
    rejectingBooking: null,
    setRejectingBooking: noop,
    confirmingBooking: null,
    setConfirmingBooking: noop,
    selectedReason: "dates_unavailable",
    setSelectedReason: noop,
    editingDates: null,
    setEditingDates: noop,
    datesDraft: { checkIn: null, checkOut: null, amount: "" },
    setDatesDraft: noop,
    takenForMove: null,
    savingDates: false,
    handleStatusChange: noop,
    openDatesForm: noop,
    handleDatesSave: noop,
    handleDelete: noop,
    ...over,
})

const bookings = [
    ["confirmed, upcoming", base],
    ["pending, upcoming", { ...base, status: "pending" }],
    ["cancelled, upcoming", { ...base, status: "cancelled" }],
    ["confirmed, checked out", { ...base, checkIn: "2020-03-10", checkOut: "2020-03-14" }],
    ["pending, checked out", { ...base, status: "pending", checkIn: "2020-03-10", checkOut: "2020-03-14" }],
    ["added by hand, no email, cleaning, MoMo or requests", { ...base, source: "manual", guestEmail: "", cleaningFee: 0, momoTransactionId: "", specialRequests: "", guests: 1, nights: 1, checkOut: "2099-03-11" }],
]
const states = [
    ["at rest", {}],
    ["asking to delete", { confirmDelete: base.id }],
    ["deleting", { confirmDelete: base.id, deletingBooking: base.id }],
    ["rejecting", { rejectingBooking: base.id, selectedReason: "dates_unavailable" }],
    ["re-confirming", { confirmingBooking: base.id }],
    ["status being saved", { updatingStatus: base.id }],
    ["changing dates", { editingDates: base.id, datesDraft: { checkIn: "2099-03-10", checkOut: "2099-03-14", amount: "314000" }, takenForMove: { id: base.id, nights: new Set(["2099-03-20"]) } }],
    ["saving dates", { editingDates: base.id, datesDraft: { checkIn: "2099-03-10", checkOut: null, amount: "1" }, savingDates: true }],
    ["another booking's state", { confirmDelete: "OTHER", rejectingBooking: "OTHER", editingDates: "OTHER", updatingStatus: "OTHER" }],
]

for (const [bName, booking] of bookings) {
    for (const [sName, over] of states) {
        test(`same HTML as the old Bookings page: ${bName}, ${sName}`, () => {
            const s = state(over)
            // The third: "Yes, delete" is black like every main button in the back office, not the accent colour
            const before = renderToStaticMarkup(React.createElement(LegacyBookingDetails, { booking, s })).replaceAll(
                "bg-primary text-primary-foreground text-sm font-bold hover:bg-primary/90",
                "bg-foreground text-background text-sm font-bold hover:bg-foreground/85"
            )
            const after = renderToStaticMarkup(React.createElement(BookingDetails, { booking, actions: s }))
            assert.ok(before.length > 200)
            // The one addition since: the note panel ("Add a note" when there is none), placed
            // before the review / status actions. Everything else is unchanged.
            const note = renderToStaticMarkup(React.createElement(NotePanel, { booking, onSave: async () => true }))
            assert.ok(note.includes("Add a note"))
            assert.equal(after.split(note).length - 1, 1, "the note panel shows once")
            // The second: a stay whose checkout has passed can have its dates, total and guests
            // changed too (cancelled ones still can't), so its "Change dates" link shows
            let rest = after.replace(note, "")
            const changeDates = /<button type="button" aria-expanded="(true|false)" class="self-start min-h-11 -mb-2 text-sm font-semibold text-foreground underline underline-offset-4">Change dates, total or guests<\/button>/
            if (bName.endsWith("checked out")) {
                assert.ok(!changeDates.test(before), "the old page hid it once checked out")
                assert.equal(rest.split(changeDates).length - 2, 1, "shown once")
                rest = rest.replace(changeDates, "")
            }
            assert.equal(rest, before)
        })
    }
}

test("Change dates, total or guests: on past stays too, never on cancelled ones", () => {
    const html = (b) => renderToStaticMarkup(React.createElement(BookingDetails, { booking: b, actions: state() }))
    const past = { ...base, checkIn: "2020-03-10", checkOut: "2020-03-14" }
    assert.ok(html(past).includes("Change dates, total or guests"), "confirmed, checked out")
    assert.ok(html({ ...past, status: "pending" }).includes("Change dates, total or guests"), "pending, checked out")
    assert.ok(html({ ...past, source: "manual" }).includes("Change dates, total or guests"), "added by hand, checked out")
    assert.ok(html(base).includes("Change dates, total or guests"), "upcoming, as before")
    assert.ok(!html({ ...past, status: "cancelled" }).includes("Change dates, total or guests"), "cancelled, checked out")
    assert.ok(!html({ ...base, status: "cancelled" }).includes("Change dates, total or guests"), "cancelled, upcoming")
})

test("the markup shows what the page showed: guest, stay, payment, actions", () => {
    const html = renderToStaticMarkup(React.createElement(BookingDetails, { booking: { ...base, status: "pending" }, actions: state() }))
    for (const text of ["Test Guest", "guest@example.com", "4 nights · VS-TEST1", "314,000 RWF", "Accept Booking", "Reject Booking", "Change dates", "Special requests: </span>A late arrival"]) {
        assert.ok(html.includes(text), `missing ${text}`)
    }
})

// --- The actions: what they send, and who hears about it ---

// Renders a component that calls the hook once and hands back its actions.
// Calls made after the render (fetch, setBookings, callbacks) still run;
// the hook's own state can't change outside a render, which is fine here.
function hookWith({ list = [base], onChanged, onDeleted } = {}) {
    const calls = { set: [], changed: [], deleted: [] }
    let actions
    let current = list
    const setBookings = (update) => {
        current = typeof update === "function" ? update(current) : update
        calls.set.push(current)
    }
    function Probe() {
        actions = useBookingActions(list, setBookings, {
            onChanged: onChanged === false ? undefined : (id) => calls.changed.push(id),
            onDeleted: onDeleted === false ? undefined : (id) => calls.deleted.push(id),
        })
        return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    return { actions, calls }
}

function fakeFetch(respond) {
    const sent = []
    global.fetch = async (url, init = {}) => {
        sent.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined })
        const { ok = true, status = 200, json = {} } = respond(url, init) || {}
        return { ok, status, json: async () => json }
    }
    return sent
}

test("status change: PATCH with the reason, the list updates, the page hears about it", async () => {
    const sent = fakeFetch(() => ({ json: { success: true } }))
    const { actions, calls } = hookWith()
    await actions.handleStatusChange(base.id, "cancelled", "dates_unavailable")
    assert.deepEqual(sent, [{ url: "/api/bookings", method: "PATCH", body: { id: base.id, status: "cancelled", rejectionReason: "dates_unavailable" } }])
    assert.equal(calls.set.at(-1)[0].status, "cancelled")
    assert.deepEqual(calls.changed, [base.id])
})

test("status change refused by the server: nothing changes and nobody hears", async () => {
    fakeFetch(() => ({ ok: false, status: 500 }))
    const { actions, calls } = hookWith()
    await actions.handleStatusChange(base.id, "confirmed")
    assert.deepEqual(calls.set, [])
    assert.deepEqual(calls.changed, [])
})

test("status change works without an onChanged (the Bookings page passes none)", async () => {
    fakeFetch(() => ({ json: { success: true } }))
    const { actions, calls } = hookWith({ onChanged: false })
    await actions.handleStatusChange(base.id, "confirmed")
    assert.equal(calls.set.at(-1)[0].status, "confirmed")
})

test("delete: DELETE by id, the booking leaves the list, onDeleted and onChanged run", async () => {
    const sent = fakeFetch(() => ({}))
    const { actions, calls } = hookWith({ list: [base, { ...base, id: "VS-TEST2" }] })
    await actions.handleDelete(base.id)
    assert.deepEqual(sent.map((s) => [s.url, s.method]), [[`/api/bookings?id=${base.id}`, "DELETE"]])
    assert.deepEqual(calls.set.at(-1).map((b) => b.id), ["VS-TEST2"])
    assert.deepEqual(calls.deleted, [base.id])
    assert.deepEqual(calls.changed, [base.id])
})

test("delete refused: the booking stays and nobody hears", async () => {
    fakeFetch(() => ({ ok: false, status: 500 }))
    const { actions, calls } = hookWith()
    await actions.handleDelete(base.id)
    assert.deepEqual(calls.set, [])
    assert.deepEqual(calls.deleted, [])
    assert.deepEqual(calls.changed, [])
})

test("save dates: PATCH, the booking takes the server's version, onChanged runs; a refusal changes nothing", async () => {
    const moved = { ...base, checkIn: "2099-03-11", checkOut: "2099-03-15" }
    let sent = fakeFetch(() => ({ json: { booking: moved } }))
    let probe = hookWith()
    await probe.actions.handleDatesSave(base)
    assert.equal(sent[0].method, "PATCH")
    assert.equal(sent[0].body.id, base.id)
    assert.equal(probe.calls.set.at(-1)[0].checkIn, "2099-03-11")
    assert.deepEqual(probe.calls.changed, [base.id])

    sent = fakeFetch(() => ({ ok: false, status: 409, json: { error: "Taken", unavailableDates: ["2099-03-12"] } }))
    probe = hookWith()
    await probe.actions.handleDatesSave(base)
    assert.deepEqual(probe.calls.set, [])
    assert.deepEqual(probe.calls.changed, [])
})

test("save: guests go only when the field has a value; empty leaves the count as it is", async () => {
    const sent = fakeFetch(() => ({ json: { booking: base } }))
    const probe = hookWith()
    await probe.actions.handleDatesSave(base)
    assert.ok(!("guests" in sent[0].body), "an empty field sends no guests")
    const src = require("fs").readFileSync(require("path").join(__dirname, "../components/booking-details.tsx"), "utf8")
    assert.ok(src.includes('guests: datesDraft.guests === "" ? undefined : Number(datesDraft.guests)'))
    assert.ok(src.includes("guests: String(booking.guests)"), "the form opens with the booking's count")
})

test("the form has a Guests field, 1 to 20, and says the total and guests stay unless changed", () => {
    const html = renderToStaticMarkup(React.createElement(BookingDetails, { booking: base, actions: state({ editingDates: base.id, datesDraft: { checkIn: "2099-03-10", checkOut: "2099-03-14", amount: "314000", guests: "3" } }) }))
    assert.ok(/<span[^>]*>Guests<\/span><input type="number" required="" min="1" max="20" step="1" inputMode="numeric"[^>]*value="3"/.test(html))
    assert.ok(html.includes("Change dates, total or guests"))
    assert.ok(html.includes("The total and guests stay as they are unless you change them. No email is sent to the guest."))
    assert.ok(html.includes("Save changes"))
})

test("opening the dates form reads the house's blocked nights", async () => {
    const sent = fakeFetch(() => ({ json: { dates: [] } }))
    const { actions } = hookWith()
    actions.openDatesForm(base)
    assert.deepEqual(sent.map((s) => s.url), ["/api/blocked-dates?house=house-23"])
})

// --- The host's note ---

test("note panel: 'Add a note' without one; the note and 'Edit note' with one", () => {
    const none = renderToStaticMarkup(React.createElement(NotePanel, { booking: base, onSave: async () => true }))
    assert.ok(none.includes(">Add a note<"))
    assert.ok(!none.includes(">Note<"))
    const withNote = renderToStaticMarkup(React.createElement(NotePanel, { booking: { ...base, note: "Pays the rest on arrival" }, onSave: async () => true }))
    assert.ok(withNote.includes(">Note<"))
    assert.ok(withNote.includes("Pays the rest on arrival"))
    assert.ok(withNote.includes(">Edit note<"))
    assert.ok(!withNote.includes(">Add a note<"))
    // The booking details show it too
    const details = renderToStaticMarkup(React.createElement(BookingDetails, { booking: { ...base, note: "Pays the rest on arrival" }, actions: state() }))
    assert.ok(details.includes("Pays the rest on arrival"))
})

test("save note: PATCH {id, note} and nothing else; the list takes the server's note; onChanged does not run (no nights move)", async () => {
    const sent = fakeFetch(() => ({ json: { booking: { ...base, note: "Late arrival, 23:00" } } }))
    const { actions, calls } = hookWith()
    const ok = await actions.saveNote(base, "Late arrival, 23:00")
    assert.equal(ok, true)
    assert.deepEqual(sent, [{ url: "/api/bookings", method: "PATCH", body: { id: base.id, note: "Late arrival, 23:00" } }])
    assert.equal(calls.set.length, 1)
    assert.equal(calls.set[0][0].note, "Late arrival, 23:00")
    assert.equal(calls.set[0][0].status, base.status)
    assert.deepEqual(calls.changed, [])
})

test("save note refused or network down: resolves false, the list is untouched", async () => {
    fakeFetch(() => ({ ok: false, status: 400, json: { error: "The note can be at most 2000 characters" } }))
    const refused = hookWith()
    assert.equal(await refused.actions.saveNote(base, "x"), false)
    assert.deepEqual(refused.calls.set, [])
    global.fetch = async () => {
        throw new Error("network down")
    }
    const down = hookWith()
    assert.equal(await down.actions.saveNote(base, "x"), false)
    assert.deepEqual(down.calls.set, [])
})
