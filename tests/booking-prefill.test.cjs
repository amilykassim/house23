// lib/booking-prefill.ts: links that open the Calendar's New booking form, and
// app/admin/add, the old Add booking address, now a redirect to them.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const p = require("../lib/booking-prefill.ts")

const HOUSES = ["house-23", "house-22"]

test("the link opens the Calendar with house and dates, and the form reads back the same", () => {
    const href = p.addBookingHref("house-22", "2026-12-26", "2026-12-28")
    assert.equal(href, "/admin/calendar?house=house-22&checkIn=2026-12-26&checkOut=2026-12-28")
    assert.deepEqual(p.readBookingPrefill(href.slice(href.indexOf("?")), HOUSES), { house: "house-22", checkIn: "2026-12-26", checkOut: "2026-12-28" })
    assert.equal(p.NEW_BOOKING_HREF, "/admin/calendar?add=1")
    assert.equal(p.readBookingPrefill("?add=1", HOUSES), null)
})

test("nothing is filled in from a plain visit, an unknown house, bad dates or checkout not after check-in", () => {
    assert.equal(p.readBookingPrefill("", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-99&checkIn=2026-12-26&checkOut=2026-12-28", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-02-30&checkOut=2026-03-02", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-12-28&checkOut=2026-12-28", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-12-26", HOUSES), null)
})

// Where /admin/add sends a visit (next/navigation's redirect throws with the target in its digest)
async function addPageGoesTo(params) {
    const page = require("../app/admin/add/page.tsx").default
    try {
        await page({ searchParams: Promise.resolve(params) })
    } catch (e) {
        const parts = String(e.digest || "").split(";")
        assert.equal(parts[0], "NEXT_REDIRECT")
        return parts.slice(2, -2).join(";")
    }
    assert.fail("/admin/add did not redirect")
}

test("old Add booking links still work: /admin/add redirects to the Calendar's form, keeping house and dates", async () => {
    assert.equal(await addPageGoesTo({}), "/admin/calendar?add=1")
    assert.equal(
        await addPageGoesTo({ house: "house-22", checkIn: "2026-12-26", checkOut: "2026-12-28" }),
        "/admin/calendar?house=house-22&checkIn=2026-12-26&checkOut=2026-12-28"
    )
    // Bad or partial dates open the empty form rather than wrong ones
    assert.equal(await addPageGoesTo({ house: "house-99", checkIn: "2026-12-26", checkOut: "2026-12-28" }), "/admin/calendar?add=1")
    assert.equal(await addPageGoesTo({ house: "house-23", checkIn: "2026-12-28", checkOut: "2026-12-26" }), "/admin/calendar?add=1")
})
