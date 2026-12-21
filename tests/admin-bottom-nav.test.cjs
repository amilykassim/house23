// The back office shell on phones (app/admin/layout.tsx): a floating bottom bar
// with Calendar, Insights, Expenses, Dashboard and More; More opens a sheet with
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
const morePill = (bar) => /<button[^>]*aria-haspopup="dialog"[^>]*><span class="absolute inset-0 rounded-full bg-\[#F0F0F0\]"/.test(bar)

test("phones: the bottom bar holds the first four pages, in the menu's order, then More", () => {
    const bar = phoneBar(render("/admin/calendar"))
    assert.deepEqual(links(bar), ["/admin/calendar", "/admin/insights", "/admin/expenses", "/admin"])
    for (const label of ["Calendar", "Insights", "Expenses", "Dashboard", "More"]) assert.ok(bar.includes(`>${label}</span>`), label)
    assert.ok(bar.includes('aria-expanded="false"'), "More starts closed")
})

test("phones: the open page is marked and gets the grey pill, exactly one at a time", () => {
    for (const [at, href] of [["/admin/calendar", "/admin/calendar"], ["/admin/insights/bookings", "/admin/insights"], ["/admin/expenses", "/admin/expenses"], ["/admin", "/admin"]]) {
        const bar = phoneBar(render(at))
        assert.deepEqual(current(bar), [href], at)
        assert.equal(bar.split('class="absolute inset-0 rounded-full bg-[#F0F0F0]"').length - 1, 1, at)
        assert.equal(morePill(bar), false, at)
    }
})

test("phones: Dashboard is exact, so /admin/bookings does not light it up; More does instead", () => {
    for (const at of ["/admin/bookings", "/admin/listing", "/admin/emails"]) {
        const bar = phoneBar(render(at))
        assert.deepEqual(current(bar), [], at)
        assert.equal(morePill(bar), true, at)
    }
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
