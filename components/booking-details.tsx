"use client"

import { useState, type Dispatch, type SetStateAction } from "react"
import { format, parseISO, isAfter } from "date-fns"
import { Phone, Mail, AlertCircle } from "lucide-react"
import { toast } from "sonner"
import { formatRwf, formatUsd, usdLineToRwf } from "@/lib/currency"
import { type RejectionReason } from "@/lib/rejection-reasons"
import { forgetBookings } from "@/lib/admin-data"
import { BUTTON_DARK, BUTTON_OUTLINE, ConfirmPanel, Fold, RejectPanel } from "@/components/admin-booking-review"
import { DateRangePicker, dayKey } from "@/components/date-range-picker"
import { takenNightsForMove } from "@/lib/booking-dates"
import { NOTE_MAX } from "@/lib/booking-note"
import { SetByAirbnb } from "@/components/booking-sheet"
import { askToSyncOnAirbnb } from "@/components/airbnb-sync"
import { changesAirbnbNights } from "@/lib/airbnb-feed-health"

// One booking's details and everything that can be done to it (accept,
// reject, change status or dates, delete). Shared by the Bookings page, where
// a booking opens in its row, and the Calendar, where it opens in a modal.
// Moved here from app/admin/bookings/page.tsx unchanged.

export interface Booking {
    id: string
    house: string
    houseName: string
    guestName: string
    guestEmail: string
    guestPhone: string
    checkIn: string
    checkOut: string
    nights: number
    /** Nights of the stay given for free; counted in `nights` */
    freeNights?: number
    guests: number
    pricePerNight: number
    cleaningFee: number
    serviceFee: number
    total: number
    totalRwf: number
    source?: "website" | "manual"
    momoTransactionId: string
    specialRequests: string
    /** The host's own note; never shown to the guest */
    note?: string
    status: "pending" | "confirmed" | "cancelled"
    createdAt: string
}

export const STATUS_LABEL: Record<Booking["status"], string> = {
    pending: "Pending",
    confirmed: "Confirmed",
    cancelled: "Cancelled",
}

const PANEL = "min-w-0 rounded-xl bg-[#F7F7F7] p-4 flex flex-col gap-1.5 text-sm"
const PANEL_TITLE = "text-[13px] font-semibold text-muted-foreground"
// The Calendar's booking modal: smaller panels side by side, tighter spacing
const PANEL_COMPACT = "min-w-0 rounded-xl bg-[#F7F7F7] p-3 flex flex-col gap-1 text-[13px]"
const FIELD = "rounded-xl border border-[#B0B0B0] bg-card px-3.5 py-2.5 flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground"
const FIELD_INPUT = "w-full bg-transparent text-[16px] text-foreground outline-none"
const DELETE_LINK = "min-h-11 px-2 text-sm font-semibold text-primary underline underline-offset-4"
const DELETE_YES = "min-h-11 px-4 rounded-full bg-foreground text-background text-sm font-bold hover:bg-foreground/85 disabled:opacity-45"
const DELETE_NO = "min-h-11 px-4 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground hover:bg-[#F7F7F7]"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/**
 * The state and actions behind BookingDetails, for a page's list of bookings.
 * `onChanged` runs after a booking's status or dates change or it is deleted
 * (the Calendar re-reads its blocked nights); `onDeleted` after a delete;
 * `onSyncAsked` when a change brings up the Sync on Airbnb sheet (the Calendar
 * closes the booking's own sheet, so the sync sheet comes straight up).
 */
export function useBookingActions(
    bookings: Booking[],
    setBookings: Dispatch<SetStateAction<Booking[]>>,
    options: { onChanged?: (id: string) => void; onDeleted?: (id: string) => void; onSyncAsked?: (id: string) => void } = {}
) {
    // A change that opens or closes nights on Airbnb from today on brings up the Sync on Airbnb sheet
    const askToSyncIfNeeded = (before: Booking | null | undefined, after: Booking | null, house: string, id: string) => {
        if (!changesAirbnbNights(before, after, dayKey(new Date()))) return
        askToSyncOnAirbnb(house)
        options.onSyncAsked?.(id)
    }
    const [updatingStatus, setUpdatingStatus] = useState<string | null>(null)
    const [deletingBooking, setDeletingBooking] = useState<string | null>(null)
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
    const [rejectingBooking, setRejectingBooking] = useState<string | null>(null)
    const [confirmingBooking, setConfirmingBooking] = useState<string | null>(null)
    const [selectedReason, setSelectedReason] = useState<RejectionReason>("dates_unavailable")
    // The booking whose dates are being changed, and the form's values
    const [editingDates, setEditingDates] = useState<string | null>(null)
    const [datesDraft, setDatesDraft] = useState<{ checkIn: string | null; checkOut: string | null; amount: string; guests: string }>({
        checkIn: null,
        checkOut: null,
        amount: "",
        guests: "",
    })
    // Nights the booking being moved cannot take, crossed out in the calendar
    const [takenForMove, setTakenForMove] = useState<{ id: string; nights: Set<string> } | null>(null)
    const [savingDates, setSavingDates] = useState(false)
    // The Calendar's Edit booking, saving
    const [savingEdit, setSavingEdit] = useState(false)

    const handleStatusChange = async (id: string, newStatus: Booking["status"], rejectionReason?: RejectionReason) => {
        setUpdatingStatus(id)
        try {
            const res = await fetch("/api/bookings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, status: newStatus, ...(rejectionReason ? { rejectionReason } : {}) }),
            })
            if (res.ok) {
                forgetBookings()
                options.onChanged?.(id)
                const booking = bookings.find((b) => b.id === id)
                setRejectingBooking(null)
                if (booking) askToSyncIfNeeded(booking, { ...booking, status: newStatus }, booking.house, id)
                setBookings((prev) =>
                    prev.map((b) => (b.id === id ? { ...b, status: newStatus } : b))
                )
                setTimeout(() => {
                    if (newStatus === "confirmed") {
                        toast("Booking Confirmed!", {
                            icon: "🎉",
                            description: `${booking?.guestName} \u00b7 ${booking?.checkIn} \u2192 ${booking?.checkOut}\n\ud83d\udcc5 Dates blocked on the calendar`,
                            duration: 5000,
                            unstyled: true,
                            classNames: {
                                toast: "w-full flex items-start gap-3 bg-green-500/10 border border-green-200/60 dark:border-green-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                                icon: "text-2xl mt-0.5 shrink-0",
                                title: "font-semibold text-green-800 dark:text-green-200 text-sm",
                                description: "text-xs text-green-700/70 dark:text-green-300/70 mt-0.5 whitespace-pre-line",
                            },
                        })
                    } else if (newStatus === "cancelled") {
                        toast("Booking Rejected", {
                            icon: "🚫",
                            description: `${booking?.guestName}'s request has been declined`,
                            duration: 4000,
                            unstyled: true,
                            classNames: {
                                toast: "w-full flex items-start gap-3 bg-red-500/10 border border-red-200/60 dark:border-red-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                                icon: "text-2xl mt-0.5 shrink-0",
                                title: "font-semibold text-red-800 dark:text-red-200 text-sm",
                                description: "text-xs text-red-700/70 dark:text-red-300/70 mt-0.5",
                            },
                        })
                    } else {
                        toast("Status Updated", {
                            icon: "✨",
                            description: `Changed to ${newStatus}`,
                            duration: 3000,
                            unstyled: true,
                            classNames: {
                                toast: "w-full flex items-start gap-3 bg-blue-500/10 border border-blue-200/60 dark:border-blue-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                                icon: "text-2xl mt-0.5 shrink-0",
                                title: "font-semibold text-blue-800 dark:text-blue-200 text-sm",
                                description: "text-xs text-blue-700/70 dark:text-blue-300/70 mt-0.5",
                            },
                        })
                    }
                }, 0)
            }
        } catch {
            setTimeout(() => toast("Something went wrong", {
                icon: "⚠️",
                description: "Failed to update booking status",
                duration: 4000,
                unstyled: true,
                classNames: {
                    toast: "w-full flex items-start gap-3 bg-red-500/10 border border-red-200/60 dark:border-red-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                    icon: "text-2xl mt-0.5 shrink-0",
                    title: "font-semibold text-red-800 dark:text-red-200 text-sm",
                    description: "text-xs text-red-700/70 dark:text-red-300/70 mt-0.5",
                },
            }), 0)
        } finally {
            setUpdatingStatus(null)
        }
    }

    const openDatesForm = (booking: Booking) => {
        if (editingDates === booking.id) {
            setEditingDates(null)
            return
        }
        setDatesDraft({ checkIn: booking.checkIn, checkOut: booking.checkOut, amount: String(booking.totalRwf), guests: String(booking.guests) })
        setEditingDates(booking.id)
        // The same nights the server refuses; it checks again on save
        setTakenForMove(null)
        fetch(`/api/blocked-dates?house=${encodeURIComponent(booking.house)}`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : Promise.reject()))
            .catch(() => ({ dates: [] }))
            .then((data) => {
                const nights = takenNightsForMove({
                    booking,
                    houseBookings: bookings.filter((b) => b.house === booking.house),
                    blocked: Array.isArray(data.dates) ? data.dates : [],
                    today: dayKey(new Date()),
                })
                setTakenForMove({ id: booking.id, nights })
            })
    }

    const handleDatesSave = async (booking: Booking) => {
        setSavingDates(true)
        try {
            const res = await fetch("/api/bookings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: booking.id,
                    checkIn: datesDraft.checkIn,
                    checkOut: datesDraft.checkOut,
                    totalRwf: Number(datesDraft.amount),
                    // Left out when empty, so the count stays as it is
                    guests: datesDraft.guests === "" ? undefined : Number(datesDraft.guests),
                }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data.booking) {
                const taken: string[] = Array.isArray(data.unavailableDates) ? data.unavailableDates : []
                toast.error(data.error || "Failed to save the changes", {
                    description: taken.length > 0 ? `Taken: ${taken.map((d) => format(parseISO(d), "MMM d")).join(", ")}` : undefined,
                })
                return
            }
            forgetBookings()
            options.onChanged?.(booking.id)
            setBookings((prev) => prev.map((b) => (b.id === booking.id ? { ...b, ...data.booking } : b)))
            setEditingDates(null)
            askToSyncIfNeeded(booking, data.booking, booking.house, booking.id)
            toast.success("Booking updated", {
                description: `${format(parseISO(data.booking.checkIn), "MMM d")} → ${format(parseISO(data.booking.checkOut), "MMM d")} · ${plural(data.booking.nights, "night")} · ${plural(data.booking.guests, "guest")} · ${formatRwf(data.booking.totalRwf)}`,
            })
        } catch {
            toast.error("Failed to save the changes")
        } finally {
            setSavingDates(false)
        }
    }

    // The host's note: saved alone, nothing else on the booking changes and no email is sent.
    // Resolves true once saved, so the form can close.
    const saveNote = async (booking: Booking, note: string): Promise<boolean> => {
        try {
            const res = await fetch("/api/bookings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: booking.id, note }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data.booking) {
                toast.error(data.error || "Couldn't save the note", { description: "The note is as it was. Try again." })
                return false
            }
            forgetBookings()
            setBookings((prev) => prev.map((b) => (b.id === booking.id ? { ...b, note: data.booking.note } : b)))
            toast.success(data.booking.note ? "Note saved" : "Note removed")
            return true
        } catch {
            toast.error("Couldn't save the note", { description: "The note is as it was. Try again." })
            return false
        }
    }

    // The Calendar's Edit booking: the guest's details and note, with the stay
    // (dates, total, guests) only when it changed. One request; the server saves
    // all of it or none. No email is sent. Resolves true once saved.
    const saveEdit = async (booking: Booking, edit: BookingEdit): Promise<boolean> => {
        setSavingEdit(true)
        try {
            const res = await fetch("/api/bookings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: booking.id,
                    guestName: edit.guestName,
                    guestPhone: edit.guestPhone,
                    guestEmail: edit.guestEmail,
                    note: edit.note,
                    ...(edit.stay ?? {}),
                }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data.booking) {
                const taken: string[] = Array.isArray(data.unavailableDates) ? data.unavailableDates : []
                toast.error(data.error || "Couldn't save the changes", {
                    description: taken.length > 0 ? `Taken: ${taken.map((d) => format(parseISO(d), "MMM d")).join(", ")}` : "Nothing was changed. Try again.",
                })
                return false
            }
            forgetBookings()
            if (edit.stay) options.onChanged?.(booking.id)
            setBookings((prev) => prev.map((b) => (b.id === booking.id ? { ...b, ...data.booking } : b)))
            setEditingDates(null)
            toast.success("Booking updated")
            askToSyncIfNeeded(booking, data.booking, booking.house, booking.id)
            return true
        } catch {
            toast.error("Couldn't save the changes", { description: "Nothing was changed. Try again." })
            return false
        } finally {
            setSavingEdit(false)
        }
    }

    const handleDelete = async (id: string) => {
        setDeletingBooking(id)
        try {
            const res = await fetch(`/api/bookings?id=${id}`, {
                method: "DELETE",
            })
            if (res.ok) {
                forgetBookings()
                options.onChanged?.(id)
                const gone = bookings.find((b) => b.id === id)
                if (gone) askToSyncIfNeeded(gone, null, gone.house, id)
                setBookings((prev) => prev.filter((b) => b.id !== id))
                options.onDeleted?.(id)
                setConfirmDelete(null)
                setTimeout(() => toast("Booking Deleted", {
                    icon: "🗑️",
                    description: "Permanently removed from the system",
                    duration: 3000,
                    unstyled: true,
                    classNames: {
                        toast: "w-full flex items-start gap-3 bg-orange-500/10 border border-orange-200/60 dark:border-orange-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                        icon: "text-2xl mt-0.5 shrink-0",
                        title: "font-semibold text-orange-800 dark:text-orange-200 text-sm",
                        description: "text-xs text-orange-700/70 dark:text-orange-300/70 mt-0.5",
                    },
                }), 0)
            } else {
                throw new Error("Delete failed")
            }
        } catch {
            setTimeout(() => toast("Something went wrong", {
                icon: "⚠️",
                description: "Failed to delete booking",
                duration: 4000,
                unstyled: true,
                classNames: {
                    toast: "w-full flex items-start gap-3 bg-red-500/10 border border-red-200/60 dark:border-red-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                    icon: "text-2xl mt-0.5 shrink-0",
                    title: "font-semibold text-red-800 dark:text-red-200 text-sm",
                    description: "text-xs text-red-700/70 dark:text-red-300/70 mt-0.5",
                },
            }), 0)
        } finally {
            setDeletingBooking(null)
        }
    }

    return {
        updatingStatus,
        deletingBooking,
        confirmDelete,
        setConfirmDelete,
        rejectingBooking,
        setRejectingBooking,
        confirmingBooking,
        setConfirmingBooking,
        selectedReason,
        setSelectedReason,
        editingDates,
        setEditingDates,
        datesDraft,
        setDatesDraft,
        takenForMove,
        savingDates,
        handleStatusChange,
        openDatesForm,
        handleDatesSave,
        handleDelete,
        saveNote,
        savingEdit,
        saveEdit,
    }
}

/** What the Calendar's Edit booking saves; `stay` only when the dates, total or guests changed. */
export interface BookingEdit {
    guestName: string
    guestPhone: string
    guestEmail: string
    note: string
    stay?: { checkIn: string; checkOut: string; totalRwf: number; guests: number }
}

export type BookingActions = ReturnType<typeof useBookingActions>

/** A booking's details and actions: the inside of its row on the Bookings page. */
export function BookingDetails({
    booking,
    actions,
    compact = false,
    linked = false,
    onUnlink = () => {},
}: {
    booking: Booking
    actions: BookingActions
    compact?: boolean
    /** Merged with an Airbnb reservation: the dates are Airbnb's (the server refuses to move them) */
    linked?: boolean
    /** Takes the Airbnb link away (asked first), so the dates can move */
    onUnlink?: () => Promise<void> | void
}) {
    const {
        updatingStatus,
        deletingBooking,
        confirmDelete,
        setConfirmDelete,
        rejectingBooking,
        setRejectingBooking,
        confirmingBooking,
        setConfirmingBooking,
        selectedReason,
        setSelectedReason,
        editingDates,
        setEditingDates,
        datesDraft,
        setDatesDraft,
        takenForMove,
        savingDates,
        handleStatusChange,
        openDatesForm,
        handleDatesSave,
        handleDelete,
    } = actions
    const checkOutPassed = isAfter(new Date(), parseISO(booking.checkOut))
    const busy = updatingStatus === booking.id
    const panel = compact ? PANEL_COMPACT : PANEL
    // Above the actions: a rule and some room
    const divider = compact ? "pt-3 border-t border-[#EBEBEB]" : "pt-4 border-t border-[#EBEBEB]"

    return (
        <div className={compact ? "px-4 sm:px-5 pb-4 flex flex-col gap-3" : "px-4 sm:px-5 pb-5 flex flex-col gap-4"}>
            <div className={compact ? "grid grid-cols-2 gap-2" : "grid grid-cols-1 sm:grid-cols-3 gap-3"}>
                {/* Guest details */}
                <div className={panel}>
                    <h4 className={PANEL_TITLE}>Guest</h4>
                    <p className="text-foreground [overflow-wrap:anywhere]">{booking.guestName}</p>
                    {booking.guestEmail && (
                        <p className="text-muted-foreground flex items-start gap-1.5 [overflow-wrap:anywhere]">
                            <Mail className="h-3.5 w-3.5 mt-[3px] shrink-0" />
                            {booking.guestEmail}
                        </p>
                    )}
                    <p className="text-muted-foreground flex items-start gap-1.5">
                        <Phone className="h-3.5 w-3.5 mt-[3px] shrink-0" />
                        {booking.guestPhone}
                    </p>
                    <p className="text-muted-foreground">{plural(booking.guests, "guest")}</p>
                </div>

                {/* Stay details */}
                <div className={panel}>
                    <h4 className={PANEL_TITLE}>Stay</h4>
                    <p className="text-foreground">{format(parseISO(booking.checkIn), "EEE, MMM d, yyyy")}</p>
                    <p className="text-muted-foreground">to</p>
                    <p className="text-foreground">{format(parseISO(booking.checkOut), "EEE, MMM d, yyyy")}</p>
                    <p className="text-muted-foreground">
                        {plural(booking.nights, "night")} · {booking.id}
                    </p>
                    {/* Past stays too: dates, total and guests can be put right after the guest has left */}
                    {booking.status !== "cancelled" && (
                        <button
                            type="button"
                            onClick={() => openDatesForm(booking)}
                            aria-expanded={editingDates === booking.id}
                            className="self-start min-h-11 -mb-2 text-sm font-semibold text-foreground underline underline-offset-4"
                        >
                            {linked ? "Change total or guests" : "Change dates, total or guests"}
                        </button>
                    )}
                </div>

                {/* Payment details */}
                <div className={compact ? `${panel} col-span-2` : panel}>
                    <h4 className={PANEL_TITLE}>Payment</h4>
                    <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground">
                            {formatRwf(usdLineToRwf(booking.pricePerNight, booking.source === "manual"))} × {booking.nights}
                        </span>
                        <span className="text-foreground">{formatRwf(usdLineToRwf(booking.pricePerNight, booking.source === "manual") * booking.nights)}</span>
                    </div>
                    {booking.cleaningFee > 0 && (
                        <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground">Cleaning</span>
                            <span className="text-foreground">{formatRwf(usdLineToRwf(booking.cleaningFee, booking.source === "manual"))}</span>
                        </div>
                    )}
                    <div className="flex justify-between gap-2 font-bold border-t border-border pt-1.5">
                        <span className="text-foreground">Total</span>
                        <span className="text-foreground">{formatRwf(booking.totalRwf)}</span>
                    </div>
                    <p className="text-[13px] text-muted-foreground">≈ {formatUsd(booking.total)}</p>
                    {booking.momoTransactionId && (
                        <p className="text-[13px] font-mono text-muted-foreground [overflow-wrap:anywhere]">
                            MoMo: {booking.momoTransactionId}
                        </p>
                    )}
                </div>
            </div>

            {/* Change dates */}
            <Fold open={editingDates === booking.id}>
                <form
                    onSubmit={(e) => {
                        e.preventDefault()
                        handleDatesSave(booking)
                    }}
                    className={compact ? "rounded-xl border border-[#DDDDDD] p-3 flex flex-col gap-2.5" : "rounded-xl border border-[#DDDDDD] p-4 flex flex-col gap-3"}
                >
                    {linked ? (
                        <div className="rounded-xl bg-[#F7F7F7] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                            <span className="flex flex-col">
                                <span className={PANEL_TITLE}>Dates</span>
                                <span className="text-[15px] text-foreground">
                                    {format(parseISO(booking.checkIn), "EEE, MMM d")} → {format(parseISO(booking.checkOut), "EEE, MMM d")}
                                </span>
                            </span>
                            <SetByAirbnb onUnlink={onUnlink} />
                        </div>
                    ) : (
                        <DateRangePicker
                            compact={compact}
                            startLabel="Check-in"
                            endLabel="Check-out"
                            start={datesDraft.checkIn}
                            end={datesDraft.checkOut}
                            onChange={(checkIn, checkOut) => setDatesDraft((d) => ({ ...d, checkIn, checkOut }))}
                            unavailable={takenForMove?.id === booking.id ? takenForMove.nights : undefined}
                        />
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label className={FIELD}>
                            <span className={PANEL_TITLE}>Total, RWF</span>
                            <input
                                type="number"
                                required
                                min="1"
                                inputMode="numeric"
                                value={datesDraft.amount}
                                onChange={(e) => setDatesDraft({ ...datesDraft, amount: e.target.value })}
                                className={`${FIELD_INPUT} tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                            />
                        </label>
                        <label className={FIELD}>
                            <span className={PANEL_TITLE}>Guests</span>
                            <input
                                type="number"
                                required
                                min="1"
                                max="20"
                                step="1"
                                inputMode="numeric"
                                value={datesDraft.guests}
                                onChange={(e) => setDatesDraft({ ...datesDraft, guests: e.target.value })}
                                className={`${FIELD_INPUT} tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                            />
                        </label>
                    </div>
                    <p className="text-[13px] text-muted-foreground">
                        {booking.status === "confirmed" && !linked
                            ? "The calendar moves with the booking: the old nights open up and the new ones are blocked. "
                            : ""}
                        The total and guests stay as they are unless you change them. No email is sent to the guest.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="submit"
                            disabled={savingDates || !datesDraft.checkIn || !datesDraft.checkOut}
                            className={BUTTON_DARK}
                        >
                            {savingDates ? "Saving..." : "Save changes"}
                        </button>
                        <button type="button" onClick={() => setEditingDates(null)} className={BUTTON_OUTLINE}>
                            Cancel
                        </button>
                    </div>
                </form>
            </Fold>

            {/* Special requests */}
            {booking.specialRequests && (
                <p className="text-sm text-foreground">
                    <span className="font-semibold">Special requests: </span>
                    {booking.specialRequests}
                </p>
            )}

            <NotePanel key={booking.id} booking={booking} onSave={(note) => actions.saveNote(booking, note)} compact={compact} />

            {/* Review Actions for Pending */}
            {booking.status === "pending" && (
                <div className={divider}>
                    {checkOutPassed ? (
                        <p className="text-sm text-muted-foreground flex items-center gap-1.5">
                            <AlertCircle className="h-4 w-4" />
                            Check-out date has passed — no actions available
                        </p>
                    ) : (
                        <>
                            <p className="text-sm text-muted-foreground mb-3">
                                Review the booking details and payment info above, then accept or reject.
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleStatusChange(booking.id, "confirmed")}
                                    disabled={busy}
                                    className={BUTTON_DARK}
                                >
                                    Accept Booking
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setRejectingBooking(rejectingBooking === booking.id ? null : booking.id)
                                        setSelectedReason("dates_unavailable")
                                    }}
                                    disabled={busy}
                                    aria-expanded={rejectingBooking === booking.id}
                                    className={BUTTON_OUTLINE}
                                >
                                    Reject Booking
                                </button>
                                <div className="ml-auto flex flex-wrap items-center gap-2">
                                    {confirmDelete === booking.id ? (
                                        <>
                                            <span className="text-sm font-semibold text-primary">Delete permanently?</span>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(booking.id)}
                                                disabled={deletingBooking === booking.id}
                                                className={DELETE_YES}
                                            >
                                                {deletingBooking === booking.id ? "Deleting..." : "Yes, delete"}
                                            </button>
                                            <button type="button" onClick={() => setConfirmDelete(null)} className={DELETE_NO}>
                                                Cancel
                                            </button>
                                        </>
                                    ) : (
                                        <button type="button" onClick={() => setConfirmDelete(booking.id)} className={DELETE_LINK}>
                                            Delete
                                        </button>
                                    )}
                                </div>
                            </div>
                            <Fold open={rejectingBooking === booking.id}>
                                <RejectPanel
                                    selected={selectedReason}
                                    onSelect={setSelectedReason}
                                    onConfirm={() => handleStatusChange(booking.id, "cancelled", selectedReason)}
                                    onCancel={() => setRejectingBooking(null)}
                                    busy={busy}
                                />
                            </Fold>
                        </>
                    )}
                </div>
            )}

            {/* Status Actions for non-pending */}
            {booking.status !== "pending" && !checkOutPassed && (
                <div className={divider}>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-muted-foreground mr-1">Change status:</span>
                        {(["confirmed", "cancelled"] as const).map((s) => {
                            const isActive = booking.status === s
                            return (
                                <button
                                    key={s}
                                    type="button"
                                    onClick={() => {
                                        if (s === "cancelled") {
                                            setConfirmingBooking(null)
                                            setRejectingBooking(rejectingBooking === booking.id ? null : booking.id)
                                            setSelectedReason("dates_unavailable")
                                        } else if (s === "confirmed" && booking.status === "cancelled") {
                                            setRejectingBooking(null)
                                            setConfirmingBooking(confirmingBooking === booking.id ? null : booking.id)
                                        } else {
                                            handleStatusChange(booking.id, s)
                                        }
                                    }}
                                    disabled={isActive || busy}
                                    aria-pressed={isActive}
                                    className={`min-h-11 px-4 rounded-full border text-sm font-semibold disabled:cursor-not-allowed ${isActive
                                        ? "border-foreground bg-foreground text-background"
                                        : "border-[#B0B0B0] bg-card text-foreground hover:bg-[#F7F7F7] disabled:opacity-45"
                                        }`}
                                >
                                    {STATUS_LABEL[s]}
                                </button>
                            )
                        })}
                    </div>
                    <Fold open={confirmingBooking === booking.id}>
                        <ConfirmPanel
                            booking={booking}
                            onConfirm={() => {
                                setConfirmingBooking(null)
                                handleStatusChange(booking.id, "confirmed")
                            }}
                            onCancel={() => setConfirmingBooking(null)}
                            busy={busy}
                        />
                    </Fold>
                    <Fold open={rejectingBooking === booking.id}>
                        <RejectPanel
                            booking={booking.status === "confirmed" ? booking : undefined}
                            selected={selectedReason}
                            onSelect={setSelectedReason}
                            onConfirm={() => handleStatusChange(booking.id, "cancelled", selectedReason)}
                            onCancel={() => setRejectingBooking(null)}
                            busy={busy}
                        />
                    </Fold>
                </div>
            )}

            {/* Past checkout notice for non-pending */}
            {booking.status !== "pending" && checkOutPassed && (
                <p className={`${divider} text-sm text-muted-foreground flex items-center gap-1.5`}>
                    <AlertCircle className="h-4 w-4" />
                    Check-out date has passed — no actions available
                </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Booked at timestamp */}
                <p className="text-[13px] text-muted-foreground">
                    Booked on {format(parseISO(booking.createdAt), "MMM d, yyyy 'at' h:mm a")}
                </p>

                {/* Delete: pending bookings still under review have it beside Accept / Reject */}
                {!(booking.status === "pending" && !checkOutPassed) && (
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        {confirmDelete === booking.id ? (
                            <>
                                <span className="text-sm font-semibold text-primary">
                                    {booking.status === "confirmed"
                                        ? "Delete permanently? Its dates open up again and it leaves the earnings. No email is sent."
                                        : "Delete permanently?"}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => handleDelete(booking.id)}
                                    disabled={deletingBooking === booking.id}
                                    className={DELETE_YES}
                                >
                                    {deletingBooking === booking.id ? "Deleting..." : "Yes, delete"}
                                </button>
                                <button type="button" onClick={() => setConfirmDelete(null)} className={DELETE_NO}>
                                    Cancel
                                </button>
                            </>
                        ) : (
                            <button type="button" onClick={() => setConfirmDelete(booking.id)} className={DELETE_LINK}>
                                Delete booking
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}

/** The host's note on a booking: shown, added, changed or cleared here. */
export function NotePanel({ booking, onSave, compact = false }: { booking: Booking; onSave: (note: string) => Promise<boolean>; compact?: boolean }) {
    const note = booking.note ?? ""
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(note)
    const [saving, setSaving] = useState(false)
    const open = () => {
        setDraft(note)
        setEditing(true)
    }
    const save = async () => {
        setSaving(true)
        const ok = await onSave(draft.trim())
        setSaving(false)
        if (ok) setEditing(false)
    }

    if (editing) {
        return (
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    save()
                }}
                className={compact ? "rounded-xl border border-[#DDDDDD] p-3 flex flex-col gap-2.5" : "rounded-xl border border-[#DDDDDD] p-4 flex flex-col gap-3"}
            >
                <label className={FIELD}>
                    <span className={PANEL_TITLE}>Note · only you see it</span>
                    <textarea
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        maxLength={NOTE_MAX}
                        rows={3}
                        autoFocus
                        placeholder="Arrival time, who paid, anything to remember"
                        className={`${FIELD_INPUT} resize-y placeholder:text-[#B0B0B0]`}
                    />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" disabled={saving || draft.trim() === note} className={BUTTON_DARK}>
                        {saving ? "Saving..." : "Save note"}
                    </button>
                    <button type="button" onClick={() => setEditing(false)} className={BUTTON_OUTLINE}>
                        Cancel
                    </button>
                </div>
            </form>
        )
    }
    if (!note) {
        return (
            <button type="button" onClick={open} className="self-start min-h-11 text-sm font-semibold text-foreground underline underline-offset-4">
                Add a note
            </button>
        )
    }
    return (
        <div className={compact ? PANEL_COMPACT : PANEL}>
            <h4 className={PANEL_TITLE}>Note</h4>
            <p className="text-foreground whitespace-pre-line [overflow-wrap:anywhere]">{note}</p>
            <button type="button" onClick={open} className="self-start min-h-11 -mb-2 text-sm font-semibold text-foreground underline underline-offset-4">
                Edit note
            </button>
        </div>
    )
}
