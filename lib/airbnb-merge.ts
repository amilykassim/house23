// Merging a website booking with the Airbnb reservation of the same guest,
// and the other ways the Calendar resolves an Airbnb double booking. Kept
// apart from the route and the page so the rules can be tested alone.
//
// What is stored, per house (house setting "airbnb-links"):
//   links:     Airbnb event key ("start:end") → the booking that stands for it
//   dismissed: "Not available" event keys left open on the website on purpose
// Airbnb's calendar link gives dates only, so an event is known by its dates.
// If Airbnb moves a merged stay, its key changes and the clash shows again.

import { daysBetween } from "./calendar-grid"

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface HouseLinks {
    links: Record<string, string>
    dismissed: string[]
}

/** A stored value made safe to use: unknown shapes read as nothing stored. */
export function readHouseLinks(value: unknown): HouseLinks {
    const v = (value && typeof value === "object" ? value : {}) as Partial<HouseLinks>
    const links: Record<string, string> = {}
    if (v.links && typeof v.links === "object") {
        for (const [k, id] of Object.entries(v.links)) if (typeof id === "string" && isEventKey(k)) links[k] = id
    }
    const dismissed = Array.isArray(v.dismissed) ? v.dismissed.filter((k): k is string => typeof k === "string" && isEventKey(k)) : []
    return { links, dismissed: Array.from(new Set(dismissed)).sort() }
}

export const isEventKey = (k: string) => /^\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/.test(k) && k.slice(0, 10) < k.slice(11)

/** Link `key` to `bookingId`; a booking stands for one Airbnb event at most, so its other links go. */
export function withLink(current: HouseLinks, key: string, bookingId: string): HouseLinks {
    const links = Object.fromEntries(Object.entries(current.links).filter(([, id]) => id !== bookingId))
    links[key] = bookingId
    return { links, dismissed: current.dismissed }
}

/**
 * Whether `bookingId` stands for an Airbnb reservation (is merged with one).
 * Its dates are then Airbnb's: the server refuses to move them until it is unlinked.
 */
export function isLinked(current: HouseLinks, bookingId: string): boolean {
    return Object.values(current.links).includes(bookingId)
}

/** Every link of `bookingId` removed. */
export function withoutBooking(current: HouseLinks, bookingId: string): HouseLinks {
    return { links: Object.fromEntries(Object.entries(current.links).filter(([, id]) => id !== bookingId)), dismissed: current.dismissed }
}

export function withDismissed(current: HouseLinks, key: string, dismissed: boolean): HouseLinks {
    const set = new Set(current.dismissed)
    if (dismissed) set.add(key)
    else set.delete(key)
    return { links: current.links, dismissed: Array.from(set).sort() }
}

// ── Money ─────────────────────────────────────────────────────

/** Nights paid for: free nights don't count, and a stay keeps at least one paid night (as when moving a booking). */
export function paidNights(nights: number, freeNights = 0): number {
    const free = Math.min(Math.max(freeNights, 0), nights - 1)
    return Math.max(1, nights - free)
}

export interface MergeBooking {
    nights: number
    freeNights?: number
    totalRwf: number
}

/** What the booking was paid a night, in francs, rounded: what the merge card fills in. */
export function nightlyRwf(b: MergeBooking): number {
    return Math.round(b.totalRwf / paidNights(b.nights, b.freeNights))
}

/**
 * The merged booking's total in francs. With the price left as it was
 * (`priceRwf` null) and the same number of nights, the total stays exactly
 * as paid; with other nights it follows the old nightly rate. A price typed
 * in sets the rate.
 */
export function mergeTotal(args: { booking: MergeBooking; checkIn: string; checkOut: string; priceRwf: number | null }): number {
    const nights = daysBetween(args.checkIn, args.checkOut)
    const paid = paidNights(nights, args.booking.freeNights)
    if (args.priceRwf === null) {
        if (nights === args.booking.nights) return args.booking.totalRwf
        return Math.round((args.booking.totalRwf / paidNights(args.booking.nights, args.booking.freeNights)) * paid)
    }
    return Math.round(args.priceRwf * paid)
}

/** A typed amount like "73,125" or "73 125 RWF" as a number; null when it isn't one above 0. */
export function parseRwf(text: string): number | null {
    const digits = text.replace(/[^\d.]/g, "")
    const n = Number(digits)
    return digits !== "" && Number.isFinite(n) && n > 0 ? n : null
}

// ── Requests ──────────────────────────────────────────────────

export interface MergeRequest {
    house: string
    /** The Airbnb event */
    start: string
    end: string
    bookingId: string
    /** The dates the merged booking keeps */
    checkIn: string
    checkOut: string
    guestName: string
    guests: number
    totalRwf: number
}

async function send<T>(fetcher: Fetch, url: string, method: string, body: unknown): Promise<T> {
    const res = await fetcher(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : `Request failed (${res.status})`)
    return data as T
}

/** Every house's links and dismissals. */
export async function readAirbnbLinks(fetcher: Fetch): Promise<Record<string, HouseLinks>> {
    const res = await fetcher("/api/airbnb-links")
    if (!res.ok) throw new Error(`Airbnb links: ${res.status}`)
    const data = await res.json()
    return Object.fromEntries(Object.entries((data?.houses ?? {}) as Record<string, unknown>).map(([h, v]) => [h, readHouseLinks(v)]))
}

/** Merge a booking with an Airbnb reservation. Resolves to the saved booking and the house's links; rejects with the server's reason. */
export function postMerge<B>(fetcher: Fetch, body: MergeRequest) {
    return send<{ booking: B; house: string; links: HouseLinks }>(fetcher, "/api/airbnb-links", "POST", { action: "merge", ...body })
}

export interface DetailsRequest {
    house: string
    /** The Airbnb reservation's dates: the booking keeps them */
    start: string
    end: string
    guestName: string
    guests: number
    guestPhone: string
    totalRwf: number
    note: string
}

/** Record (first time) or update the guest of an Airbnb reservation. No email goes out. */
export function postDetails<B>(fetcher: Fetch, body: DetailsRequest) {
    return send<{ booking: B; house: string; links: HouseLinks }>(fetcher, "/api/airbnb-links", "POST", { action: "details", ...body })
}

export function postUnlink(fetcher: Fetch, house: string, bookingId: string) {
    return send<{ house: string; links: HouseLinks }>(fetcher, "/api/airbnb-links", "POST", { action: "unlink", house, bookingId })
}

export function postDismiss(fetcher: Fetch, house: string, key: string, dismissed: boolean) {
    const [start, end] = key.split(":")
    return send<{ house: string; links: HouseLinks }>(fetcher, "/api/airbnb-links", "POST", { action: dismissed ? "dismiss" : "undismiss", house, start, end })
}

/** Cancel a booking without telling the guest: no email goes out. */
export function cancelBookingSilently<B>(fetcher: Fetch, id: string) {
    return send<{ booking: B }>(fetcher, "/api/bookings", "PATCH", { id, status: "cancelled", silent: true })
}
