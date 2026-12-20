// The Calendar's polish: the house switch's thumb (components/segmented-control.tsx),
// the animated modal (components/admin-modal.tsx), the compact booking modal
// (components/booking-details.tsx) and pull to refresh (components/pull-to-refresh.tsx).
// Guest details are invented.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { SegmentedControl } = require("../components/segmented-control.tsx")
const { AdminModal, MODAL_BACKDROP_CLEAR, MODAL_BACKDROP_DIM, MODAL_ENTER_FROM, MODAL_EXIT_TO } = require("../components/admin-modal.tsx")
const { BookingDetails, NotePanel } = require("../components/booking-details.tsx")
const { pullDistance, releaseRefreshes, canStartPull, PullIndicator, PULL_TRIGGER, PULL_MAX, PULL_HOLD } = require("../components/pull-to-refresh.tsx")

const h = React.createElement

// --- House switch ---

const OPTIONS = [
    { id: "house-23", label: "House 23" },
    { id: "house-22", label: "House 22" },
]
const switchHtml = (value) => renderToStaticMarkup(h(SegmentedControl, { options: OPTIONS, value, onChange: () => {} }))

test("switch: before it measures (the server render) the thumb sits inside the chosen button", () => {
    const html = switchHtml("house-22")
    assert.ok(html.includes('aria-pressed="false"'))
    assert.match(html, /aria-pressed="true"[^>]*><span class="absolute inset-0 rounded-full bg-card shadow-\[0_1px_3px_rgba\(0,0,0,0.18\)\]"><\/span><span class="relative">House 22<\/span>/)
    assert.equal(html.split("bg-card").length - 1, 1, "one thumb")
})

test("switch: nothing chosen, no thumb", () => {
    assert.ok(!switchHtml(null).includes("bg-card"))
})

test("switch: the slide no longer uses a screen-measured layout animation", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../components/segmented-control.tsx"), "utf8")
    assert.ok(!src.includes("layoutId="))
    assert.ok(src.includes("offsetLeft"))
})

// --- Animated modal ---

const modal = (props) => renderToStaticMarkup(h(AdminModal, { open: true, onClose: () => {}, labelledBy: "m", title: "New booking", ...props }, h("p", null, "inside")))

test("animated modal: closed renders nothing, like the plain one", () => {
    assert.equal(modal({ open: false, animated: true }), "")
    assert.equal(modal({ open: false }), "")
})

test("animated modal: same dialog, title, close button and content as the plain one", () => {
    const html = modal({ animated: true, footer: h("button", null, "Done") })
    for (const part of ['role="dialog"', 'aria-modal="true"', 'aria-labelledby="m"', 'aria-label="Close"', '<h2 id="m"', "New booking", "<p>inside</p>", "Done"]) {
        assert.ok(html.includes(part), part)
    }
})

test("animated modal: fades the backdrop colour and rises in from a little below, smaller", () => {
    assert.equal(MODAL_BACKDROP_CLEAR, "rgba(0, 0, 0, 0)")
    assert.equal(MODAL_BACKDROP_DIM, "rgba(0, 0, 0, 0.5)")
    assert.deepEqual(MODAL_ENTER_FROM, { opacity: 0, y: 18, scale: 0.97 })
    assert.deepEqual(MODAL_EXIT_TO, { opacity: 0, y: 10, scale: 0.98 })
    // The plain modal's static dim is not drawn under the animated one
    assert.ok(!modal({ animated: true }).includes("bg-black/50"))
    assert.ok(modal({}).includes("bg-black/50"))
})

// --- Compact booking modal ---

const booking = {
    id: "VS-TEST1",
    house: "house-23",
    houseName: "House 23",
    guestName: "Test Guest",
    guestEmail: "guest@example.com",
    guestPhone: "+250 700 000 000",
    guests: 2,
    checkIn: "2099-03-10",
    checkOut: "2099-03-14",
    nights: 4,
    pricePerNight: 50,
    cleaningFee: 0,
    total: 200,
    totalRwf: 314000,
    status: "confirmed",
    source: "manual",
    createdAt: "2099-01-01T10:00:00.000Z",
    momoTransactionId: "",
    specialRequests: "",
    note: "",
}
const actions = (over = {}) => ({
    updatingStatus: null,
    deletingBooking: null,
    confirmDelete: null,
    setConfirmDelete: () => {},
    rejectingBooking: null,
    setRejectingBooking: () => {},
    confirmingBooking: null,
    setConfirmingBooking: () => {},
    selectedReason: "dates_unavailable",
    setSelectedReason: () => {},
    editingDates: null,
    setEditingDates: () => {},
    datesDraft: { checkIn: null, checkOut: null, amount: "", guests: "" },
    setDatesDraft: () => {},
    takenForMove: null,
    savingDates: false,
    handleStatusChange: () => {},
    openDatesForm: () => {},
    handleDatesSave: () => {},
    handleDelete: () => {},
    saveNote: async () => true,
    ...over,
})
const details = (compact, over, b = booking) => renderToStaticMarkup(h(BookingDetails, { booking: b, actions: actions(over), compact }))

test("compact details: Guest and Stay side by side, Payment across, smaller panels", () => {
    const html = details(true)
    assert.ok(html.includes("grid grid-cols-2 gap-2"))
    assert.equal(html.split("rounded-xl bg-[#F7F7F7] p-3 flex flex-col gap-1 text-[13px]").length - 1, 3)
    assert.ok(html.includes("col-span-2"))
    assert.ok(!html.includes("sm:grid-cols-3"))
})

test("compact details: same content and actions as the full size", () => {
    const strip = (s) => s.replace(/ class="[^"]*"/g, "")
    for (const over of [{}, { editingDates: booking.id, datesDraft: { checkIn: "2099-03-10", checkOut: "2099-03-14", amount: "314000", guests: "2" } }, { confirmDelete: booking.id }]) {
        assert.equal(strip(details(true, over)), strip(details(false, over)))
    }
    for (const b of [{ ...booking, status: "pending" }, { ...booking, note: "Late arrival" }, { ...booking, checkIn: "2020-03-10", checkOut: "2020-03-14" }]) {
        assert.equal(strip(details(true, {}, b)), strip(details(false, {}, b)))
    }
})

test("compact details: the change-dates form uses the small date cards", () => {
    const html = details(true, { editingDates: booking.id, datesDraft: { checkIn: "2099-03-10", checkOut: "2099-03-14", amount: "314000", guests: "2" } })
    assert.ok(html.includes("py-2 rounded-xl border"))
    assert.ok(!html.includes("border-2"))
})

test("full-size details (Bookings page) keep the three columns and big date cards", () => {
    const html = details(false, { editingDates: booking.id, datesDraft: { checkIn: "2099-03-10", checkOut: "2099-03-14", amount: "314000", guests: "2" } })
    assert.ok(html.includes("grid grid-cols-1 sm:grid-cols-3 gap-3"))
    assert.ok(html.includes("border-2"))
    assert.ok(!html.includes("PANEL_COMPACT") && !html.includes("col-span-2"))
})

test("note panel: compact only changes its size", () => {
    const b = { ...booking, note: "Late arrival" }
    const small = renderToStaticMarkup(h(NotePanel, { booking: b, onSave: async () => true, compact: true }))
    const big = renderToStaticMarkup(h(NotePanel, { booking: b, onSave: async () => true }))
    assert.ok(small.includes("p-3 flex flex-col gap-1 text-[13px]"))
    assert.ok(big.includes("p-4 flex flex-col gap-1.5 text-sm"))
    assert.equal(small.replace(/ class="[^"]*"/g, ""), big.replace(/ class="[^"]*"/g, ""))
})

// --- Pull to refresh ---

test("pull: the badge moves half the finger's distance, then eases off, never past the max", () => {
    assert.equal(pullDistance(-30), 0)
    assert.equal(pullDistance(0), 0)
    assert.equal(pullDistance(40), 20)
    assert.equal(pullDistance(128), PULL_TRIGGER)
    assert.ok(pullDistance(200) > PULL_TRIGGER && pullDistance(200) < 100)
    assert.equal(pullDistance(5000), PULL_MAX)
})

test("pull: letting go refreshes only past the trigger", () => {
    assert.equal(releaseRefreshes(PULL_TRIGGER - 1), false)
    assert.equal(releaseRefreshes(PULL_TRIGGER), true)
    // About 13 cm of finger travel on a phone is needed: a stray touch doesn't refresh
    assert.equal(releaseRefreshes(pullDistance(100)), false)
})

test("pull: only from the very top, never under a modal or sheet, never twice at once", () => {
    assert.equal(canStartPull(0, "", false), true)
    assert.equal(canStartPull(1, "", false), false)
    assert.equal(canStartPull(0, "hidden", false), false)
    assert.equal(canStartPull(0, "", true), false)
})

test("pull badge: hidden at rest, a live 'Refreshing' status while it runs", () => {
    const rest = renderToStaticMarkup(h(PullIndicator, { pull: 0, refreshing: false }))
    assert.ok(rest.includes("opacity:0"))
    assert.ok(rest.includes('aria-hidden="true"'))
    const busy = renderToStaticMarkup(h(PullIndicator, { pull: PULL_HOLD, refreshing: true }))
    assert.ok(busy.includes('role="status"'))
    assert.ok(busy.includes("Refreshing"))
    assert.ok(busy.includes("animate-spin"))
})

test("calendar page: pull to refresh reads bookings afresh and every calendar; both modals animate; the booking modal is compact", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(/usePullToRefresh\(\(\) => \{\s*forgetBookings\(\)/.test(page))
    for (const load of ["loadBookings<Booking>().then(setBookings", "loadBlocked(),", "loadAirbnb(),", "loadReads(),", "loadLinks(),"]) assert.ok(page.includes(load), load)
    assert.ok(page.includes("<PullIndicator pull={pull} refreshing={refreshing} />"))
    assert.ok(page.includes('width="max-w-[440px]"\n                animated'))
    // The booking is the quiet receipt with Edit booking (components/booking-sheet.tsx)
    assert.ok(page.includes("<BookingSheet key={modal.id} booking={modal} actions={actions} linked={linkedToAirbnb(modal)} onUnlink={() => unlink(modal.house, modal.id)} />"))
})

// --- The side panel next to the calendar (StayPanel), compact ---

test("side panel: compact layout; every label and action is still there", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const panel = page.slice(page.indexOf("function StayPanel("))
    // Option B: 48px avatar beside a 20px name, badges under it, one dates card (components/stay-summary.tsx)
    // A size up in the phone sheet (bare), where the page's zoom makes it small
    assert.ok(panel.includes('${bare ? "w-14 h-14 text-xl" : "w-12 h-12 text-lg"} rounded-full text-white'))
    assert.ok(panel.includes('${bare ? "text-[24px]" : "text-[20px]"} font-bold'))
    assert.ok(panel.includes("<StayDatesCard"))
    for (const gone of ["w-[76px]", "text-2xl", "shadow-[0_4px_18px", "p-[22px]"]) assert.ok(!panel.includes(gone), gone)
    // 48px only on the main button, shaped like Save booking (tests/stay-summary.test.cjs)
    assert.equal(panel.split("min-h-12").length - 1, 2)
    // Same content
    for (const text of [
        "text-muted-foreground`}>{houseName(stay.house)}</div>",
        '{dayLabel(stay.checkIn)} – {dayLabel(stay.checkOut)} · {plural(nights, "night")}',
        "<StayBadges headline={headline} now={now} status={status} large={bare} />",
        "<AirbnbLinkedRow onUnlink={() => setAskUnlink(true)} large={bare} />",
        "Double-booked: {plural(clash.nights, \"night\")}",
        "Resolve",
        'checkIn={fullDay(stay.checkIn)}',
        'checkOut={fullDay(stay.checkOut)}',
        'nights={plural(nights, "night")}',
        "CHECK_IN_TIME",
        "CHECKOUT_TIME",
        "{formatRwf(booking.totalRwf)}",
        "≈ {formatUsd(booking.total)}",
        "Paid through Airbnb",
        "Loading…",
        "{booking.note}",
        "Record this booking",
        "Edit booking",
        "Manage on Airbnb",
        "No stays to show yet.",
    ]) {
        assert.ok(panel.includes(text), text)
    }
    // Same actions and conditions
    for (const code of ["onClick={() => onOpen(false)}", "onEdit={() => onOpen(true)}", "onClick={onResolve}", "onUnlink={() => setAskUnlink(true)}", "onClick={onRecord}", "<BookingButtons", "{canResolve && (", 'stay.kind === "closed" && !pastBookingWindow(stay, today)']) {
        assert.ok(panel.includes(code), code)
    }
})

test("calendar: a booking opens as a modal on wider screens and a bottom sheet on phones, same content", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    assert.ok(/<AdminModal\s+open=\{!narrow && !!modal\}\s+onClose=\{closeBooking\}\s+labelledBy="booking-modal"/.test(page))
    assert.ok(page.includes("<BookingSheet key={modal.id} booking={modal} actions={actions} linked={linkedToAirbnb(modal)} onUnlink={() => unlink(modal.house, modal.id)} />"))
    assert.ok(page.includes('<AdminSheet open={narrow && !!modal} onClose={closeBooking} label="Booking" title={bookingTitle(lastModal.current)}>'))
    assert.ok(/<BookingSheet\s+key=\{lastModal\.current\.id\}\s+booking=\{lastModal\.current\}\s+actions=\{actions\}\s+linked=\{linkedToAirbnb\(lastModal\.current\)\}/.test(page))
    assert.equal(page.split("<BookingSheet").length - 1, 2, "the same BookingSheet in both")
    // The old details panel and its Done button are gone from the Calendar (the Bookings page keeps BookingDetails)
    assert.ok(!page.includes("<BookingDetails"))
    assert.ok(!/onClick=\{closeBooking\}[^>]*>\s*Done/.test(page))
    // The heading is the guest's name, or Edit booking while editing; closing folds the edit away
    assert.ok(page.includes('actions.editingDates === b.id ? "Edit booking" : b.guestName'))
    assert.ok(/const closeBooking = \(\) => \{\s*setModalBooking\(null\)\s*actions\.setEditingDates\(null\)/.test(page))
})

test("Coming up: a website stay's line names the guest without the repeated \"Booked by\"", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const comingUp = page.slice(page.indexOf("function ComingUp("), page.indexOf("function StayPanel("))
    assert.ok(!comingUp.includes("Booked by"))
    assert.ok(comingUp.includes('sub = `${where}${s.guestName}${s.guests && s.guests > 1 ? ` + ${s.guests - 1}` : ""} · website · ${length}`'))
    // The other kinds of row keep their words
    for (const text of ["Booked on Airbnb · name not shared", "Closed on Airbnb", "Blocked by hand"]) assert.ok(comingUp.includes(text), text)
})

// --- Unlink asks first ---

test("Unlink opens a pop-up first; only its Unlink button takes the link away", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const panel = page.slice(page.indexOf("function StayPanel("))
    // Unlink under the dates card only opens the pop-up (its button: tests/stay-summary.test.cjs)
    assert.ok(panel.includes("{stay.linkedEvent && <AirbnbLinkedRow onUnlink={() => setAskUnlink(true)} large={bare} />}"))
    assert.ok(!panel.includes("onClick={() => onUnlink("), "nothing unlinks on the first tap")
    // onUnlink is called once, from the pop-up's confirm, and the pop-up closes after the server answers, even if it failed
    assert.equal(panel.split("onUnlink(stay.house, stay.id)").length - 1, 1)
    const dialog = panel.slice(panel.indexOf("<ConfirmDialog"), panel.indexOf("</ConfirmDialog>"))
    for (const text of ['title="Unlink from Airbnb?"', 'confirm="Unlink"', 'keep="Keep linked"', "busy={unlinking}", "open={askUnlink && !!stay.linkedEvent}", "onClose={() => setAskUnlink(false)}", "<UnlinkWarning />"]) {
        assert.ok(dialog.includes(text), text)
    }
    assert.ok(/await onUnlink\(stay\.house, stay\.id\)\s*\} finally \{\s*setUnlinking\(false\)\s*setAskUnlink\(false\)/.test(dialog))
    // Another stay picked: the pop-up doesn't carry over
    assert.ok(/setAskUnlink\(false\)\s*\}, \[stay\?\.id\]\)/.test(panel))
    // The page's unlink still tells the host either way (it never rejects)
    assert.ok(page.includes('toast.success("Unlinked from Airbnb"'))
    assert.ok(page.includes('toast.error("Couldn\'t unlink"'))
})

test("ConfirmDialog: the stay button says Keep it unless told otherwise; the booking's pop-ups don't change", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    const dialog = src.slice(src.indexOf("export function ConfirmDialog("))
    assert.ok(dialog.includes('keep = "Keep it",'))
    assert.ok(dialog.includes("{last.keep}"))
    assert.ok(!dialog.includes(">\n                                Keep it\n"))
    // cancel, reject, confirm again and delete pass no keep, so they still read Keep it
    const receipt = src.slice(src.indexOf("export function BookingButtons("), src.indexOf("// --- Edit booking ---"))
    assert.equal((receipt.match(/<ConfirmDialog/g) || []).length, 3)
    assert.ok(!/<ConfirmDialog[^>]*keep=/.test(receipt))
})

// --- One button on the stay card ---

test("stay card: the name opens the full booking; Open booking and Edit details are gone", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const panel = page.slice(page.indexOf("function StayPanel("))
    assert.ok(panel.includes('const openable = stay.kind === "website" && !!booking && !editing'))
    assert.ok(/return openable \? \(\s*<button\s+type="button"\s+onClick=\{\(\) => onOpen\(false\)\}/.test(panel))
    assert.ok(panel.includes("{openable && <ChevronRight"))
    // The others keep a plain row
    assert.ok(panel.includes('<div className="flex items-center gap-3">{who}</div>'))
    assert.ok(!panel.includes("Open booking"))
    assert.ok(!panel.includes("Edit details"))
    // Add guest details on an Airbnb reservation is untouched
    assert.ok(panel.includes("Add guest details"))
    // Merged bookings open with their dates fixed
    // Merged bookings open with their dates fixed: by the stored links, as the server checks
    assert.ok(page.includes("const linkedToAirbnb = (b: Booking) => !!links[b.house] && isLinked(links[b.house], b.id)"))
})

test("Bookings page: merged bookings keep Airbnb's dates, by the stored links, with Unlink beside them", () => {
    const page = require("fs").readFileSync(require("path").join(__dirname, "../app/admin/bookings/page.tsx"), "utf8")
    assert.ok(page.includes("readAirbnbLinks(fetch).then(setAirbnbLinks, () => {})"))
    assert.ok(page.includes("const linkedToAirbnb = (b: Booking) => !!airbnbLinks[b.house] && isLinked(airbnbLinks[b.house], b.id)"))
    assert.ok(page.includes("<BookingDetails booking={booking} actions={actions} linked={linkedToAirbnb(booking)} onUnlink={() => unlink(booking)} />"))
    assert.ok(/const res = await postUnlink\(fetch, b\.house, b\.id\)\s*setAirbnbLinks\(\(prev\) => \(\{ \.\.\.prev, \[res\.house\]: res\.links \}\)\)/.test(page))
    assert.ok(page.includes('toast.error("Couldn\'t unlink"'))
})
