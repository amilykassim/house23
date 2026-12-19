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
