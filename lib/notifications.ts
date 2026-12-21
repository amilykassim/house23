// The admin's in-app notifications: what each one says, worked out from plain
// data so it can be tested without a database or a browser. Saving them is in
// lib/store.ts; the checks that run when the bell asks are in lib/notify.ts.
//
// Every notification has a `key` naming what it is about. Saving one whose key
// is already there does nothing, so a check can run again and again and an
// event is told once.

import { houses } from "./houses"
import { formatRwf } from "./currency"
import { stayNights } from "./date-ranges"
import { buildStays, doubleBookings, type AirbnbEvent, type CalendarBooking, type CalendarStay } from "./calendar-grid"
import { feedSilence, type FeedReadLike } from "./airbnb-feed-health"

export const NOTIFICATION_KINDS = ["booking-request", "airbnb-clash", "feed-silent", "check-in", "check-out", "expense"] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** A notification to save: the database gives it its id and time. */
export interface NotificationDraft {
    key: string
    kind: NotificationKind
    title: string
    body: string
    href: string
    /** The day the notification is about: "{day}" in the title or body is said relative to today when shown */
    day?: string
}

/** A saved notification, as the bell shows it. */
export interface AdminNotification {
    id: number
    kind: NotificationKind
    title: string
    body: string
    href: string
    /** See NotificationDraft.day; null when the words carry no "{day}" */
    day: string | null
    createdAt: string
    read: boolean
}

// ── Wording ───────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const parts = (key: string) => ({ y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)) - 1, d: Number(key.slice(8, 10)) })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export const houseName = (slug: string) => houses.find((h) => h.slug === slug)?.name ?? slug

/** "Tue 22 Dec" */
export function dayName(key: string): string {
    const { y, m, d } = parts(key)
    return `${WEEKDAYS[new Date(Date.UTC(y, m, d)).getUTCDay()]} ${d} ${MONTHS[m]}`
}

const FULL_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const dayNumber = (key: string) => Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000)

/**
 * A day as people say it, from `today`: "today", "tomorrow", "yesterday",
 * "Thursday" within the week ahead, "next Mon 28 Dec" the week after,
 * otherwise "Mon 4 Jan".
 */
export function relativeDay(key: string, today: string): string {
    const diff = dayNumber(key) - dayNumber(today)
    if (diff === 0) return "today"
    if (diff === 1) return "tomorrow"
    if (diff === -1) return "yesterday"
    const { y, m, d } = parts(key)
    if (diff >= 2 && diff <= 6) return FULL_WEEKDAYS[new Date(Date.UTC(y, m, d)).getUTCDay()]
    if (diff >= 7 && diff <= 13) return `next ${dayName(key)}`
    return dayName(key)
}

/** A notification's title and body with "{day}" said relative to `today`. */
export function wording(n: { title: string; body: string; day?: string | null }, today: string): { title: string; body: string } {
    if (!n.day) return { title: n.title, body: n.body }
    const word = relativeDay(n.day, today)
    return { title: n.title.split("{day}").join(word), body: n.body.split("{day}").join(word) }
}

/** The day in Kigali as "yyyy-MM-dd": the houses' own day, whatever the server's clock. */
export function kigaliDay(now: number): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now))
}

/** When a notification came, as the bell shows it: "now", "4 min", "2 h", "Yesterday", "18 Dec". */
export function ago(createdAt: string, now: number): string {
    const then = Date.parse(createdAt)
    if (Number.isNaN(then)) return ""
    const minutes = Math.floor((now - then) / 60_000)
    if (minutes < 1) return "now"
    if (minutes < 60) return `${minutes} min`
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`
    const today = kigaliDay(now)
    const day = kigaliDay(then)
    const yesterday = kigaliDay(Date.parse(`${today}T12:00:00Z`) - 24 * 3_600_000)
    if (day === yesterday) return "Yesterday"
    const { m, d } = parts(day)
    return `${d} ${MONTHS[m]}`
}

/** Where a notification about a booking opens it: the Calendar, on that stay. */
export const calendarHref = (bookingId: string) => `/admin/calendar?booking=${encodeURIComponent(bookingId)}`
/** The Calendar showing one house. */
export const houseHref = (house: string) => `/admin/calendar?view=${encodeURIComponent(house)}`

/** What the Calendar opens from its address: a booking, or one house. */
export function readCalendarTarget(search: string, houseSlugs: string[]): { booking: string } | { view: string } | null {
    const q = new URLSearchParams(search)
    const booking = q.get("booking")
    if (booking) return { booking }
    const view = q.get("view")
    if (view && houseSlugs.includes(view)) return { view }
    return null
}

/** Sent when a notification opens a Calendar link while the Calendar is already open. */
export const CALENDAR_TARGET_EVENT = "velstays:calendar-target"

// ── Events told as they happen ────────────────────────────────

/** A guest booked on the website: the booking waits for the admin. */
export function bookingRequestNotice(b: { id: string; house: string; guestName: string; checkIn: string; checkOut: string; nights: number; totalRwf: number }): NotificationDraft {
    const bits = [b.guestName, "from {day}", plural(b.nights, "night")]
    if (b.totalRwf > 0) bits.push(formatRwf(b.totalRwf))
    return {
        key: `booking:${b.id}`,
        kind: "booking-request",
        title: `Booking request · ${houseName(b.house)}`,
        body: bits.join(" · "),
        href: calendarHref(b.id),
        day: b.checkIn,
    }
}

/** An expense came in from Pennywise. `id` is its row id, "PW-<uuid>". */
export function expenseNotice(e: { id: string; house: string; category: string; amountRwf: number }): NotificationDraft {
    const where = e.house === "all" ? "All houses" : houseName(e.house)
    return {
        key: `expense:${e.id}`,
        kind: "expense",
        title: "Expense from Pennywise",
        body: `${e.category} · ${where} · ${formatRwf(e.amountRwf)}`,
        href: "/admin/expenses",
    }
}

// ── Checks: what the state of things calls for now ────────────

export interface CheckInput {
    bookings: CalendarBooking[]
    /** Each house's Airbnb events; a house whose feed couldn't be read is left out */
    airbnb: Record<string, AirbnbEvent[]>
    blocked: Record<string, string[]>
    /** Airbnb reservations merged with a booking: event key to booking id, per house */
    links: Record<string, Record<string, string>>
    /** Downloads of each house's calendar link; a house whose reads couldn't be loaded is left out */
    reads: Record<string, FeedReadLike[]>
    houses: string[]
    now: number
}

const isAirbnb = (s: CalendarStay) => s.kind === "reserved"
const who = (s: CalendarStay) => (isAirbnb(s) ? "Airbnb guest" : s.guestName || "Guest")

/**
 * The notifications the present state calls for: double bookings still to
 * come, Airbnb gone quiet on a calendar link, and arrivals and departures
 * today or tomorrow. Keys are stable, so the same state gives the same keys.
 */
export function checkNotifications(input: CheckInput): NotificationDraft[] {
    const today = kigaliDay(input.now)
    const tomorrow = kigaliDay(Date.parse(`${today}T12:00:00Z`) + 24 * 3_600_000)
    const stays = buildStays({ bookings: input.bookings, airbnb: input.airbnb, blocked: input.blocked, houses: input.houses, links: input.links })
    const out: NotificationDraft[] = []

    // Double bookings with a night still to come
    for (const c of doubleBookings(stays)) {
        if (!(c.to > today)) continue
        const website = [c.first, c.second].find((s) => s.kind === "website")
        const withAirbnb = isAirbnb(c.first) || isAirbnb(c.second)
        out.push({
            key: `clash:${c.house}:${[c.first.id, c.second.id].sort().join("|")}`,
            kind: "airbnb-clash",
            title: `Double booking on ${houseName(c.house)}`,
            body: `From {day} · ${plural(c.nights, "night")} · ${withAirbnb ? "overlaps an Airbnb reservation" : "two bookings share these nights"}`,
            href: website ? calendarHref(website.id) : houseHref(c.house),
            day: c.from,
        })
    }

    // Airbnb not reading a house's calendar link: once per quiet spell, named by the last read
    for (const house of input.houses) {
        const reads = input.reads[house]
        if (!reads) continue
        const silence = feedSilence(reads, input.now)
        if (!silence) continue
        const last = reads.filter((r) => /airbnb/i.test(r.userAgent)).map((r) => r.at).sort().pop()
        out.push({
            key: `feed-silent:${house}:${last ?? "never"}`,
            kind: "feed-silent",
            title: `Airbnb isn't reading ${houseName(house)}'s calendar`,
            body: silence.hours === null ? "No read by Airbnb on record" : silence.hours >= 48 ? `Last read ${Math.floor(silence.hours / 24)} days ago` : `Last read ${silence.hours} hours ago`,
            href: houseHref(house),
        })
    }

    // Arrivals and departures today or tomorrow: confirmed bookings and Airbnb guests
    for (const s of stays) {
        const counts = (s.kind === "website" && s.status === "confirmed") || isAirbnb(s)
        if (!counts) continue
        const nights = stayNights(s.checkIn, s.checkOut).length
        const href = s.kind === "website" ? calendarHref(s.id) : houseHref(s.house)
        if (s.checkIn === today || s.checkIn === tomorrow) {
            const bits = [who(s)]
            if (s.guests) bits.push(plural(s.guests, "guest"))
            bits.push(plural(nights, "night"))
            out.push({
                key: `check-in:${s.id}:${s.checkIn}`,
                kind: "check-in",
                title: `Check-in {day} · ${houseName(s.house)}`,
                body: bits.join(" · "),
                href,
                day: s.checkIn,
            })
        }
        if (s.checkOut === today || s.checkOut === tomorrow) {
            out.push({
                key: `check-out:${s.id}:${s.checkOut}`,
                kind: "check-out",
                title: `Check-out {day} · ${houseName(s.house)}`,
                body: `${who(s)} · ${plural(nights, "night")}`,
                href,
                day: s.checkOut,
            })
        }
    }
    return out
}
