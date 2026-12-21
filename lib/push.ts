// Push alerts: the admin's notifications sent to every device that turned
// alerts on (a phone with the admin added to its Home Screen, or a computer's
// browser), so they arrive with the app closed and the phone locked.
//
// The keys that sign them (VAPID) are made once and kept in the database
// (app_settings 'vapid'), so nothing has to be set up on the server.

import webpush from "web-push"
import { deletePushSubscription, getOrCreateAppSetting, listPushSubscriptions, type PushSubscriptionRow } from "@/lib/store"
import { kigaliDay, wording, type NotificationDraft } from "@/lib/notifications"

export interface VapidKeys {
    publicKey: string
    privateKey: string
}

/** Who sends the alerts, as push services ask: the site. */
const SUBJECT = "https://www.velstays.com"

/** The push keys, made on first use. */
export function getVapidKeys(): Promise<VapidKeys> {
    return getOrCreateAppSetting<VapidKeys>("vapid", () => webpush.generateVAPIDKeys())
}

/** What the device shows: the notification's words, where a tap opens, and a tag so the same one replaces itself. */
export function pushPayload(n: NotificationDraft, now = Date.now()): string {
    const { title, body } = wording(n, kigaliDay(now))
    return JSON.stringify({ title, body, url: n.href || "/admin/calendar", tag: n.key })
}

type Send = (sub: PushSubscriptionRow, payload: string, keys: VapidKeys) => Promise<unknown>

const sendWithWebPush: Send = (sub, payload, keys) =>
    webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
        vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
        // A phone that is off gets it when it comes back, for up to a day
        TTL: 24 * 60 * 60,
        urgency: "high",
        timeout: 8000,
    })

let send: Send = sendWithWebPush

/** Swap how alerts go out (tests); with no argument, back to web-push. */
export function setPushSender(fn?: Send): void {
    send = fn ?? sendWithWebPush
}

/** A push service saying the device is gone for good: unsubscribed, expired or uninstalled. */
const gone = (error: unknown) => {
    const status = (error as { statusCode?: number })?.statusCode
    return status === 404 || status === 410
}

/**
 * Send these notifications to every device. A device that is gone is
 * forgotten; any other failure is logged. Never throws. Returns how many sends went out.
 */
export async function pushNotifications(drafts: NotificationDraft[]): Promise<number> {
    if (drafts.length === 0) return 0
    try {
        const subs = await listPushSubscriptions()
        if (subs.length === 0) return 0
        const keys = await getVapidKeys()
        let sent = 0
        await Promise.all(
            subs.flatMap((sub) =>
                drafts.map(async (n) => {
                    try {
                        await send(sub, pushPayload(n), keys)
                        sent++
                    } catch (error) {
                        if (gone(error)) await deletePushSubscription(sub.endpoint).catch(() => {})
                        else console.error("[push]", (error as Error)?.message ?? error)
                    }
                })
            )
        )
        return sent
    } catch (error) {
        console.error("[push]", error)
        return 0
    }
}
