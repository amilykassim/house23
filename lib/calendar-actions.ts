// What the admin Calendar sends and reads, with `fetch` passed in so the
// requests can be tested without a server. Same endpoints and bodies as the
// Calendar page always used.

import type { AirbnbEvent } from "./calendar-grid"

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface FeedRead {
    at: string
    userAgent: string
}

/** Block or unblock nights of a house. Resolves to the house's blocked nights afterwards; rejects when the request fails. */
export async function postBlockedDates(fetcher: Fetch, house: string, dates: string[], action: "block" | "unblock", keepalive = false): Promise<string[]> {
    const res = await fetcher("/api/blocked-dates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ house, dates, action }),
        ...(keepalive ? { keepalive: true } : {}),
    })
    if (!res.ok) throw new Error(`Blocked dates: ${res.status}`)
    const data = await res.json()
    return Array.isArray(data.dates) ? data.dates : []
}

/** A house's nights blocked here (by hand and by confirmed bookings). */
export async function readBlockedDates(fetcher: Fetch, house: string): Promise<string[]> {
    const res = await fetcher(`/api/blocked-dates?house=${encodeURIComponent(house)}`)
    if (!res.ok) throw new Error(`Blocked dates: ${res.status}`)
    const data = await res.json()
    return Array.isArray(data.dates) ? data.dates : []
}

/**
 * A house's Airbnb calendar: the nights it takes and its events. Rejects when Airbnb can't be read.
 * `linked: false` only when the house has no Airbnb link (nothing is known about Airbnb then).
 */
export async function readAirbnb(fetcher: Fetch, house: string): Promise<{ dates: string[]; events: AirbnbEvent[]; linked?: false }> {
    const res = await fetcher(`/api/airbnb-sync?house=${encodeURIComponent(house)}`)
    if (!res.ok) throw new Error(`Airbnb: ${res.status}`)
    const data = await res.json()
    return {
        dates: Array.isArray(data.dates) ? data.dates : [],
        events: Array.isArray(data.events) ? data.events : [],
        ...(data.linked === false ? { linked: false as const } : {}),
    }
}

/** Every house's "Checked on Airbnb" ticks: booking id to the dates ticked. Rejects when they can't be read. */
export async function readAirbnbChecked(fetcher: Fetch): Promise<Record<string, Record<string, string>>> {
    const res = await fetcher("/api/airbnb-checked")
    if (!res.ok) throw new Error(`Checked on Airbnb: ${res.status}`)
    const data = await res.json()
    return data && typeof data.houses === "object" && data.houses ? data.houses : {}
}

/** Tick a booking as checked on Airbnb, or take the tick away. Resolves to its house's ticks; rejects when refused. */
export async function postAirbnbChecked(fetcher: Fetch, bookingId: string, checked: boolean): Promise<{ house: string; checked: Record<string, string> }> {
    const res = await fetcher("/api/airbnb-checked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId, checked }),
    })
    if (!res.ok) throw new Error(`Checked on Airbnb: ${res.status}`)
    return res.json()
}

/** The last downloads of a house's export link. Null when they can't be read. */
export async function readFeedReads(fetcher: Fetch, house: string): Promise<FeedRead[] | null> {
    try {
        const res = await fetcher(`/api/calendar/${encodeURIComponent(house)}/reads`)
        if (!res.ok) return null
        const data = await res.json()
        return Array.isArray(data.reads) ? data.reads : []
    } catch {
        return null
    }
}

/** The link Airbnb imports for a house. Reading it counts as a read, so the page only shows it. */
export const exportUrl = (origin: string, house: string) => `${origin}/api/calendar/${house}/ical`

/**
 * Unblock a run of nights with an Undo toast. The nights leave at once
 * (`remove`); Undo puts them back (`putBack`) and sends nothing; otherwise the
 * request goes out when the toast runs out, the server's list is applied
 * (`apply`), and a failure puts the nights back and says so (`failed`).
 */
export function unblockWithUndo(args: {
    house: string
    nights: string[]
    title: string
    description: string
    fetcher: Fetch
    undoable: (o: { title: string; description?: string; send: () => void; undo: () => void }) => unknown
    remove: () => void
    putBack: () => void
    apply: (dates: string[]) => void
    failed: () => void
}) {
    args.remove()
    args.undoable({
        title: args.title,
        description: args.description,
        undo: args.putBack,
        send: () => {
            postBlockedDates(args.fetcher, args.house, args.nights, "unblock", true)
                .then(args.apply)
                .catch(() => {
                    args.putBack()
                    args.failed()
                })
        },
    })
}
