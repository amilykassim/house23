// A guest's own booking on the website: the dates, the money, the checks on
// what they type, and what is sent to /api/bookings. No React, so the tests
// can read it; components/stay/ shows it.

import { settleGuestStay, stayHasTakenNight } from "@/lib/date-ranges"
import { USD_TO_RWF } from "@/lib/currency"

export const WHATSAPP_NUMBER = "250788459885"
export const MOMO_CODE = "*182*8*1*1771031#"
/** The cleaning fee is only charged from this many nights */
export const CLEANING_FROM_NIGHTS = 3

const DAY_MS = 24 * 60 * 60 * 1000
const KEY = /^\d{4}-\d{2}-\d{2}$/
const toUtc = (key: string) => Date.parse(`${key}T00:00:00Z`)
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

// ---------- days, always as yyyy-MM-dd ----------

/** The day it is where the guest is. */
export function dayKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
export const addDays = (key: string, n: number) => new Date(toUtc(key) + n * DAY_MS).toISOString().slice(0, 10)
export const nightsBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS)

const parts = (key: string) => {
    const [y, m, d] = key.split("-").map(Number)
    return { y, m: m - 1, d }
}
/** "15 Jan" */
export const shortDay = (key: string) => `${parts(key).d} ${MONTHS[parts(key).m].slice(0, 3)}`
/** "15 – 18 Jan" */
export const shortSpan = (from: string, to: string) =>
    from.slice(0, 7) === to.slice(0, 7) ? `${parts(from).d} – ${shortDay(to)}` : `${shortDay(from)} – ${shortDay(to)}`
/** "15 January 2027" */
export const longDay = (key: string) => `${parts(key).d} ${MONTHS[parts(key).m]} ${parts(key).y}`
/** "Fri, Jan 15, 2027" */
const messageDay = (key: string) =>
    `${SHORT_DAYS[new Date(toUtc(key)).getUTCDay()]}, ${MONTHS[parts(key).m].slice(0, 3)} ${parts(key).d}, ${parts(key).y}`

/** A month for the calendar: its name, its days, and the blanks before the 1st (weeks start on Monday). `month` counts from 0 and may run past 11. */
export function monthOf(year: number, month: number): { title: string; lead: number; days: string[] } {
    const first = new Date(Date.UTC(year, month, 1))
    const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    const start = first.toISOString().slice(0, 10)
    return {
        title: `${MONTHS[first.getUTCMonth()]} ${first.getUTCFullYear()}`,
        lead: (first.getUTCDay() + 6) % 7,
        days: Array.from({ length: count }, (_, i) => addDays(start, i)),
    }
}

// ---------- picking the dates ----------

export interface StayDates {
    from: string | null
    to: string | null
}

/**
 * What a tap on `day` makes of the dates. First the check-in, then the
 * checkout; a third tap starts again. A stay never runs over a taken night,
 * but the checkout may fall on one (the guest leaves that morning).
 * `said` is what to tell the guest when the tap could not do what they meant.
 */
export function tapDay(now: StayDates, day: string, taken: ReadonlySet<string>): StayDates & { said?: string } {
    if (now.from !== null && now.to === null && day > now.from) {
        const settled = settleGuestStay(now.from, day, day, taken)
        if (settled?.to) return settled
        // over a taken night: a free day becomes the new check-in, a taken one changes nothing
        return { ...(settled ?? now), said: "Those dates are not available" }
    }
    if (taken.has(day)) return { ...now, said: "That night is already booked" }
    return { from: day, to: null }
}

export const stayClashes = (d: StayDates, taken: ReadonlySet<string>) => !!d.from && !!d.to && stayHasTakenNight(d.from, d.to, taken)

/**
 * The dates and guests in an address: /house/house-23?checkIn=…&checkOut=…&guests=2.
 * Links to /book/… carry whole moments (2027-01-15T00:00:00.000Z), which are
 * read on the guest's own clock as that page did. Dates that are past, turned
 * round or not dates are left out.
 */
export function stayFromSearch(search: string, today: string, maxGuests: number): StayDates & { guests: number | null } {
    const q = new URLSearchParams(search)
    const read = (name: string) => {
        const v = q.get(name)
        if (!v) return null
        if (KEY.test(v)) return Number.isNaN(toUtc(v)) ? null : v
        const d = new Date(v)
        return Number.isNaN(d.getTime()) ? null : dayKey(d)
    }
    const from = read("checkIn")
    const to = read("checkOut")
    const ok = from !== null && to !== null && from >= today && to > from
    const guests = Math.round(Number(q.get("guests")))
    return { from: ok ? from : null, to: ok ? to : null, guests: guests >= 1 ? Math.min(guests, maxGuests) : null }
}

// ---------- the money ----------

export interface Rates {
    pricePerNight: number
    cleaningFee: number
    serviceFee: number
}
export interface Bill {
    nights: number
    subtotal: number
    cleaning: number
    service: number
    total: number
    totalRwf: number
}
export function billFor(d: StayDates, rates: Rates): Bill | null {
    if (!d.from || !d.to) return null
    const nights = nightsBetween(d.from, d.to)
    const subtotal = nights * rates.pricePerNight
    const cleaning = nights >= CLEANING_FROM_NIGHTS ? rates.cleaningFee : 0
    const total = subtotal + cleaning + rates.serviceFee
    return { nights, subtotal, cleaning, service: rates.serviceFee, total, totalRwf: total * USD_TO_RWF }
}
export const rwf = (amount: number) => amount.toLocaleString("en-US")

/** The cancellation policy (/cancellation-policy) as it stands for a stay booked today. */
export function cancelTerms(checkIn: string, today: string): { title: string; text: string } {
    const left = nightsBetween(today, checkIn)
    // a date is never broken over two lines
    const day = (n: number) => shortDay(addDays(checkIn, -n)).replace(" ", "\u00a0")
    const full = day(7)
    const half = day(3)
    if (left > 7) return { title: `Free cancellation before ${full}`, text: `Cancel before ${full} for a full refund, or before ${half} for half.` }
    if (left > 3) return { title: `Half back before ${half}`, text: `Cancel before ${half} and half comes back to you.` }
    return { title: "No refund this close", text: "Check-in is 3 days away or less, so this stay cannot be refunded." }
}

// ---------- what the guest types ----------

export interface GuestForm {
    name: string
    email: string
    phone: string
    requests: string
    tx: string
}
export const EMPTY_FORM: GuestForm = { name: "", email: "", phone: "", requests: "", tx: "" }
export type FormErrors = Partial<Record<keyof GuestForm, string>>

/** The checks the booking page has always made, in plain words. The email may be left out. */
export function checkGuest(f: GuestForm): FormErrors {
    const e: FormErrors = {}
    if (!f.name.trim()) e.name = "Tell us your name"
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = "That does not look like an email address"
    if (!f.phone.trim()) e.phone = "We need a number to reach you"
    else if (!/^(?:\+?250|0)?7[2389]\d{7}$/.test(f.phone.replace(/\s/g, ""))) e.phone = "Enter a Rwandan number, like 078X XXX XXX"
    return e
}
export function checkPayment(f: GuestForm): FormErrors {
    if (!f.tx.trim()) return { tx: "It is in the message MoMo sends you" }
    if (f.tx.trim().length < 10) return { tx: "It should be at least 10 characters" }
    return {}
}

// ---------- what is sent ----------

export interface StayRequest {
    house: string
    houseName: string
    from: string
    to: string
    guests: number
    rates: Rates
    form: GuestForm
}

/** The body /api/bookings expects from the website. */
export function bookingBody(r: StayRequest) {
    const bill = billFor(r, r.rates)!
    return {
        house: r.house,
        houseName: r.houseName,
        guestName: r.form.name.trim(),
        guestEmail: r.form.email.trim(),
        guestPhone: r.form.phone.trim(),
        checkIn: r.from,
        checkOut: r.to,
        nights: bill.nights,
        guests: r.guests,
        pricePerNight: r.rates.pricePerNight,
        cleaningFee: bill.cleaning,
        serviceFee: bill.service,
        total: bill.total,
        totalRwf: bill.totalRwf,
        momoTransactionId: r.form.tx.trim(),
        specialRequests: r.form.requests.trim(),
    }
}

/** The same booking as a WhatsApp message to the host. */
export function whatsappLink(r: StayRequest): string {
    const b = bookingBody(r)
    const lines = [
        `🏠 *New Booking Request - Velstays ${b.houseName}*`,
        "",
        "👤 *Guest Details*",
        `• Name: ${b.guestName}`,
        `• Phone: ${b.guestPhone}`,
        ...(b.guestEmail ? [`• Email: ${b.guestEmail}`] : []),
        "",
        "📅 *Stay Details*",
        `• Check-in: ${messageDay(b.checkIn)}`,
        `• Check-out: ${messageDay(b.checkOut)}`,
        `• Nights: ${b.nights}`,
        `• Guests: ${b.guests}`,
        "",
        "💰 *Payment Summary*",
        `• ${b.nights} nights × $${b.pricePerNight} = $${b.nights * b.pricePerNight}`,
        ...(b.cleaningFee > 0 ? [`• Cleaning fee: $${b.cleaningFee}`] : []),
        ...(b.serviceFee > 0 ? [`• Service fee: $${b.serviceFee}`] : []),
        `• *Total: ${rwf(b.totalRwf)} RWF* ($${b.total} at ${USD_TO_RWF} RWF/USD)`,
        "",
        `📱 *MoMo Transaction ID:* ${b.momoTransactionId}`,
        ...(b.specialRequests ? ["", "📝 *Special Requests:*", b.specialRequests] : []),
        "",
        "_Sent from Velstays website_",
    ]
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join("\n"))}`
}
