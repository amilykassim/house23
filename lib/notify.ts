// Saving the admin's notifications, server side. Telling the admin is never
// worth failing the thing being told about: `notify` swallows its own errors,
// so a booking or a Pennywise expense is saved even if its notification isn't.

import { houses } from "@/lib/houses"
import { addNotifications, getAllBlockedDates, getHouseSettings, listBookings, pruneNotifications } from "@/lib/store"
import { fetchAirbnbAvailability } from "@/lib/airbnb-ical"
import { readHouseLinks } from "@/lib/airbnb-merge"
import { checkNotifications, type NotificationDraft } from "@/lib/notifications"
import type { FeedReadLike } from "@/lib/airbnb-feed-health"
import type { AirbnbEvent } from "@/lib/calendar-grid"
import { pushNotifications } from "@/lib/push"

/** Save these notifications and alert devices of the new ones; a failure is logged, never thrown. */
export async function notify(...drafts: NotificationDraft[]): Promise<void> {
    try {
        await pushNotifications(await addNotifications(drafts))
    } catch (error) {
        console.error("[notify]", error)
    }
}

/** Notifications are kept this many days. */
export const KEEP_DAYS = 90
/** The checks run at most this often (per server), however often the bell asks. */
export const CHECK_EVERY_MS = 60_000

let lastCheck = -Infinity

/** Whether the checks are due, and if so, counts them as run now. */
export function checksDue(now: number): boolean {
    if (now - lastCheck < CHECK_EVERY_MS) return false
    lastCheck = now
    return true
}

/** Forget when the checks last ran (tests). */
export function resetChecks(): void {
    lastCheck = -Infinity
}

/**
 * Look at bookings, Airbnb's calendars and the calendar link's reads, and save
 * what they call for (lib/notifications.ts, checkNotifications). A house whose
 * Airbnb calendar can't be read is checked without it. Returns how many were new.
 */
export async function runChecks(now: number, fetchAirbnb = fetchAirbnbAvailability): Promise<number> {
    const slugs = houses.map((h) => h.slug)
    const [bookings, blocked, links, reads, feeds] = await Promise.all([
        listBookings(),
        getAllBlockedDates(),
        getHouseSettings<unknown>("airbnb-links"),
        getHouseSettings<FeedReadLike[]>("feed-reads"),
        Promise.all(slugs.map((h) => fetchAirbnb(h).then((r) => [h, r?.events ?? []] as const, () => null))),
    ])
    const airbnb: Record<string, AirbnbEvent[]> = {}
    for (const f of feeds) if (f) airbnb[f[0]] = f[1]
    const drafts = checkNotifications({
        bookings,
        airbnb,
        blocked,
        links: Object.fromEntries(slugs.map((h) => [h, readHouseLinks(links[h]).links])),
        // No reads kept is what the Calendar warns about too
        reads: Object.fromEntries(slugs.map((h) => [h, Array.isArray(reads[h]) ? reads[h] : []])),
        houses: slugs,
        now,
    })
    const added = await addNotifications(drafts)
    await pruneNotifications(KEEP_DAYS)
    // Only the new ones: a check run again alerts nobody twice
    await pushNotifications(added)
    return added.length
}
