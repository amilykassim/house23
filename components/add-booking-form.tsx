"use client"

import { useState } from "react"
import { addDays, differenceInCalendarDays, parseISO } from "date-fns"
import { Check, ExternalLink, Loader2, Minus, Plus, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { houses } from "@/lib/houses"
import { SegmentedControl } from "@/components/segmented-control"
import { DateRangePicker, dayKey, dayLabel } from "@/components/date-range-picker"
import { ADMIN_NIGHTLY_PRICE_RWF, USD_TO_RWF } from "@/lib/currency"
import { forgetBookings } from "@/lib/admin-data"
import { NOTE_MAX } from "@/lib/booking-note"
import { nightsInICal } from "@/lib/new-booking"
import type { Booking } from "@/components/booking-details"

// Recording a booking by hand, in a modal on the Calendar. Moved here from the
// Add booking page (app/admin/add), with a note added: confirmed at once,
// its nights blocked, no email to anyone.

type CheckState = "checking" | "ok" | "failed"

const DEFAULT_GUESTS = 2
const MAX_GUESTS = 20
const BOX = "rounded-2xl border border-[#B0B0B0] bg-card px-5 py-[14px]"
const ROUND = "h-10 w-10 rounded-full border border-[#B0B0B0] flex items-center justify-center text-foreground hover:bg-[#F7F7F7] disabled:opacity-40 disabled:hover:bg-transparent"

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
}

export function AddBookingForm({
    initialHouse,
    initialCheckIn = null,
    initialCheckOut = null,
    takenOf,
    onSaved,
    onDone,
}: {
    initialHouse: string
    initialCheckIn?: string | null
    initialCheckOut?: string | null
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
    const canSave = nights > 0 && paid > 0 && !saving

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
            const { booking } = (await res.json()) as { booking: Booking }
            onSaved(booking)
            const today = dayKey(new Date())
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
        <div className="px-5 sm:px-6 py-5 flex flex-col gap-5">
            <SegmentedControl
                className="self-start"
                itemClassName="px-[22px]"
                options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                value={house}
                onChange={pickHouse}
            />

            <DateRangePicker
                key={pickerKey}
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
                    <p className="text-[15px] text-muted-foreground">
                        {nights > 0 && checkIn && checkOut
                            ? `${dayLabel(checkIn)} to ${dayLabel(checkOut)} · ${nights} night${nights === 1 ? "" : "s"}${free > 0 ? ` · ${free} free` : ""}`
                            : "Tap a card to pick the dates."}
                    </p>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className={`${BOX} flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground`}>
                    <span className="text-[13px] font-semibold text-muted-foreground">Guest name</span>
                    <input
                        type="text"
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Optional"
                        autoComplete="off"
                        maxLength={80}
                        className="w-full bg-transparent text-[17px] leading-7 text-foreground placeholder:text-[#B0B0B0] outline-none"
                    />
                </label>
                <div className={`${BOX} flex items-center justify-between gap-3`}>
                    <div className="flex flex-col gap-0.5">
                        <span className="text-[13px] font-semibold text-muted-foreground">Guests</span>
                        <span className="text-[17px] leading-7 text-foreground" aria-live="polite">
                            {guests}
                        </span>
                    </div>
                    <div className="flex items-center gap-2">
                        <button type="button" aria-label="One guest fewer" onClick={() => setGuests((n) => Math.max(1, n - 1))} disabled={guests <= 1} className={ROUND}>
                            <Minus className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label="One guest more" onClick={() => setGuests((n) => Math.min(MAX_GUESTS, n + 1))} disabled={guests >= MAX_GUESTS} className={ROUND}>
                            <Plus className="h-4 w-4" />
                        </button>
                    </div>
                </div>
            </div>

            <div className={`${BOX} flex items-center justify-between gap-3`}>
                <div className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-semibold text-muted-foreground">Free nights</span>
                    <span className="text-[17px] leading-7 text-foreground" aria-live="polite">
                        {free === 0 ? "None" : `${free} of ${nights}, ${paidNights} paid`}
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" aria-label="One free night fewer" onClick={() => setFreeNights(Math.max(0, free - 1))} disabled={free <= 0} className={ROUND}>
                        <Minus className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label="One free night more" onClick={() => setFreeNights(Math.min(maxFree, free + 1))} disabled={free >= maxFree} className={ROUND}>
                        <Plus className="h-4 w-4" />
                    </button>
                </div>
            </div>

            <div className="flex flex-col gap-3">
                <label className="rounded-2xl border border-[#B0B0B0] bg-card px-5 py-[18px] flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground">
                    <span className="text-[13px] font-semibold text-muted-foreground">Amount paid</span>
                    <input
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="0"
                        className="w-full bg-transparent text-[34px] leading-tight font-semibold text-foreground placeholder:text-[#B0B0B0] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <span className="text-[13px] text-muted-foreground">RWF</span>
                </label>
                <div>
                    <button
                        type="button"
                        onClick={() => nights > 0 && setAmount(String(setPriceRwf))}
                        disabled={nights === 0}
                        className="min-h-11 px-4 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground hover:bg-[#F7F7F7] disabled:hover:bg-card"
                    >
                        {nights > 0 ? `Use the set price · ${paidNights} × ${ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} RWF` : "Pick the dates to see the set price"}
                    </button>
                </div>
            </div>

            <label className={`${BOX} flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground`}>
                <span className="text-[13px] font-semibold text-muted-foreground">Note · only you see it</span>
                <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={NOTE_MAX}
                    rows={2}
                    placeholder="Optional"
                    className="w-full resize-y bg-transparent text-[17px] leading-7 text-foreground placeholder:text-[#B0B0B0] outline-none"
                />
            </label>

            <div className="border-t border-[#EBEBEB] pt-4 flex justify-between gap-4 text-[15px]">
                <span className="text-muted-foreground">Total</span>
                <span className="font-semibold text-foreground text-right">{paid > 0 ? `${paid.toLocaleString("en-US")} RWF` : "needs an amount"}</span>
            </div>

            <button
                type="button"
                onClick={handleSave}
                disabled={!canSave}
                className="min-h-13 rounded-xl bg-primary text-primary-foreground text-base font-bold flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors disabled:opacity-45 disabled:hover:bg-primary"
            >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save booking
            </button>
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

            {count > 0 && (
                <div className="flex flex-col gap-3 border-t border-[#EBEBEB] pt-5">
                    <h4 className="text-[13px] font-semibold text-muted-foreground">How to cross-check</h4>
                    <div className="text-[15px] text-foreground">
                        <p>
                            <span className="font-semibold">Website: </span>
                            open the house page and its date picker. The nights of {stay} should not be selectable.
                        </p>
                        <a href={`/house/${saved.house}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 font-semibold underline underline-offset-2">
                            Open {saved.houseName} on the website
                            <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                    </div>
                    <div className="text-[15px] text-foreground">
                        <p>
                            <span className="font-semibold">Airbnb: </span>
                            open the listing&apos;s calendar. Once Airbnb has refreshed, the nights show as blocked. To refresh now, go to Availability → Connected calendars and
                            press Refresh on the Velstays calendar.
                        </p>
                        <a href="https://www.airbnb.com/hosting" target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 font-semibold underline underline-offset-2">
                            Open Airbnb hosting
                            <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                    </div>
                </div>
            )}
        </>
    )
}
