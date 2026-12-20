// The back office shell (app/admin/layout.tsx): no zoom on iPhone when a field
// is tapped (lib/ios-zoom.ts), and a row of page pills on phones instead of a menu.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { isIOS, withoutAutoZoom, preventIOSAutoZoom } = require("../lib/ios-zoom.ts")

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

test("iOS: iPhone and iPad (which says it is a Mac with touch) yes; Android and a Mac no", () => {
    assert.equal(isIOS(IPHONE, "iPhone", 5), true)
    assert.equal(isIOS(MAC, "MacIntel", 5), true, "iPad")
    assert.equal(isIOS(MAC, "MacIntel", 0), false, "Mac")
    assert.equal(isIOS(ANDROID, "Linux armv8l", 5), false)
})

test("viewport: adds maximum-scale=1 and keeps the rest; an old maximum-scale is replaced, not doubled", () => {
    assert.equal(withoutAutoZoom("width=device-width, initial-scale=1"), "width=device-width, initial-scale=1, maximum-scale=1")
    assert.equal(withoutAutoZoom("width=device-width,initial-scale=1,maximum-scale=5"), "width=device-width, initial-scale=1, maximum-scale=1")
    assert.equal(withoutAutoZoom(withoutAutoZoom("width=device-width")), "width=device-width, maximum-scale=1")
})

function fakeDoc(content) {
    const meta = {
        content,
        getAttribute: () => meta.content,
        setAttribute: (_, v) => {
            meta.content = v
        },
    }
    return { meta, doc: { querySelector: (sel) => (sel === 'meta[name="viewport"]' ? meta : null) } }
}

test("on an iPhone the tag gets the limit, and leaving the back office puts it back", () => {
    const { meta, doc } = fakeDoc("width=device-width, initial-scale=1")
    const undo = preventIOSAutoZoom(doc, { userAgent: IPHONE, platform: "iPhone", maxTouchPoints: 5 })
    assert.equal(meta.content, "width=device-width, initial-scale=1, maximum-scale=1")
    undo()
    assert.equal(meta.content, "width=device-width, initial-scale=1")
})

test("on Android or a computer nothing changes: pinch zoom stays", () => {
    for (const nav of [{ userAgent: ANDROID, platform: "Linux armv8l", maxTouchPoints: 5 }, { userAgent: MAC, platform: "MacIntel", maxTouchPoints: 0 }]) {
        const { meta, doc } = fakeDoc("width=device-width, initial-scale=1")
        preventIOSAutoZoom(doc, nav)()
        assert.equal(meta.content, "width=device-width, initial-scale=1")
    }
})

test("no viewport tag: nothing to do, nothing breaks", () => {
    const undo = preventIOSAutoZoom({ querySelector: () => null }, { userAgent: IPHONE, platform: "iPhone", maxTouchPoints: 5 })
    assert.doesNotThrow(undo)
})

const layout = () => require("fs").readFileSync(require("path").join(__dirname, "../app/admin/layout.tsx"), "utf8")

test("shell: the iPhone fix runs once and is undone on leaving", () => {
    assert.ok(layout().includes("useEffect(() => preventIOSAutoZoom(document, navigator), [])"))
})

test("phones: a sideways row of page pills, no menu button", () => {
    const src = layout()
    assert.ok(src.includes('className="md:hidden -mx-4 px-4 flex-1 min-w-0 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"'))
    assert.ok(src.includes('layoutId="admin-phone-nav-pill"'))
    for (const gone of ["mobileMenuOpen", "Toggle menu", "<Menu", "Back to Website"]) assert.ok(!src.includes(gone), gone)
    // Every page is in both rows, plus the website at the end of the phone row
    for (const label of ["Calendar", "Insights", "Expenses", "Dashboard", "Bookings", "Listing", "Emails"]) assert.ok(src.includes(`label: "${label}"`), label)
    assert.equal(src.split("{navItems.map(").length - 1, 2)
    assert.equal(src.split('href="/"').length - 1, 2, "Website: phones and desktop")
    // The open page is brought into view without scrolling the page itself
    assert.ok(src.includes("row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2"))
})

test("desktop: logo and the same pill nav as before; the top bar stays 64px so nothing below moves", () => {
    const src = layout()
    assert.ok(src.includes('<Link href="/admin/calendar" className="hidden md:flex items-center gap-2">'))
    assert.ok(src.includes('<nav className="hidden md:flex items-center gap-1">'))
    assert.ok(src.includes('layoutId="admin-nav-pill"'))
    assert.ok(src.includes('<div className="flex h-16 items-center justify-between">'))
    assert.ok(src.includes('<main className="flex-1 pt-16">{children}</main>'))
})
