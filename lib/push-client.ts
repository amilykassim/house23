// The browser side of push alerts, as plain functions so they can be tested
// without a browser: whether this device can get them, and turning them on
// and off. The bell's "Alerts on this device" row uses these.

export const SW_URL = "/sw-admin.js"
export const SW_SCOPE = "/admin/"

/** Where this device stands. "install": an iPhone or iPad that needs the admin on its Home Screen first. */
export type PushState = "unsupported" | "install" | "denied" | "off" | "on"

interface Env {
    hasServiceWorker: boolean
    hasPushManager: boolean
    hasNotification: boolean
    permission: string
    /** Opened from the Home Screen (display-mode standalone, or iOS's navigator.standalone) */
    standalone: boolean
    userAgent: string
    subscribed: boolean
}

const isAppleMobile = (ua: string) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))

/** What the row says for this device. */
export function pushState(env: Env): PushState {
    if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) {
        // iPhone Safari gets push only once the site is opened from the Home Screen
        return isAppleMobile(env.userAgent) && !env.standalone ? "install" : "unsupported"
    }
    if (env.permission === "denied") return "denied"
    return env.subscribed && env.permission === "granted" ? "on" : "off"
}

/** A VAPID public key (base64url) as the bytes PushManager.subscribe wants. */
export function keyBytes(base64url: string): Uint8Array {
    const padded = base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4)
    const raw = atob(padded)
    return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const sendSubscription = (fetcher: Fetch, sub: PushSubscription) =>
    fetcher("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) }).then((r) => {
        if (!r.ok) throw new Error(`push POST ${r.status}`)
    })

/** This device's push subscription, if it has one (no permission prompt). */
export async function currentSubscription(): Promise<PushSubscription | null> {
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE)
    return (await reg?.pushManager.getSubscription()) ?? null
}

/**
 * Turn alerts on: ask permission (call from a tap), register the service
 * worker, subscribe, and save the device. Returns the state it ends in.
 */
export async function turnOn(fetcher: Fetch = fetch): Promise<PushState> {
    const permission = await Notification.requestPermission()
    if (permission !== "granted") return permission === "denied" ? "denied" : "off"
    const reg = await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE })
    await navigator.serviceWorker.ready
    const res = await fetcher("/api/push")
    if (!res.ok) throw new Error(`push GET ${res.status}`)
    const { publicKey } = await res.json()
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource }))
    await sendSubscription(fetcher, sub)
    return "on"
}

/** Turn alerts off on this device: unsubscribe and forget it on the server. */
export async function turnOff(fetcher: Fetch = fetch): Promise<PushState> {
    const sub = await currentSubscription()
    if (sub) {
        await fetcher("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {})
        await sub.unsubscribe()
    }
    return "off"
}

/** A device already on tells the server again, in case it was forgotten (a push service answered "gone"). */
export async function resync(fetcher: Fetch = fetch): Promise<void> {
    const sub = await currentSubscription()
    if (sub) await sendSubscription(fetcher, sub)
}
