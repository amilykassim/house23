// Push alerts, the pieces that need no database: what the bell's "Alerts on
// this device" row says for each device, the key in the form browsers want,
// the login page keeping an alert's link, and the files a phone installs.
process.env.DATABASE_URL = "postgresql://no-database-for-tests@localhost:1/none"
delete process.env.ADMIN_SESSION_SECRET
process.env.ADMIN_PASSCODE = "4821"
require("./helpers/ts-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
const { pushState, keyBytes } = require("../lib/push-client.ts")

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15"
const env = (over = {}) => ({ hasServiceWorker: true, hasPushManager: true, hasNotification: true, permission: "default", standalone: false, userAgent: MAC, subscribed: false, ...over })

test("device states: off, on, blocked, needs the Home Screen on iPhone, or not possible", () => {
    assert.equal(pushState(env()), "off")
    assert.equal(pushState(env({ permission: "granted", subscribed: true })), "on")
    // Allowed once but no subscription left: offer to turn on again
    assert.equal(pushState(env({ permission: "granted", subscribed: false })), "off")
    assert.equal(pushState(env({ permission: "denied" })), "denied")
    // iPhone Safari in a tab has no push at all until opened from the Home Screen
    assert.equal(pushState(env({ userAgent: IPHONE, hasPushManager: false, hasNotification: false })), "install")
    assert.equal(pushState(env({ userAgent: IPHONE, standalone: true })), "off")
    assert.equal(pushState(env({ userAgent: IPHONE, standalone: true, hasPushManager: false })), "unsupported")
    assert.equal(pushState(env({ hasServiceWorker: false })), "unsupported")
})

test("the public key as bytes: base64url, padding added", () => {
    const bytes = Uint8Array.from({ length: 65 }, (_, i) => (i * 37 + 4) % 256)
    const b64url = Buffer.from(bytes).toString("base64url")
    assert.ok(!b64url.includes("="))
    assert.deepEqual(Array.from(keyBytes(b64url)), Array.from(bytes))
})

test("signing in again after an alert keeps its link, query and all; plain pages as before", async () => {
    const { NextRequest } = require("next/server")
    const { middleware } = require("../middleware.ts")
    const res = await middleware(new NextRequest("http://localhost/admin/calendar?booking=BK-023"))
    assert.equal(res.status, 307)
    assert.equal(res.headers.get("location"), "http://localhost/admin-login?returnTo=%2Fadmin%2Fcalendar%3Fbooking%3DBK-023")
    const plain = await middleware(new NextRequest("http://localhost/admin/expenses"))
    assert.equal(plain.headers.get("location"), "http://localhost/admin-login?returnTo=%2Fadmin%2Fexpenses")
    // The app's own files are outside /admin/, so an installed app can load them signed out
    for (const file of ["/sw-admin.js", "/manifest-admin.webmanifest", "/icon-admin-192.png"]) {
        const r = await middleware(new NextRequest(`http://localhost${file}`))
        assert.equal(r.headers.get("location"), null, file)
    }
})

test("installable admin: manifest scoped to /admin/, icons there, linked from the admin shell", () => {
    const m = JSON.parse(read("public/manifest-admin.webmanifest"))
    assert.equal(m.start_url, "/admin/calendar")
    assert.equal(m.scope, "/admin/")
    assert.equal(m.display, "standalone")
    for (const icon of m.icons) assert.ok(fs.existsSync(path.join(__dirname, "../public", icon.src)), icon.src)
    const layout = read("app/admin/layout.tsx")
    assert.ok(layout.includes('<link rel="manifest" href="/manifest-admin.webmanifest" />'))
    assert.ok(layout.includes('<meta name="apple-mobile-web-app-capable" content="yes" />'))
    // The public site is not made an app
    assert.ok(!read("app/layout.tsx").includes("manifest"))
})

test("service worker: shows the alert with its words, opens its link on tap, refreshes an open bell", () => {
    const sw = read("public/sw-admin.js")
    assert.ok(sw.includes('self.addEventListener("push"'))
    assert.ok(sw.includes("self.registration.showNotification(title"))
    assert.ok(sw.includes('self.addEventListener("notificationclick"'))
    assert.ok(sw.includes("self.clients.openWindow(url)"))
    assert.ok(sw.includes('postMessage({ type: "notifications-changed" })'))
    const bell = read("components/admin-notifications.tsx")
    assert.ok(bell.includes('e.data?.type === "notifications-changed" && void load()'))
    assert.ok(bell.includes("<DeviceAlerts big={narrow} />"))
    assert.ok(read("lib/push-client.ts").includes('export const SW_SCOPE = "/admin/"'))
})

test("the morning check runs once a day at 07:00 in Kigali (05:00 UTC)", () => {
    assert.deepEqual(JSON.parse(read("vercel.json")).crons, [{ path: "/api/cron/notifications", schedule: "0 5 * * *" }])
})
