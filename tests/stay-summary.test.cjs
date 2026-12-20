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
    assert.ok(panel.includes('<div className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">{houseName(stay.house)}</div>'))
    assert.ok(panel.includes('{ text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }'))
    // Pending, Reserved and Closed keep their words and colours
    for (const s of ['{ text: "Pending · doesn\'t block nights", bg: "#FEF3C7", fg: "#92400E" }', '{ text: "Reserved on Airbnb", bg: "#F2F2F2", fg: "#222222" }', '{ text: "Not available on Airbnb", bg: "#F2F2F2", fg: "#484848" }']) {
        assert.ok(panel.includes(s), s)
    }
    // The headline's words are unchanged; "now" is the same test it used
    assert.ok(/const now = stay\.checkIn <= today && stay\.checkOut > today\s+const headline =\s+now\s+\? stay\.kind === "closed"\s+\? "Closed now"\s+: "Currently hosting"/.test(panel))
    // Badges under the name; while the form replaces the card, the dates show there instead
    assert.ok(/\{editing \? \(\s*<div className="text-\[13px\] leading-snug text-muted-foreground">\s*\{dayLabel\(stay\.checkIn\)\} – \{dayLabel\(stay\.checkOut\)\} · \{plural\(nights, "night"\)\}\s*<\/div>\s*\) : \(\s*<StayBadges headline=\{headline\} now=\{now\} status=\{status\} \/>/.test(panel))
    // Card: times and a total for all but closed stays; the same three totals as before
    assert.ok(panel.includes('checkInTime={stay.kind !== "closed" ? CHECK_IN_TIME : undefined}'))
    assert.ok(panel.includes('checkOutTime={stay.kind !== "closed" ? CHECKOUT_TIME : undefined}'))
    assert.ok(/total=\{\s*stay\.kind === "closed" \? undefined : booking \? \(/.test(panel))
    for (const t of ["{formatRwf(booking.totalRwf)}", "≈ {formatUsd(booking.total)}", "Paid through Airbnb", "Loading…"]) assert.ok(panel.includes(t), t)
    // One Airbnb row, only for a merged stay, right under the card
    assert.equal(panel.split("<AirbnbLinkedRow").length - 1, 1)
    assert.ok(/\/>\s*\{stay\.linkedEvent && <AirbnbLinkedRow onUnlink=\{\(\) => setAskUnlink\(true\)\} \/>\}\s*\{booking\?\.note && \(/.test(panel))
})
