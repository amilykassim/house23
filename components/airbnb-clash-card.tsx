"use client"

import { useState } from "react"
import { format, parseISO } from "date-fns"
import { ExternalLink, Loader2, MailX } from "lucide-react"
import { daysBetween, type CalendarStay } from "@/lib/calendar-grid"
import { stayNights } from "@/lib/date-ranges"
import { formatRwf, formatUsd, USD_TO_RWF } from "@/lib/currency"
import { mergeTotal, nightlyRwf, parseRwf, type MergeBooking, type MergeRequest } from "@/lib/airbnb-merge"

// The cards the Calendar opens on an Airbnb stay that needs a decision:
// MergeCard for a website booking and an Airbnb reservation on the same
// nights, ClosedCard for nights closed on Airbnb that the website still sells.
// Nothing here emails the guest.

const day = (key: string) => format(parseISO(key), "MMM d")
const range = (a: string, b: string) => `${day(a)} – ${day(b)}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

const PRIMARY = "min-h-12 w-full rounded-full bg-foreground text-background text-[15px] font-bold flex items-center justify-center gap-2 hover:bg-foreground/85 disabled:opacity-45"
const OUTLINE = "min-h-11 w-full rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground flex items-center justify-center gap-2 hover:bg-[#F7F7F7] disabled:opacity-45"
const DANGER = "min-h-11 w-full rounded-full border border-[#A1261A] bg-card text-sm font-semibold text-[#A1261A] flex items-center justify-center gap-2 hover:bg-[#FFF0EE] disabled:opacity-45"
const FIELD = "rounded-xl border border-[#B0B0B0] bg-card px-3.5 py-2 flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground"
const FIELD_LABEL = "text-xs font-semibold text-foreground"
const FIELD_INPUT = "w-full bg-transparent text-[16px] text-foreground outline-none"
const LINK = "self-start min-h-8 text-sm font-semibold text-foreground underline underline-offset-4"

export const AIRBNB_RESERVATIONS = "https://www.airbnb.com/hosting/reservations"
export const AIRBNB_CALENDAR = "https://www.airbnb.com/hosting/calendar"

export interface MergeCardBooking extends MergeBooking {
    id: string
    guestName: string
    guests: number
    checkIn: string
    checkOut: string
}

function NoEmail() {
    return (
        <p className="flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground">
            <MailX aria-hidden="true" className="h-3.5 w-3.5" />
            No email goes to the guest, whichever you choose
        </p>
    )
}

export function MergeCard({
    house,
    houseLabel,
    booking,
    event,
    onMerge,
    onCancelOurs,
}: {
    house: string
    houseLabel: string
    booking: MergeCardBooking
    /** The Airbnb "Reserved" stay */
    event: CalendarStay
    onMerge: (request: MergeRequest) => Promise<void>
    onCancelOurs: () => Promise<void>
}) {
    const sameDates = booking.checkIn === event.checkIn && booking.checkOut === event.checkOut
    const [dates, setDates] = useState<"airbnb" | "ours">("airbnb")
    const [editing, setEditing] = useState(false)
    const [name, setName] = useState(booking.guestName)
    const [guestsText, setGuestsText] = useState(String(booking.guests || 1))
    const [priceText, setPriceText] = useState(String(nightlyRwf(booking)))
    const [priceTouched, setPriceTouched] = useState(false)
    const [other, setOther] = useState(false)
    const [confirmCancel, setConfirmCancel] = useState(false)
    const [busy, setBusy] = useState<"merge" | "cancel" | null>(null)
    const [error, setError] = useState<string | null>(null)

    const checkIn = dates === "airbnb" ? event.checkIn : booking.checkIn
    const checkOut = dates === "airbnb" ? event.checkOut : booking.checkOut
    const nights = daysBetween(checkIn, checkOut)
    const price = priceTouched ? parseRwf(priceText) : null
    const guests = Number(guestsText)
    const guestsOk = Number.isInteger(guests) && guests >= 1
    const nameOk = name.trim().length > 0
    const priceOk = !priceTouched || price !== null
    const total = mergeTotal({ booking, checkIn, checkOut, priceRwf: price })
    const perNight = priceTouched && price !== null ? price : nightlyRwf(booking)
    const valid = nameOk && guestsOk && priceOk

    const merge = async () => {
        if (!valid) {
            setEditing(true)
            setError(!nameOk ? "The guest's name can't be empty." : !guestsOk ? "Guests must be a whole number, 1 or more." : "The price must be a number above 0.")
            return
        }
        setBusy("merge")
        setError(null)
        try {
            await onMerge({ house, start: event.checkIn, end: event.checkOut, bookingId: booking.id, checkIn, checkOut, guestName: name.trim(), guests, totalRwf: total })
        } catch (e) {
            setError(e instanceof Error ? e.message : "The merge didn't go through. Nothing was changed.")
        } finally {
            setBusy(null)
        }
    }
    const cancelOurs = async () => {
        setBusy("cancel")
        setError(null)
        try {
            await onCancelOurs()
        } catch (e) {
            setError(e instanceof Error ? e.message : "The booking couldn't be cancelled. Nothing was changed.")
        } finally {
            setBusy(null)
        }
    }

    const chip = (id: "airbnb" | "ours", title: string, a: string, b: string) => (
        <button
            type="button"
            onClick={() => setDates(id)}
            aria-pressed={dates === id}
            className={`min-h-12 rounded-xl px-3 py-2 text-left bg-card flex flex-col gap-0.5 ${dates === id ? "border-2 border-foreground" : "border border-[#B0B0B0] hover:bg-[#F7F7F7]"}`}
        >
            <span className="text-sm font-bold text-foreground">{title}</span>
            <span className="text-xs text-muted-foreground">
                {range(a, b)} · {plural(daysBetween(a, b), "night")}
            </span>
        </button>
    )

    return (
        <div className="px-5 sm:px-6 py-5 flex flex-col gap-4">
            <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#FFF0EE] text-[#A1261A] text-xs font-bold">Double booking</span>
                <span className="text-xs text-muted-foreground">{houseLabel}</span>
            </div>
            <div className="flex flex-col gap-1">
                <h3 className="text-lg font-bold text-foreground">Looks like one guest, booked twice</h3>
                <p className="text-sm leading-relaxed text-[#484848]">
                    Website · {booking.guestName}
                    {booking.guests > 1 ? ` + ${booking.guests - 1}` : ""} · {range(booking.checkIn, booking.checkOut)} · {plural(booking.nights, "night")}
                    <br />
                    Airbnb · Reserved · {range(event.checkIn, event.checkOut)} · {plural(daysBetween(event.checkIn, event.checkOut), "night")}
                </p>
            </div>

            <div className="rounded-2xl border border-[#DDDDDD] p-4 flex flex-col gap-3">
                {sameDates ? (
                    <span className="text-sm text-foreground">
                        <span className="font-bold">Same dates</span> · {range(checkIn, checkOut)} · {plural(nights, "night")}
                    </span>
                ) : (
                    <>
                        <span className="text-xs font-bold text-muted-foreground">Which dates?</span>
                        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Which dates the merged booking keeps">
                            {chip("airbnb", "Airbnb's", event.checkIn, event.checkOut)}
                            {chip("ours", "Ours", booking.checkIn, booking.checkOut)}
                        </div>
                        {dates === "ours" && (
                            <p className="rounded-lg bg-[#FFF6E5] px-3 py-2 text-xs leading-snug text-[#7A4B00]">
                                Change the Airbnb reservation to {range(booking.checkIn, booking.checkOut)} too, or the clash comes back at the next sync.
                            </p>
                        )}
                    </>
                )}

                {editing && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <label className={`${FIELD} sm:col-span-3`}>
                            <span className={FIELD_LABEL}>Guest name</span>
                            <input className={FIELD_INPUT} value={name} onChange={(e) => setName(e.target.value)} />
                        </label>
                        <label className={FIELD}>
                            <span className={FIELD_LABEL}>Guests</span>
                            <input className={FIELD_INPUT} inputMode="numeric" value={guestsText} onChange={(e) => setGuestsText(e.target.value)} />
                        </label>
                        <label className={`${FIELD} sm:col-span-2`}>
                            <span className={FIELD_LABEL}>Price per night (RWF)</span>
                            <input
                                className={FIELD_INPUT}
                                inputMode="numeric"
                                value={priceText}
                                onChange={(e) => {
                                    setPriceText(e.target.value)
                                    setPriceTouched(true)
                                }}
                            />
                        </label>
                    </div>
                )}

                <div className="flex items-end justify-between gap-3">
                    <span className="text-[13px] leading-snug text-muted-foreground">
                        {name.trim() || "Guest"} · {plural(guestsOk ? guests : booking.guests, "guest")}
                        <br />
                        {formatRwf(perNight)} × {plural(nights, "night")}
                        {(booking.freeNights ?? 0) > 0 ? ` (${plural(Math.min(booking.freeNights ?? 0, nights - 1), "free night")})` : ""}
                    </span>
                    <span className="text-right">
                        <span className="block text-lg font-bold text-foreground">{formatRwf(total)}</span>
                        <span className="block text-xs text-muted-foreground">≈ {formatUsd(total / USD_TO_RWF)}</span>
                    </span>
                </div>
                <button type="button" onClick={() => setEditing((e) => !e)} className={LINK}>
                    {editing ? "Done editing" : "Edit name, guests or price"}
                </button>
            </div>

            {error && (
                <p role="alert" className="rounded-xl bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-semibold text-[#991B1B]">
                    {error}
                </p>
            )}

            <button type="button" onClick={merge} disabled={busy !== null} className={PRIMARY}>
                {busy === "merge" && <Loader2 className="h-4 w-4 animate-spin" />}
                Merge into one booking
            </button>

            <button type="button" onClick={() => setOther((o) => !o)} aria-expanded={other} className="min-h-10 text-sm font-semibold text-[#484848] hover:text-foreground">
                Not the same guest?
            </button>
            {other && (
                <div className="flex flex-col gap-2">
                    {confirmCancel ? (
                        <div className="rounded-2xl border border-[#F3C4BE] bg-[#FFF0EE] p-3.5 flex flex-col gap-2.5">
                            <p className="text-sm text-[#A1261A]">
                                Cancel {booking.guestName}'s website booking? Its nights open up here; the Airbnb reservation stays. The guest gets no email.
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                                <button type="button" onClick={() => setConfirmCancel(false)} disabled={busy !== null} className={OUTLINE}>
                                    Keep it
                                </button>
                                <button type="button" onClick={cancelOurs} disabled={busy !== null} className={DANGER}>
                                    {busy === "cancel" && <Loader2 className="h-4 w-4 animate-spin" />}
                                    Yes, cancel it
                                </button>
                            </div>
                        </div>
                    ) : (
                        <button type="button" onClick={() => setConfirmCancel(true)} disabled={busy !== null} className={DANGER}>
                            Cancel our booking, keep Airbnb
                        </button>
                    )}
                    <a href={AIRBNB_RESERVATIONS} target="_blank" rel="noopener noreferrer" className={`${OUTLINE} no-underline`}>
                        Keep ours, cancel it on Airbnb
                        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                    </a>
                    <p className="text-xs leading-snug text-muted-foreground">Velstays can't cancel on Airbnb: its calendar link is read-only. Cancel there, then press Sync now.</p>
                </div>
            )}
            <NoEmail />
        </div>
    )
}

export function ClosedCard({
    houseLabel,
    stay,
    today,
    onClose,
    onLeaveOpen,
}: {
    houseLabel: string
    /** A "Not available" piece: nights closed on Airbnb that are open here */
    stay: CalendarStay
    today: string
    onClose: (nights: string[]) => Promise<void>
    onLeaveOpen: () => Promise<void>
}) {
    const [busy, setBusy] = useState<"close" | "leave" | null>(null)
    const [error, setError] = useState<string | null>(null)
    // Only nights from today on can still be sold
    const from = stay.checkIn > today ? stay.checkIn : today
    const nights = stayNights(from, stay.checkOut)
    const lastNight = nights[nights.length - 1]
    const span = nights.length === 1 ? day(from) : `${day(from)} – ${day(lastNight)}`

    const run = async (what: "close" | "leave") => {
        setBusy(what)
        setError(null)
        try {
            if (what === "close") await onClose(nights)
            else await onLeaveOpen()
        } catch {
            setError(what === "close" ? "The nights couldn't be closed. Nothing was changed." : "That didn't save. Try again.")
        } finally {
            setBusy(null)
        }
    }

    return (
        <div className="px-5 sm:px-6 py-5 flex flex-col gap-4">
            <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#ECECEA] text-[#3D3D3A] text-xs font-bold">Closed on Airbnb</span>
                <span className="text-xs text-muted-foreground">{houseLabel} · not a guest</span>
            </div>
            <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-bold text-foreground">
                    {span} {nights.length === 1 ? "is" : "are"} closed on Airbnb, but open on the website
                </h3>
                <p className="text-sm leading-relaxed text-[#484848]">
                    Nobody is staying. Airbnb closes nights when you close them there, or because of its own rules, such as preparation time or how far ahead guests can book.
                    Airbnb doesn't say which.
                </p>
                <p className="text-sm font-semibold text-[#7A4B00]">
                    {plural(nights.length, "night")} a website guest can still book
                </p>
            </div>
            {error && (
                <p role="alert" className="rounded-xl bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-semibold text-[#991B1B]">
                    {error}
                </p>
            )}
            <button type="button" onClick={() => run("close")} disabled={busy !== null || nights.length === 0} className={PRIMARY}>
                {busy === "close" && <Loader2 className="h-4 w-4 animate-spin" />}
                Close {span} on the website too
            </button>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={() => run("leave")} disabled={busy !== null} className={OUTLINE}>
                    {busy === "leave" && <Loader2 className="h-4 w-4 animate-spin" />}
                    Leave them open
                </button>
                <a href={AIRBNB_CALENDAR} target="_blank" rel="noopener noreferrer" className={`${OUTLINE} no-underline`}>
                    Open on Airbnb
                    <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                </a>
            </div>
            <p className="text-xs leading-snug text-muted-foreground">
                Closing them blocks them here, and our calendar link sends them back to Airbnb. To reopen them later, unblock them here as well as on Airbnb.
            </p>
        </div>
    )
}
