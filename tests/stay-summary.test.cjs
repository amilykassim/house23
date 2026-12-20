// The Calendar's selected stay, top half (option B, components/stay-summary.tsx):
// house label, badges under the name, one dates-and-total card, the Airbnb link row.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { StayBadges, StayDatesCard, AirbnbLinkedRow } = require("../components/stay-summary.tsx")

const h = React.createElement
const html = (el) => renderToStaticMarkup(el)
const text = (s) => s.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|")
const GREY = { text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }

test("badges: the stay going on now is black; the status keeps its own colours", () => {
    const now = html(h(StayBadges, { headline: "Currently hosting", now: true, status: GREY }))
    assert.ok(now.includes('class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-foreground text-background">Currently hosting</span>'))
    assert.ok(now.includes('style="background:#F2F2F2;color:#484848">Confirmed</span>'))
    const later = html(h(StayBadges, { headline: "Arrives in 3 days", now: false, status: { text: "Pending · doesn't block nights", bg: "#FEF3C7", fg: "#92400E" } }))
    assert.ok(later.includes('bg-[#F2F2F2] text-[#484848]">Arrives in 3 days</span>'))
    assert.ok(!later.includes("bg-foreground"))
    // Pending stays amber: it is the one status that needs the host
    assert.ok(later.includes("background:#FEF3C7;color:#92400E"))
    // Spans only: the badges sit inside the name's button
    assert.ok(!/<(div|button|a)\b/.test(later))
})

test("dates card: dates, times, then Total · nights and the amount", () => {
    const out = html(
        h(StayDatesCard, {
            checkIn: "Fri, Dec 18",
            checkOut: "Sat, Dec 26",
            checkInTime: "2:00 PM",
            checkOutTime: "11:00 AM",
            nights: "8 nights",
            total: h("span", null, "585,000 RWF"),
        }),
    )
    assert.equal(text(out), "|Check-in|Fri, Dec 18|2:00 PM|Checkout|Sat, Dec 26|11:00 AM|Total · 8 nights|585,000 RWF|")
})

test("dates card without a total or times (closed on Airbnb): the nights alone", () => {
    const out = html(h(StayDatesCard, { checkIn: "Fri, Dec 18", checkOut: "Sat, Dec 26", nights: "1 night" }))
    assert.equal(text(out), "|Check-in|Fri, Dec 18|Checkout|Sat, Dec 26|1 night|")
    assert.ok(!out.includes("Total"))
})

test("Airbnb row: says it is linked; Unlink is a 44px button that only calls back", () => {
    const calls = []
    const onUnlink = () => calls.push(1)
    const out = html(h(AirbnbLinkedRow, { onUnlink }))
    assert.ok(out.includes("Linked to an Airbnb reservation"))
    assert.ok(/<button type="button" class="min-h-11[^"]*">Unlink<\/button>/.test(out))
    // The button's handler is the one given (the page passes the pop-up's opener)
    const tree = AirbnbLinkedRow({ onUnlink })
    const button = React.Children.toArray(tree.props.children).find((c) => c.type === "button")
    assert.equal(button.props.onClick, onUnlink)
    button.props.onClick()
    assert.equal(calls.length, 1)
})

test("stay panel: option B wiring; the old cluttered lines are gone", () => {
    const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const panel = page.slice(page.indexOf("function StayPanel("))
    for (const gone of ["· Velstays ·", "Merged with an Airbnb reservation", 'bg: "#DBEAFE"', "rounded-xl border border-[#EBEBEB] px-3 py-2.5"]) {
        assert.ok(!panel.includes(gone), gone)
    }
    assert.ok(panel.includes('<div className={`${bare ? "text-[13px]" : "text-[11px]"} font-bold uppercase tracking-[0.08em] text-muted-foreground`}>{houseName(stay.house)}</div>'))
    assert.ok(panel.includes('{ text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }'))
    // Pending, Reserved and Closed keep their words and colours
    for (const s of ['{ text: "Pending · doesn\'t block nights", bg: "#FEF3C7", fg: "#92400E" }', '{ text: "Reserved on Airbnb", bg: "#F2F2F2", fg: "#222222" }', '{ text: "Not available on Airbnb", bg: "#F2F2F2", fg: "#484848" }']) {
        assert.ok(panel.includes(s), s)
    }
    // The headline's words are unchanged; "now" is the same test it used
    assert.ok(/const now = stay\.checkIn <= today && stay\.checkOut > today\s+const headline =\s+now\s+\? stay\.kind === "closed"\s+\? "Closed now"\s+: "Currently hosting"/.test(panel))
    // Badges under the name; while the form replaces the card, the dates show there instead
    assert.ok(/\{editing \? \(\s*<div className=\{`\$\{bare \? "text-\[15px\]" : "text-\[13px\]"\} leading-snug text-muted-foreground`\}>\s*\{dayLabel\(stay\.checkIn\)\} – \{dayLabel\(stay\.checkOut\)\} · \{plural\(nights, "night"\)\}\s*<\/div>\s*\) : \(\s*<StayBadges headline=\{headline\} now=\{now\} status=\{status\} large=\{bare\} \/>/.test(panel))
    // Card: times and a total for all but closed stays; the same three totals as before
    assert.ok(panel.includes('checkInTime={stay.kind !== "closed" ? CHECK_IN_TIME : undefined}'))
    assert.ok(panel.includes('checkOutTime={stay.kind !== "closed" ? CHECKOUT_TIME : undefined}'))
    assert.ok(/total=\{\s*stay\.kind === "closed" \? undefined : booking \? \(/.test(panel))
    for (const t of ["{formatRwf(booking.totalRwf)}", "≈ {formatUsd(booking.total)}", "Paid through Airbnb", "Loading…"]) assert.ok(panel.includes(t), t)
    // One Airbnb row, only for a merged stay, right under the card
    assert.equal(panel.split("<AirbnbLinkedRow").length - 1, 1)
    assert.ok(/\/>\s*\{stay\.linkedEvent && <AirbnbLinkedRow onUnlink=\{\(\) => setAskUnlink\(true\)\} large=\{bare\} \/>\}\s*\{booking\?\.note && \(/.test(panel))
})

// --- A size up in the phone sheet ---

test("phone sheet (large): badges, card and Airbnb row a size up; same words in the same order", () => {
    const status = { text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }
    const card = { checkIn: "Mon, Dec 28", checkOut: "Fri, Jan 1", checkInTime: "2:00 PM", checkOutTime: "11:00 AM", nights: "4 nights", total: h("span", null, "300,000 RWF") }
    const pairs = [
        [h(StayBadges, { headline: "Arrives in 8 days", now: false, status }), h(StayBadges, { headline: "Arrives in 8 days", now: false, status, large: true })],
        [h(StayDatesCard, card), h(StayDatesCard, { ...card, large: true })],
        [h(AirbnbLinkedRow, { onUnlink: () => {} }), h(AirbnbLinkedRow, { onUnlink: () => {}, large: true })],
    ]
    for (const [small, big] of pairs) assert.equal(text(html(big)), text(html(small)))
    const badges = html(pairs[0][1])
    assert.equal(badges.split("px-3 py-1 rounded-full text-[14px] font-semibold").length - 1, 2)
    const big = html(pairs[1][1])
    for (const c of ["text-[12px] font-bold uppercase", "mt-0.5 text-[18px] font-semibold", "text-[15px] text-muted-foreground", "px-4 py-3.5"]) assert.ok(big.includes(c), c)
    for (const c of ["text-[11px]", "text-[15px] font-semibold", "text-[13px]"]) assert.ok(!big.includes(c), c)
    const row = html(pairs[2][1])
    assert.ok(row.includes('class="min-h-11 shrink-0 text-[15px] font-semibold'))
})

test("side panel (default): sizes exactly as before the phone change", () => {
    const status = { text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }
    assert.ok(html(h(StayBadges, { headline: "Currently hosting", now: true, status })).includes('class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-foreground text-background"'))
    const card = html(h(StayDatesCard, { checkIn: "Fri, Dec 18", checkOut: "Sat, Dec 26", checkInTime: "2:00 PM", nights: "8 nights", total: "x" }))
    for (const c of ['class="px-3.5 py-3 border-r border-[#EBEBEB]"', 'class="text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground"', 'class="mt-0.5 text-[15px] font-semibold text-foreground"', 'class="text-[13px] text-muted-foreground"', 'class="px-3.5 py-3 flex justify-between items-baseline gap-3"']) {
        assert.ok(card.includes(c), c)
    }
    assert.ok(html(h(AirbnbLinkedRow, { onUnlink: () => {} })).includes('class="min-h-11 shrink-0 text-[13px] font-semibold text-foreground underline underline-offset-4"'))
})

test("page: the sheet passes large, the side panel doesn't; total a size up only in the sheet", () => {
    const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    // bare is true only in the phone sheet
    assert.ok(page.includes('<AdminSheet open={narrow && sheetOpen && !!selected && !resolving} onClose={() => setSheetOpen(false)} label="Selected stay">\n                {stayPanel(true)}'))
    assert.equal(page.split("stayPanel(true)").length - 1, 1)
    const panel = page.slice(page.indexOf("function StayPanel("))
    assert.ok(panel.includes("bare = false,"))
    assert.ok(panel.includes('${bare ? "text-[21px]" : "text-[17px]"} font-bold tracking-[-0.01em] text-foreground`}>{formatRwf(booking.totalRwf)}'))
    assert.ok(panel.includes('ml-1.5 ${bare ? "text-[14px]" : "text-xs"} text-muted-foreground`}>≈ {formatUsd(booking.total)}'))
    assert.ok(panel.includes('primary="w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold'))
    assert.ok(panel.includes("large={bare}\n"))
})

test("stay card's main button: the same shape as New booking's Save booking and the receipt's (48px, 12px corners, 15px)", () => {
    const page = fs.readFileSync(path.join(__dirname, "../app/admin/calendar/page.tsx"), "utf8")
    const form = fs.readFileSync(path.join(__dirname, "../components/add-booking-form.tsx"), "utf8")
    const sheet = fs.readFileSync(path.join(__dirname, "../components/booking-sheet.tsx"), "utf8")
    const shape = "w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold"
    assert.ok(form.includes(`className="${shape} `), "Save booking")
    const panel = page.slice(page.indexOf("function StayPanel("))
    assert.ok(panel.includes(`primary="${shape} `), "Accept / Edit booking")
    // The placeholder shown while the booking loads has the same shape, so nothing jumps
    assert.ok(panel.includes(`<button type="button" disabled className="${shape} disabled:opacity-45">`))
    assert.ok(!panel.includes("rounded-full bg-foreground text-background text-sm font-bold disabled:opacity-45"))
    // The receipt's own main button already had it
    assert.ok(sheet.includes("w-full min-h-12 rounded-xl bg-foreground text-background"))
})
