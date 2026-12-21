// The back office shell on phones (app/admin/layout.tsx): a floating bottom bar
// with Calendar, Insights, Expenses, Dashboard and More (the open one red, its
// icon drawing itself in); More opens a sheet with
// Bookings, Listing, Emails and the website. Rendered to HTML with Next's own
// modules stubbed, so no browser is needed.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")

let pathname = "/admin/calendar"
function stub(request, exports) {
    const file = require.resolve(request, { paths: [path.join(__dirname, "..")] })
    require.cache[file] = { id: file, filename: file, loaded: true, exports }
}
stub("next/navigation", { usePathname: () => pathname })
stub("next/font/local", { __esModule: true, default: () => ({ variable: "font-jakarta" }) })
stub("next/link", {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
})
stub(path.join(__dirname, "../components/airbnb-sync.tsx"), { SyncOnAirbnbSheet: () => null })
stub(path.join(__dirname, "../components/admin-notifications.tsx"), { NotificationBell: () => React.createElement("button", { "aria-label": "Notifications" }) })

const AdminLayout = require("../app/admin/layout.tsx").default

function render(at) {
    pathname = at
    return renderToStaticMarkup(React.createElement(AdminLayout, null, React.createElement("p", null, "page")))
}

// The phone bar is the <nav> whose classes start with md:hidden
function phoneBar(html) {
    const start = html.indexOf('<nav aria-label="Back office" class="md:hidden fixed')
    assert.ok(start >= 0, "phone bar is on the page")
    return html.slice(start, html.indexOf("</nav>", start))
}
const links = (bar) => [...bar.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])
const current = (bar) => [...bar.matchAll(/<a href="([^"]+)" aria-current="page"/g)].map((m) => m[1])
// The open item is red with an icon that draws itself in; the rest are grey and still
const RED = "text-[#E31C25]"
const redCount = (bar) => bar.split(RED).length - 1
const drawCount = (bar) => bar.split('class="m-draw"').length - 1
const moreIsRed = (bar) => /<button[^>]*aria-haspopup="dialog"[^>]*class="[^"]*text-\[#E31C25\]/.test(bar)

test("phones: the bottom bar holds the first four pages, in the menu's order, then More", () => {
    const bar = phoneBar(render("/admin/calendar"))
    assert.deepEqual(links(bar), ["/admin/calendar", "/admin/insights", "/admin/expenses", "/admin"])
    for (const label of ["Calendar", "Insights", "Expenses", "Dashboard", "More"]) assert.ok(bar.includes(`>${label}</span>`), label)
    assert.ok(bar.includes('aria-expanded="false"'), "More starts closed")
})

test("phones: the open page is marked, red and drawing its icon, exactly one at a time; no grey pill", () => {
    for (const [at, href] of [["/admin/calendar", "/admin/calendar"], ["/admin/insights/bookings", "/admin/insights"], ["/admin/expenses", "/admin/expenses"], ["/admin", "/admin"]]) {
        const bar = phoneBar(render(at))
        assert.deepEqual(current(bar), [href], at)
        assert.equal(redCount(bar), 1, at)
        assert.equal(drawCount(bar), 1, at)
        assert.ok(new RegExp(`<a href="${href.replace(/\//g, "\\/")}" aria-current="page" class="[^"]*text-\\[#E31C25\\]`).test(bar), at)
        assert.equal(moreIsRed(bar), false, at)
        assert.equal(bar.split("text-[#717171]").length - 1, 4, at + ": the other four grey")
        assert.ok(!bar.includes("bg-[#F0F0F0]"), at)
    }
})

test("phones: every icon is one path with pathLength 1, so the draw-in runs the same speed on each", () => {
    const bar = phoneBar(render("/admin/calendar"))
    assert.equal(bar.split("<svg").length - 1, 5)
    assert.equal(bar.split('pathLength="1"').length - 1, 5)
})

test("phones: Dashboard is a gauge (dial, needle, base line), not the old four tiles", () => {
    const bar = phoneBar(render("/admin"))
    const dash = bar.slice(bar.indexOf('<a href="/admin" '), bar.indexOf("</a>", bar.indexOf('<a href="/admin" ')))
    assert.ok(dash.includes('d="M5.5 19a8.5 8.5 0 1 1 13 0M12 13.5l3-3.5M8 19h8"'))
    assert.ok(!bar.includes("M4 4h7v7H4z"))
    assert.ok(dash.includes('class="m-draw"'), "still drawn in when open")
})

test("phones: Dashboard is exact, so /admin/bookings does not light it up; More does instead", () => {
    for (const at of ["/admin/bookings", "/admin/listing", "/admin/emails"]) {
        const bar = phoneBar(render(at))
        assert.deepEqual(current(bar), [], at)
        assert.equal(moreIsRed(bar), true, at)
        assert.equal(redCount(bar), 1, at)
        assert.equal(drawCount(bar), 1, at)
    }
})

test("css: the draw-in is defined, and Reduce Motion still cuts every admin animation short", () => {
    const css = require("fs").readFileSync(path.join(__dirname, "../app/globals.css"), "utf8")
    assert.ok(css.includes("@keyframes m-draw { from { stroke-dashoffset: 1; } }"))
    assert.ok(css.includes(".admin-motion .m-draw path { stroke-dasharray: 1; animation: m-draw 600ms"))
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce) {\n  .admin-motion *"))
    assert.ok(reduced.includes("animation-duration: 0.01ms !important;"))
})

test("phones: the More sheet is not on the page until More is tapped", () => {
    const html = render("/admin/calendar")
    assert.ok(!html.includes('role="dialog"'))
    assert.ok(!html.includes('aria-label="More pages"'))
})

test("phones: the old sideways row of page pills is gone from the header", () => {
    const html = render("/admin/calendar")
    assert.ok(!html.includes("overflow-x-auto"))
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"))
    // The header keeps the logo (now on phones too) and the bell, and only the desktop nav
    assert.ok(header.includes('<a href="/admin/calendar" class="flex items-center gap-2">'))
    assert.ok(header.includes('aria-label="Notifications"'))
    assert.equal(header.split("<nav").length - 1, 1)
    assert.ok(header.includes('<nav class="hidden md:flex items-center gap-1">'))
})

test("desktop: the header nav is unchanged, all seven pages and the website link", () => {
    const html = render("/admin/bookings")
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"))
    const from = header.indexOf('<nav class="hidden md:flex')
    const nav = header.slice(from, header.indexOf("</nav>", from))
    assert.deepEqual(links(nav), ["/admin/calendar", "/admin/insights", "/admin/expenses", "/admin", "/admin/bookings", "/admin/listing", "/admin/emails"])
    assert.deepEqual(current(nav), ["/admin/bookings"])
    assert.ok(header.includes('<a href="/" class="hidden lg:inline'))
})

test("page content leaves room for the bar on phones only, and still clears the 64px header", () => {
    const html = render("/admin/calendar")
    assert.ok(html.includes('<main class="flex-1 pt-16 pb-[calc(104px+env(safe-area-inset-bottom))] md:pb-0"><p>page</p></main>'))
})

test("source: More toggles the sheet, the sheet lists the rest plus the website, and any page change closes it", () => {
    const src = require("fs").readFileSync(path.join(__dirname, "../app/admin/layout.tsx"), "utf8")
    assert.ok(src.includes("const phoneTabs = navItems.slice(0, 4)"))
    assert.ok(src.includes("const phoneMore = navItems.slice(4)"))
    assert.ok(src.includes("onClick={() => setMoreOpen((open) => !open)}"))
    assert.ok(src.includes('<AdminSheet open={moreOpen} onClose={() => setMoreOpen(false)} label="More pages" title="More">'))
    assert.ok(src.includes("{phoneMore.map((item) => {"))
    assert.ok(src.includes("useEffect(() => setMoreOpen(false), [pathname])"))
    // The bar sits under every sheet and modal (z-50 and up) and under the header
    assert.ok(src.includes('className="md:hidden fixed z-40 '))
})
