// The Listing page panels: Photo order starts closed (no photo is downloaded
// until it is opened, and then only the first few), and Pricing shows one
// house at a time behind the house switch, House 23 first. Rendered to HTML,
// no browser.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const { houses } = require("../lib/houses.ts")
const { PhotoOrderManager, previewPhotos, PREVIEW_COUNT } = require("../components/photo-order-manager.tsx")
const { PricingManager, PricingHouse } = require("../components/pricing-manager.tsx")

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ")

// Any fetch while rendering would mean data or photos load before the panel is opened
function withFetchSpy(fn) {
    const calls = []
    const original = global.fetch
    global.fetch = (...args) => {
        calls.push(args[0])
        return new Promise(() => {})
    }
    try {
        return { result: fn(), calls }
    } finally {
        global.fetch = original
    }
}

test("photo order: closed at first, with no photo, no house thumbnail and no request", () => {
    const { result: html, calls } = withFetchSpy(() => renderToStaticMarkup(React.createElement(PhotoOrderManager)))
    assert.ok(text(html).includes("Photo Order & Categories"), "the header is still there")
    assert.ok(/aria-expanded="false"/.test(html), "the header is a closed toggle")
    assert.ok(!html.includes("<img"), "no image is in the page while closed")
    assert.ok(!text(html).includes("Filter by category"))
    assert.ok(!text(html).includes("Save"), "Save shows only once opened (or with unsaved changes)")
    assert.equal(calls.length, 0)
})

test("photo order preview: the first 10, then every photo once asked", () => {
    const eighteen = Array.from({ length: 18 }, (_, i) => ({ src: `/p${i}.jpg` }))
    assert.equal(PREVIEW_COUNT, 10)
    assert.deepEqual(previewPhotos(eighteen, false), eighteen.slice(0, 10))
    assert.equal(previewPhotos(eighteen, true), eighteen, "show all: the very same list, order kept")
})

test("photo order preview: a short list (a category filter) is shown whole, and the list is not changed", () => {
    const three = [{ src: "a" }, { src: "b" }, { src: "c" }]
    assert.deepEqual(previewPhotos(three, false), three)
    const ten = Array.from({ length: 10 }, (_, i) => ({ src: `${i}` }))
    assert.equal(previewPhotos(ten, false).length, 10, "exactly 10: nothing hidden")
    const before = JSON.stringify(three)
    previewPhotos(three, false, 1)
    assert.equal(JSON.stringify(three), before)
})

test("pricing: closed at first, header only (no switch, no house photo, no prices)", () => {
    const { result: html, calls } = withFetchSpy(() => renderToStaticMarkup(React.createElement(PricingManager)))
    const t = text(html)
    assert.ok(t.includes("Pricing"))
    assert.ok(/aria-expanded="false"[^>]*aria-controls="pricing-body"/.test(html), "the header is a closed toggle")
    assert.ok(!html.includes('id="pricing-body"'))
    assert.ok(!t.includes("House 23") && !t.includes("House 22"), "no house switch while closed")
    assert.ok(!html.includes("<img"))
    assert.equal(calls.length, 0)
})

test("pricing, opened: the house switch, with House 23 picked first", () => {
    assert.equal(houses[0].slug, "house-23", "House 23 is the first house")
    const { result: html } = withFetchSpy(() => renderToStaticMarkup(React.createElement(PricingManager, { defaultOpen: true })))
    assert.ok(/aria-expanded="true"/.test(html))
    assert.ok(/aria-pressed="true"[^>]*>(<span[^>]*><\/span>)?<span[^>]*>House 23</.test(html), "House 23 selected")
    assert.ok(/aria-pressed="false"[^>]*>(<span[^>]*><\/span>)?<span[^>]*>House 22</.test(html), "House 22 one tap away")
    assert.ok(html.includes('aria-label="Loading prices"'), "loading shows placeholders, not both houses")
})

const pricing = { pricePerNight: 51, cleaningFee: 10, serviceFee: 0, airbnbPricePerNight: 70 }
const house23 = houses.find((h) => h.slug === "house-23")
const idle = { field: null, value: "", saving: false, onEdit() {}, onChange() {}, onSave() {}, onCancel() {} }

test("pricing house: one house, the nightly rate up top with francs, then the other three figures", () => {
    const html = renderToStaticMarkup(React.createElement(PricingHouse, { house: house23, pricing, edit: idle }))
    const t = text(html)
    assert.ok(t.includes("House 23"))
    assert.ok(!t.includes("House 22"), "only the picked house")
    assert.ok(t.includes("Kicukiro - Kigali, Rwanda"))
    assert.ok(t.includes("27% less than Airbnb"))
    assert.ok(/Nightly rate .*\$51 \/ night .*≈ 75,021 RWF/.test(t))
    assert.ok(/Cleaning fee \$10 .*Service fee \$0 .*Airbnb price \$70/.test(t), "order kept")
    assert.equal((html.match(/<img/g) || []).length, 1, "one house photo")
})

test("pricing house: no savings badge when direct is not cheaper", () => {
    const html = renderToStaticMarkup(React.createElement(PricingHouse, { house: house23, pricing: { ...pricing, airbnbPricePerNight: 51 }, edit: idle }))
    assert.ok(!text(html).includes("less than Airbnb"))
})

test("pricing house: editing a figure opens a field whose focus is a black border, no ring", () => {
    const edit = { ...idle, field: "cleaningFee", value: "12" }
    const html = renderToStaticMarkup(React.createElement(PricingHouse, { house: house23, pricing, edit }))
    const input = html.match(/<input[^>]*>/g)
    assert.equal(input.length, 1, "only the edited figure becomes a field")
    assert.ok(input[0].includes('value="12"'))
    assert.ok(input[0].includes('aria-label="Cleaning fee"'))
    assert.ok(input[0].includes("focus:border-[#222222]"))
    assert.ok(!/ring/.test(input[0]))
    assert.ok(text(html).includes("$51"), "other figures still show")
})

test("guide access: closed at first, header only (no Add Code, no codes, no bulk delete)", () => {
    const { GuideAccessManager } = require("../components/guide-access-manager.tsx")
    const { result: html } = withFetchSpy(() => renderToStaticMarkup(React.createElement(GuideAccessManager)))
    const t = text(html)
    assert.ok(t.includes("House Guide Access"))
    assert.ok(/aria-expanded="false"[^>]*aria-controls="guide-access-body"/.test(html), "the header is a closed toggle")
    assert.ok(!html.includes('id="guide-access-body"'), "the body is not in the page")
    assert.ok(!t.includes("Add Code"))
    assert.ok(!t.includes("Delete all"))
    assert.ok(!t.includes("0 active"), "no count flashes as 0 while the codes load")
})
