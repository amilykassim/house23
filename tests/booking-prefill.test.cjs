// lib/booking-prefill.ts: the Calendar opening Add booking with a stay filled in.
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const p = require("../lib/booking-prefill.ts")

const HOUSES = ["house-23", "house-22"]

test("the link carries house and dates, and Add booking reads back the same", () => {
    const href = p.addBookingHref("house-22", "2026-12-26", "2026-12-28")
    assert.equal(href, "/admin/add?house=house-22&checkIn=2026-12-26&checkOut=2026-12-28")
    assert.deepEqual(p.readBookingPrefill(href.slice(href.indexOf("?")), HOUSES), { house: "house-22", checkIn: "2026-12-26", checkOut: "2026-12-28" })
})

test("nothing is filled in from a plain visit, an unknown house, bad dates or checkout not after check-in", () => {
    assert.equal(p.readBookingPrefill("", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-99&checkIn=2026-12-26&checkOut=2026-12-28", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-02-30&checkOut=2026-03-02", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-12-28&checkOut=2026-12-28", HOUSES), null)
    assert.equal(p.readBookingPrefill("?house=house-23&checkIn=2026-12-26", HOUSES), null)
})
