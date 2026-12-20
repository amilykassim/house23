// components/admin-sheet.tsx: the phone bottom sheet.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { AdminSheet, useNarrow, NARROW_QUERY } = require("../components/admin-sheet.tsx")

const render = (open) => renderToStaticMarkup(React.createElement(AdminSheet, { open, onClose: () => {}, label: "Selected stay" }, React.createElement("p", null, "inside")))

test("closed: nothing on the page", () => {
    assert.equal(render(false), "")
})

test("open: a labelled modal dialog with a Close button and the content", () => {
    const html = render(true)
    assert.ok(html.includes('role="dialog"'))
    assert.ok(html.includes('aria-modal="true"'))
    assert.ok(html.includes('aria-label="Selected stay"'))
    assert.ok(html.includes('aria-label="Close"'))
    assert.ok(html.includes("<p>inside</p>"))
})

test("phone width means below Tailwind's md (768px); the server render assumes a wide screen", () => {
    assert.equal(NARROW_QUERY, "(max-width: 767px)")
    let seen
    function Probe() {
        seen = useNarrow()
        return null
    }
    renderToStaticMarkup(React.createElement(Probe))
    assert.equal(seen, false)
})

// On iPhone Safari an opacity fade (which Motion runs in the browser's animation engine)
// showed one wrong frame as it ended: the dim winked off on open and back on on close.
// The backdrop fades its colour instead, from clear to 40% black.
test("the backdrop fades its colour from clear, never its opacity", () => {
    const { BACKDROP_CLEAR, BACKDROP_DIM } = require("../components/admin-sheet.tsx")
    assert.equal(BACKDROP_CLEAR, "rgba(0, 0, 0, 0)")
    assert.equal(BACKDROP_DIM, "rgba(0, 0, 0, 0.4)")
    const backdrop = render(true).match(/<button[^>]*aria-hidden="true"[^>]*>/)[0]
    assert.ok(backdrop.includes("background-color:rgba(0, 0, 0, 0)"), backdrop)
    assert.ok(!backdrop.includes("opacity"), backdrop)
})

test("title: a heading under the handle when given; none otherwise (the stay sheet)", () => {
    const withTitle = renderToStaticMarkup(React.createElement(AdminSheet, { open: true, onClose: () => {}, label: "New booking", title: "New booking" }, React.createElement("p", null, "inside")))
    assert.match(withTitle, /<h2 class="w-full px-12 pt-3 pb-2.5 text-base font-bold text-foreground text-center truncate">New booking<\/h2>/)
    assert.ok(withTitle.includes('aria-label="Close"'))
    assert.ok(!render(true).includes("<h2"))
})
