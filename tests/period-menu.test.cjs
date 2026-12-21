// Insights' period menu: the calendar icon beside the house switch opens
// Week / Month / Year / Custom dates (components/earnings-insights.tsx), built
// on the shared pill menu (components/pill-menu.tsx), whose other uses
// (Expenses, Insights › Bookings) must look exactly as before.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")

// EarningsInsights reads its view from the URL: stand in for Next's hook
let query = ""
const navigation = require.resolve("next/navigation")
require.cache[navigation] = {
    id: navigation,
    filename: navigation,
    loaded: true,
    exports: { useSearchParams: () => new URLSearchParams(query) },
}

const { PillMenu } = require("../components/pill-menu.tsx")
const { EarningsInsights, PERIOD_KINDS } = require("../components/earnings-insights.tsx")

const h = React.createElement
const OPTIONS = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }]
const CHEVRON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down h-4 w-4 shrink-0 transition-transform" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>'
const PILL =
    'class="min-h-11 pl-[18px] pr-3.5 rounded-full border bg-card flex items-center gap-2.5 text-sm font-semibold text-foreground whitespace-nowrap border-[#B0B0B0]"'

// --- The shared pill menu, as the other pages use it ---

test("pill menu: a pill without an icon renders exactly as before (markup taken from HEAD)", () => {
    assert.equal(
        renderToStaticMarkup(h(PillMenu, { options: OPTIONS, value: "b", onChange() {}, label: "Pick" })),
        `<div class="relative "><button type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="_R_0_" aria-label="Pick" ${PILL}>Beta${CHEVRON}</button></div>`
    )
    assert.equal(
        renderToStaticMarkup(h(PillMenu, { options: OPTIONS, value: "a", onChange() {}, label: "Pick", heading: "H", above: true, className: "x", listClassName: "y" })),
        `<div class="relative x"><button type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="_R_0_" aria-label="Pick" ${PILL}>Alpha${CHEVRON}</button></div>`
    )
})

test("pill menu: open, the list still lines up with the pill's left edge by default", () => {
    const html = renderToStaticMarkup(h(PillMenu, { options: OPTIONS, value: "b", onChange() {}, label: "Pick", defaultOpen: true }))
    assert.match(html, /role="listbox" aria-label="Pick" class="absolute left-0 z-20 /)
    assert.ok(!html.includes("right-0"))
    assert.match(html, /aria-selected="true"[^>]*>Beta<svg/, "the current choice is ticked")
    assert.match(html, /aria-selected="false"[^>]*>Alpha<\/button>/)
})

test("pill menu: with an icon, a round button with only the icon, and no choice or arrow", () => {
    const icon = h("svg", { "data-icon": "cal" })
    const html = renderToStaticMarkup(h(PillMenu, { options: OPTIONS, value: "b", onChange() {}, label: "Period", icon }))
    assert.match(html, /<button type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="[^"]+" aria-label="Period" class="w-11 h-11 rounded-full border bg-card flex items-center justify-center text-foreground hover:bg-\[#F7F7F7\] border-\[#B0B0B0\]"><svg data-icon="cal"><\/svg><\/button>/)
    assert.ok(!html.includes("Beta"))
    assert.ok(!html.includes("chevron-down"))
})

test("pill menu: alignEnd lines the open list up with the right edge; open shows the black ring", () => {
    const html = renderToStaticMarkup(
        h(PillMenu, { options: OPTIONS, value: "a", onChange() {}, label: "Period", icon: h("svg"), alignEnd: true, defaultOpen: true })
    )
    assert.match(html, /class="absolute right-0 z-20 /)
    assert.match(html, /aria-expanded="true"[^>]*border-foreground ring-1 ring-foreground/)
})

// --- Insights ---

const insights = (q) => {
    query = q
    return renderToStaticMarkup(h(EarningsInsights, { bookings: [] }))
}
const headerOf = (html) => html.slice(0, html.indexOf("</h1>") + 2000)

test("insights: the period menu lists Week, Month, Year and Custom dates, in that order", () => {
    assert.deepEqual(PERIOD_KINDS, [
        { id: "week", label: "Week" },
        { id: "month", label: "Month" },
        { id: "year", label: "Year" },
        { id: "custom", label: "Custom dates" },
    ])
})

test("insights: the header holds the house switch and a calendar icon, no Week/Month/Year pills or Custom dates button", () => {
    const html = insights("kind=month&at=2026-12-10&house=all")
    const header = headerOf(html)
    for (const house of ["All houses", "House 23", "House 22"]) assert.ok(header.includes(`>${house}<`), house)
    assert.match(header, /aria-label="Period" class="w-11 h-11 rounded-full[^"]*"><svg[^>]*lucide-calendar-days/)
    for (const gone of [">Week<", ">Month<", ">Year<", "Custom dates"]) assert.ok(!html.includes(gone), gone)
    assert.match(html, /^<div class="m-stagger space-y-6"><div class="relative z-10 flex flex-wrap/, "the header sits above the sections")
})

test("insights: the chosen period still shows under the header, with its arrows (week, month, year)", () => {
    let html = insights("kind=month&at=2026-12-10")
    assert.ok(html.includes(">December 2026<"))
    assert.ok(html.includes('aria-label="Previous month"') && html.includes('aria-label="Next month"'))
    html = insights("kind=year&at=2026-12-10")
    assert.ok(html.includes(">2026<") && html.includes('aria-label="Next year"'))
    html = insights("kind=week&at=2026-12-10")
    assert.ok(html.includes('aria-label="Previous week"'))
})

test("insights: Custom dates from the URL still shows the From/To picker and its range, without arrows", () => {
    const html = insights("kind=custom&from=2026-12-01&to=2026-12-20")
    assert.ok(html.includes("From") && html.includes("To"))
    assert.ok(html.includes("1 Dec to 20 Dec 2026"))
    assert.ok(!html.includes('aria-label="Previous'))
})

test("insights: one house from the URL is still picked in the switch", () => {
    const html = insights("kind=month&at=2026-12-10&house=house-22")
    assert.match(headerOf(html), /aria-pressed="true"[^>]*>(<span[^>]*><\/span>)?<span class="relative">House 22<\/span>/)
})

test("insights: the house switch is still the sliding switch; only the period moved into the menu", () => {
    const src = require("fs").readFileSync(path.join(__dirname, "../components/earnings-insights.tsx"), "utf8")
    assert.equal(src.split("<SegmentedControl").length - 1, 1, "one switch: the houses")
    assert.match(src, /<PillMenu\s+options=\{PERIOD_KINDS\}\s+value=\{kind\}\s+onChange=\{pickKind\}/)
})

// --- The period and the personal switch, one line on every screen ---

test("insights: the period and the Take off personal switch share one line that never wraps", () => {
    const html = insights("kind=month&at=2026-12-10")
    const row = html.match(/<div class="([^"]*)"><div class="([^"]*)"><button[^>]*aria-label="Previous month"/)
    assert.ok(row, "the row holds the period group")
    assert.ok(!row[1].split(" ").includes("flex-wrap"), "the row does not wrap")
    assert.ok(row[1].includes("justify-between"))
    assert.ok(row[2].split(" ").includes("min-w-0"), "the period group can shrink")
    assert.match(html, /role="switch"[^>]*class="shrink-0 [^"]*whitespace-nowrap/, "the switch keeps its size and one line")
    assert.match(html, /<span class="min-w-0 sm:min-w-\[150px\] text-center text-\[15px\] sm:text-\[17px\][^"]*">December 2026<\/span>/, "on phones the title may break instead")
})

// --- On a phone the house switch and the calendar button share one line ---
// (measured in Safari's and Chrome's engines from 280 to 430 px wide; this pins the classes)

test("header: switch and calendar button never wrap apart; the switch takes the room left", () => {
    query = ""
    const html = renderToStaticMarkup(h(EarningsInsights, { bookings: [], expenses: [] }))
    const row = html.slice(html.indexOf('<div class="flex w-full sm:w-auto flex-nowrap items-center gap-2 sm:gap-3">'))
    assert.ok(row.length < html.length, "the one-line row is there")
    // The switch sits in a pill that shrinks, and scrolls sideways only if its labels can't fit
    assert.ok(row.includes('<div class="min-w-0 flex-1 sm:flex-none overflow-x-auto rounded-full [scrollbar-width:none] [&amp;::-webkit-scrollbar]:hidden"><div class="relative flex gap-1 p-1 rounded-full bg-muted w-full min-w-max">'))
    // Labels never break onto two lines; smaller only below 340 px
    for (const label of ["All houses", "House 23", "House 22"]) {
        assert.match(row, new RegExp(`class="relative min-h-11 rounded-full text-\\[15px\\] font-semibold text-foreground flex-auto sm:flex-none px-2 min-\\[360px\\]:px-3 sm:px-5 whitespace-nowrap max-\\[339px\\]:px-1.5 max-\\[339px\\]:text-\\[13px\\]"[^>]*>(<span[^>]*></span>)?<span class="relative">${label}</span>`), label)
    }
    // The calendar button never shrinks or drops to the next line
    assert.ok(row.includes('<div class="relative shrink-0"><button type="button" aria-haspopup="listbox" aria-expanded="false"'))
    assert.ok(row.indexOf('aria-label="Period"') > row.indexOf("House 22"), "button after the switch, same row")
})
