// The back office's service worker: shows push alerts (lib/push.ts sends them)
// and opens the right page when one is tapped. Registered by the bell
// (components/admin-notifications.tsx) for /admin/ only.

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
    let data = {}
    try {
        data = event.data ? event.data.json() : {}
    } catch {
        data = { body: event.data ? event.data.text() : "" }
    }
    const title = data.title || "Velstays"
    event.waitUntil(
        Promise.all([
            self.registration.showNotification(title, {
                body: data.body || "",
                tag: data.tag || undefined,
                data: { url: data.url || "/admin/calendar" },
                icon: "/icon-admin-192.png",
                badge: "/icon-admin-192.png",
            }),
            // An open admin page refreshes its bell
            self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => list.forEach((c) => c.postMessage({ type: "notifications-changed" }))),
        ])
    )
})

self.addEventListener("notificationclick", (event) => {
    event.notification.close()
    const url = new URL((event.notification.data && event.notification.data.url) || "/admin/calendar", self.location.origin).href
    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
            const open = list.find((c) => new URL(c.url).pathname.startsWith("/admin"))
            if (open) return open.focus().then((c) => (c || open).navigate(url))
            return self.clients.openWindow(url)
        })
    )
})
