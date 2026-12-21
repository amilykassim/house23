"use client"

import { useState } from "react"
import { addDays, differenceInCalendarDays, parseISO } from "date-fns"
import { Check, ChevronDown, Loader2, Minus, Plus, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { houses } from "@/lib/houses"
import { SegmentedControl } from "@/components/segmented-control"
import { DateRangePicker, dayKey, dayLabel } from "@/components/date-range-picker"
import { ADMIN_NIGHTLY_PRICE_RWF, USD_TO_RWF } from "@/lib/currency"
import { forgetBookings } from "@/lib/admin-data"
import { NOTE_MAX } from "@/lib/booking-note"
import { nightsInICal } from "@/lib/new-booking"
import type { Booking } from "@/components/booking-details"
import { askToSyncOnAirbnb } from "@/components/airbnb-sync"
import { changesAirbnbNights } from "@/lib/airbnb-feed-health"

// Recording a booking by hand, in a modal on the Calendar. Moved here from the
// Add booking page (app/admin/add), with a note added: confirmed at once,
// its nights blocked. Phone, email, free nights and the note wait behind
// "More details"; with an email in, "Email the guest" (on by default) sends
// them the confirmation when the booking is saved.

type CheckState = "checking" | "ok" | "failed"

const DEFAULT_GUESTS = 2
const MAX_GUESTS = 20
// The server's limits and check (app/api/bookings/route.ts)
const PHONE_MAX = 40
const EMAIL_MAX = 200
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const BOX = "min-w-0 rounded-xl border border-[#B0B0B0] bg-card px-3 py-2"
const FOCUS = "focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground"
const LABEL = "text-xs font-semibold text-muted-foreground"
const VALUE = "text-[15px] leading-6 text-foreground"
const ROUND = "h-8 w-8 rounded-full border border-[#B0B0B0] flex items-center justify-center text-foreground hover:bg-[#F7F7F7] disabled:opacity-40 disabled:hover:bg-transparent"

// What the "Booking saved" report shows
interface SavedBooking {
    id: string
    house: string
    houseName: string
    checkIn: string
    checkOut: string
    paidRwf: number
    // Nights from today on: the only ones a guest could still book
    upcoming: string[]
    // Are those nights blocked on the website?
    website: CheckState
    // Are they in the calendar feed that Airbnb imports?
    airbnbFeed: CheckState
    // The confirmation email to the guest, when one was asked for
    guestEmail: { to: string; outcome: "sent" | "failed" } | null
}

export function AddBookingForm({
    initialHouse,
    initialCheckIn = null,
    initialCheckOut = null,
    houseFixed = false,
    takenOf,
    onSaved,
    onDone,
}: {
    initialHouse: string
    initialCheckIn?: string | null
    initialCheckOut?: string | null
    /** The house was picked before the form opened (on the Calendar): no house switch */
    houseFixed?: boolean
    /** Nights a new booking cannot take in a house (lib/new-booking.ts); the server checks again on save */
    takenOf: (house: string) => Set<string>
    /** The booking just recorded */
    onSaved: (booking: Booking) => void
    onDone: () => void
}) {
    const [house, setHouse] = useState(initialHouse)
    const [checkIn, setCheckIn] = useState<string | null>(initialCheckIn)
    const [checkOut, setCheckOut] = useState<string | null>(initialCheckOut)
    // Amount paid, in RWF
    const [amount, setAmount] = useState("")
    // Optional: left empty, the booking is saved as "Added by hand"
    const [guestName, setGuestName] = useState("")
    const [guests, setGuests] = useState(DEFAULT_GUESTS)
    // Nights of the stay given for free; at least one night stays paid
    const [freeNights, setFreeNights] = useState(0)
    const [note, setNote] = useState("")
    const [phone, setPhone] = useState("")
    const [email, setEmail] = useState("")
    // Send the guest their confirmation on save (only offered with an email)
    const [emailGuest, setEmailGuest] = useState(true)
    // Phone, email, free nights and note start folded away
    const [moreOpen, setMoreOpen] = useState(false)
    const [saving, setSaving] = useState(false)
    // Bumped to start the date cards afresh
    const [pickerKey, setPickerKey] = useState(0)
    const [saved, setSaved] = useState<SavedBooking | null>(null)

    const nights = checkIn && checkOut ? differenceInCalendarDays(parseISO(checkOut), parseISO(checkIn)) : 0
    const maxFree = Math.max(nights - 1, 0)
    // Held to the stay, so shortening the dates never leaves too many
    const free = Math.min(freeNights, maxFree)
    const paidNights = nights - free
    const setPriceRwf = paidNights * ADMIN_NIGHTLY_PRICE_RWF
    const paid = Number(amount)
    const emailTrimmed = email.trim()
    const emailOk = emailTrimmed === "" || EMAIL_RE.test(emailTrimmed)
    // The switch shows once a usable email is typed
    const canEmail = emailTrimmed !== "" && emailOk
    const willEmail = canEmail && emailGuest
    const canSave = nights > 0 && paid > 0 && emailOk && !saving
    // What "More details" holds, said on the row while it is folded
    const filled = [
        phone.trim() && "Phone",
        emailTrimmed && "Email",
        free > 0 && `${free} free night${free === 1 ? "" : "s"}`,
        note.trim() && "Note",
    ].filter(Boolean)

    const pickHouse = (slug: string) => {
        setHouse(slug)
        setCheckIn(null)
        setCheckOut(null)
        setPickerKey((k) => k + 1)
    }

    // After a save, read back both places a guest could still book from and
    // report whether the upcoming nights are closed there.
    const verifyBlocked = async (id: string, bookedHouse: string, upcoming: string[]) => {
        const report = (patch: Partial<SavedBooking>) => setSaved((current) => (current && current.id === id ? { ...current, ...patch } : current))
        const covers = (set: Set<string>): CheckState => (upcoming.every((d) => set.has(d)) ? "ok" : "failed")
        await Promise.all([
            fetch(`/api/blocked-dates?house=${bookedHouse}`, { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : Promise.reject()))
                .then((data) => report({ website: covers(new Set<string>(data.dates || [])) }))
                .catch(() => report({ website: "failed" })),
            fetch(`/api/calendar/${bookedHouse}/ical?check=1`, { cache: "no-store" })
                .then((r) => (r.ok ? r.text() : Promise.reject()))
                .then((ical) => report({ airbnbFeed: covers(nightsInICal(ical)) }))
                .catch(() => report({ airbnbFeed: "failed" })),
        ])
    }

    const handleSave = async () => {
        if (!canSave || !checkIn || !checkOut) return
        setSaving(true)
        try {
            const res = await fetch("/api/bookings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    manual: true,
                    house,
                    houseName: houses.find((h) => h.slug === house)?.name,
                    checkIn,
                    checkOut,
                    guestName: guestName.trim(),
                    guestPhone: phone.trim(),
                    guestEmail: emailTrimmed,
                    emailGuest: willEmail,
                    guests,
                    freeNights: free,
                    totalRwf: paid,
                    pricePerNight: Math.round((ADMIN_NIGHTLY_PRICE_RWF / USD_TO_RWF) * 100) / 100,
                    cleaningFee: 0,
                    note: note.trim(),
                }),
            })
            if (res.status === 409) {
                toast.error("Those dates were just taken", { description: "Pick different dates and try again." })
                setCheckOut(null)
                return
            }
            if (!res.ok) throw new Error("Request failed")
            forgetBookings()
            const { booking, guestEmail: emailOutcome } = (await res.json()) as {
                booking: Booking
                guestEmail?: "sent" | "failed" | "not-asked"
            }
            onSaved(booking)
            const today = dayKey(new Date())
            if (changesAirbnbNights(null, booking, today)) askToSyncOnAirbnb(booking.house)
            const upcoming = Array.from({ length: nights }, (_, i) => dayKey(addDays(parseISO(checkIn), i))).filter((d) => d >= today)
            setSaved({
                id: booking.id,
                house,
                houseName: booking.houseName,
                checkIn,
                checkOut,
                paidRwf: paid,
                upcoming,
                website: "checking",
                airbnbFeed: "checking",
                guestEmail:
                    emailOutcome === "sent" || emailOutcome === "failed" ? { to: booking.guestEmail, outcome: emailOutcome } : null,
            })
            if (upcoming.length > 0) verifyBlocked(booking.id, house, upcoming)
        } catch {
            toast.error("Couldn't save the booking", { description: "Nothing was recorded. Try again." })
        } finally {
            setSaving(false)
        }
    }

    if (saved) {
        return (
            <div className="px-5 sm:px-6 py-5 flex flex-col gap-5">
                <SavedBookingReport saved={saved} />
                <button type="button" onClick={onDone} className="min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85">
                    Done
                </button>
            </div>
        )
    }

    return (
        <div className="flex flex-col">
            <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-col gap-3">
                {!houseFixed && (
                    <SegmentedControl
                        className="w-full"
                        itemClassName="flex-1 px-3"
                        options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                        value={house}
                        onChange={pickHouse}
                    />
                )}

                <DateRangePicker
                    key={pickerKey}
                    compact
                    startLabel="Check-in"
                    endLabel="Check-out"
                    start={checkIn}
                    end={checkOut}
                    onChange={(start, end) => {
                        setCheckIn(start)
                        setCheckOut(end)
                    }}
                    unavailable={takenOf(house)}
                    summary={
                        <p className="text-[13px] text-muted-foreground">
                            {nights > 0 && checkIn && checkOut
                                ? `${dayLabel(checkIn)} to ${dayLabel(checkOut)} · ${nights} night${nights === 1 ? "" : "s"}${free > 0 ? ` · ${free} free` : ""}`
                                : "Tap a card to pick the dates."}
                        </p>
                    }
                />

                <div className="grid grid-cols-2 gap-2">
                    <label className={`${BOX} flex flex-col ${FOCUS}`}>
                        <span className={LABEL}>Guest name</span>
                        <input
                            type="text"
                            value={guestName}
                            onChange={(e) => setGuestName(e.target.value)}
                            placeholder="Optional"
                            autoComplete="off"
                            maxLength={80}
                            className={`${VALUE} w-full min-w-0 bg-transparent placeholder:text-[#B0B0B0] outline-none`}
                        />
                    </label>
                    <Stepper
                        label="Guests"
                        value={String(guests)}
                        onLess={() => setGuests((n) => Math.max(1, n - 1))}
                        onMore={() => setGuests((n) => Math.min(MAX_GUESTS, n + 1))}
                        lessDisabled={guests <= 1}
                        moreDisabled={guests >= MAX_GUESTS}
                        lessLabel="One guest fewer"
                        moreLabel="One guest more"
                    />
                </div>

                <label className={`${BOX} flex flex-col ${FOCUS}`}>
                    <span className={LABEL}>Amount paid</span>
                    <span className="flex items-baseline gap-1">
                        <input
                            type="number"
                            min="0"
                            inputMode="numeric"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            placeholder="0"
                            className={`${VALUE} w-full min-w-0 bg-transparent font-semibold placeholder:text-[#B0B0B0] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                        />
                        <span className="shrink-0 text-xs text-muted-foreground">RWF</span>
                    </span>
                </label>

                <button
                    type="button"
                    onClick={() => nights > 0 && setAmount(String(setPriceRwf))}
                    disabled={nights === 0}
                    className="self-end -my-1 min-h-9 px-1 text-[13px] font-semibold text-foreground underline underline-offset-2 disabled:no-underline disabled:text-muted-foreground"
                >
                    {nights > 0 ? `Use the set price · ${paidNights} × ${ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} RWF` : "Pick the dates to see the set price"}
                </button>

                <button
                    type="button"
                    onClick={() => setMoreOpen((o) => !o)}
                    aria-expanded={moreOpen}
                    aria-controls="new-booking-more"
                    className="min-h-[52px] flex items-center justify-between gap-3 border-y border-[#EBEBEB] text-left"
                >
                    <span className="min-w-0 flex flex-col">
                        <span className="text-[15px] font-semibold text-foreground">More details</span>
                        {!moreOpen && (
                            <span className="truncate text-[13px] text-muted-foreground">
                                {filled.length > 0 ? filled.join(" · ") : "Phone, email, free nights, note"}
                            </span>
                        )}
                    </span>
                    <ChevronDown
                        className={`h-[18px] w-[18px] shrink-0 text-foreground transition-transform duration-200 motion-reduce:transition-none ${moreOpen ? "rotate-180" : ""}`}
                    />
                </button>

                <div
                    id="new-booking-more"
                    hidden={!moreOpen}
                    className="flex flex-col gap-2 animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none"
                >
                    <div className="grid grid-cols-2 gap-2">
                        <label className={`${BOX} flex flex-col ${FOCUS}`}>
                            <span className={LABEL}>Phone</span>
                            <input
                                type="tel"
                                value={phone}
                                onChange={(e) => setPhone(e.target.value)}
                                placeholder="Optional"
                                autoComplete="off"
                                inputMode="tel"
                                maxLength={PHONE_MAX}
                                className={`${VALUE} w-full min-w-0 bg-transparent placeholder:text-[#B0B0B0] outline-none`}
                            />
                        </label>
                        <label className={`${emailOk ? BOX : BOX.replace("border-[#B0B0B0]", "border-[#C13515]")} flex flex-col ${FOCUS}`}>
                            <span className={LABEL}>{emailOk ? "Email" : "Email · check it"}</span>
                            <input
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="Optional"
                                autoComplete="off"
                                inputMode="email"
                                maxLength={EMAIL_MAX}
                                aria-invalid={!emailOk}
                                className={`${VALUE} w-full min-w-0 bg-transparent placeholder:text-[#B0B0B0] outline-none`}
                            />
                        </label>
                        <Stepper
                            label="Free nights"
                            value={free === 0 ? "None" : String(free)}
                            onLess={() => setFreeNights(Math.max(0, free - 1))}
                            onMore={() => setFreeNights(Math.min(maxFree, free + 1))}
                            lessDisabled={free <= 0}
                            moreDisabled={free >= maxFree}
                            lessLabel="One free night fewer"
                            moreLabel="One free night more"
                        />
                    </div>
                    <label className={`${BOX} flex flex-col ${FOCUS}`}>
                        <span className={LABEL}>Note · only you see it</span>
                        <textarea
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            maxLength={NOTE_MAX}
                            rows={1}
                            placeholder="Optional"
                            className={`${VALUE} w-full resize-y bg-transparent placeholder:text-[#B0B0B0] outline-none`}
                        />
                    </label>
                </div>

                {canEmail && (
                    <div className="min-h-[52px] flex items-center justify-between gap-3 animate-in fade-in duration-200 motion-reduce:animate-none">
                        <span className="min-w-0 flex flex-col">
                            <span className="text-[15px] font-semibold text-foreground">Email the guest</span>
                            <span className="truncate text-[13px] text-muted-foreground">Confirmation to {emailTrimmed}</span>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={emailGuest}
                            aria-label="Email the guest their confirmation"
                            onClick={() => setEmailGuest((on) => !on)}
                            className={`relative h-[26px] w-11 shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none ${emailGuest ? "bg-foreground" : "bg-[#DDDDDD]"}`}
                        >
                            <span
                                className={`absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-white transition-transform duration-200 motion-reduce:transition-none ${emailGuest ? "translate-x-[18px]" : ""}`}
                            />
                        </button>
                    </div>
                )}
            </div>

            {/* Stays in view at the foot of the modal while the form scrolls */}
            <div className="sticky bottom-0 bg-card px-4 sm:px-5 pt-2 pb-4 rounded-b-3xl">
                <button
                    type="button"
                    onClick={handleSave}
                    disabled={!canSave}
                    className="w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold flex items-center justify-center gap-2 hover:bg-foreground/85 transition-colors disabled:opacity-45 disabled:hover:bg-foreground"
                >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {paid > 0 ? `Save booking · ${paid.toLocaleString("en-US")} RWF` : "Save booking"}
                </button>
            </div>
        </div>
    )
}

// A small field with − and + buttons, for counts
function Stepper({
    label,
    value,
    onLess,
    onMore,
    lessDisabled,
    moreDisabled,
    lessLabel,
    moreLabel,
}: {
    label: string
    value: string
    onLess: () => void
    onMore: () => void
    lessDisabled: boolean
    moreDisabled: boolean
    lessLabel: string
    moreLabel: string
}) {
    return (
        <div className={`${BOX} flex items-center justify-between gap-1.5`}>
            <div className="min-w-0 flex flex-col">
                <span className={`${LABEL} truncate`}>{label}</span>
                <span className={VALUE} aria-live="polite">
                    {value}
                </span>
            </div>
            <div className="shrink-0 flex items-center gap-1">
                <button type="button" aria-label={lessLabel} onClick={onLess} disabled={lessDisabled} className={ROUND}>
                    <Minus className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={moreLabel} onClick={onMore} disabled={moreDisabled} className={ROUND}>
                    <Plus className="h-3.5 w-3.5" />
                </button>
            </div>
        </div>
    )
}

function StatusIcon({ state }: { state: CheckState }) {
    if (state === "checking") return <Loader2 className="h-4 w-4 mt-0.5 shrink-0 animate-spin text-muted-foreground" />
    if (state === "failed") return <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
    return <Check className="h-4 w-4 mt-0.5 shrink-0 text-green-600" />
}

function SavedBookingReport({ saved }: { saved: SavedBooking }) {
    const count = saved.upcoming.length
    const nightsText = `${count} night${count === 1 ? "" : "s"}`
    const stay = `${dayLabel(saved.checkIn)} to ${dayLabel(saved.checkOut)}`

    return (
        <>
            <div className="flex flex-col gap-1">
                <h3 className="text-[22px] font-bold tracking-[-0.02em] text-foreground">Booking saved</h3>
                <p className="text-[15px] text-muted-foreground">
                    {saved.id} · {saved.houseName} · {stay} · {saved.paidRwf.toLocaleString("en-US")} RWF
                </p>
            </div>

            <div className="flex flex-col gap-3">
                <h4 className="text-[13px] font-semibold text-muted-foreground">What happened</h4>
                <div className="flex gap-2.5 text-[15px] text-foreground">
                    <StatusIcon state="ok" />
                    <p>The booking is recorded as confirmed and counts in Insights.</p>
                </div>
                {saved.guestEmail && (
                    <div className="flex gap-2.5 text-[15px] text-foreground">
                        <StatusIcon state={saved.guestEmail.outcome === "sent" ? "ok" : "failed"} />
                        <p>
                            <span className="font-semibold">Email: </span>
                            {saved.guestEmail.outcome === "sent"
                                ? `the confirmation went to ${saved.guestEmail.to}.`
                                : `couldn't send the confirmation to ${saved.guestEmail.to}. Send it from Emails.`}
                        </p>
                    </div>
                )}
                {count === 0 ? (
                    <div className="flex gap-2.5 text-[15px] text-foreground">
                        <StatusIcon state="ok" />
                        <p>The whole stay is in the past, so there was nothing to close on the website or on Airbnb.</p>
                    </div>
                ) : (
                    <>
                        <div className="flex gap-2.5 text-[15px] text-foreground">
                            <StatusIcon state={saved.website} />
                            <p>
                                <span className="font-semibold">Website: </span>
                                {saved.website === "checking" && `checking that ${nightsText} from today on are blocked…`}
                                {saved.website === "ok" && `${nightsText} from today on are blocked. Guests can no longer book them.`}
                                {saved.website === "failed" && "couldn't confirm the nights are blocked. Check them on the Calendar."}
                            </p>
                        </div>
                        <div className="flex gap-2.5 text-[15px] text-foreground">
                            <StatusIcon state={saved.airbnbFeed} />
                            <p>
                                <span className="font-semibold">Airbnb: </span>
                                {saved.airbnbFeed === "checking" && "checking the calendar feed Airbnb reads…"}
                                {saved.airbnbFeed === "ok" &&
                                    "the nights are in the calendar feed Airbnb reads. Airbnb closes them at its next refresh, usually within a few hours. It is not instant."}
                                {saved.airbnbFeed === "failed" && "couldn't confirm the nights are in the calendar feed Airbnb reads. Block them on Airbnb by hand."}
                            </p>
                        </div>
                    </>
                )}
            </div>

        </>
    )
}
