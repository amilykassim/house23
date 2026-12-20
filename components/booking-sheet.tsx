"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { differenceInCalendarDays, format, isAfter, parseISO } from "date-fns"
import { ChevronRight, Lock, Minus, Plus } from "lucide-react"
import { ADMIN_NIGHTLY_PRICE_RWF, formatRwf, formatUsd, usdLineToRwf } from "@/lib/currency"
import { REJECTION_REASONS, type RejectionReason } from "@/lib/rejection-reasons"
import { NOTE_MAX } from "@/lib/booking-note"
import { CHECK_IN_TIME, CHECKOUT_TIME } from "@/lib/stay-times"
import { Fold, StatusPill } from "@/components/admin-booking-review"
import { RangeCalendar } from "@/components/date-range-picker"
import { nextFocusIndex } from "@/components/admin-modal"
import type { Booking, BookingActions } from "@/components/booking-details"

// The Calendar's booking, in its modal and its phone sheet: a quiet receipt
// with one main button, and Edit booking taking its place as grouped rows
// (label left, value right). Cancel, reject, confirm again and delete each ask
// first in a small pop-up. The Bookings page keeps BookingDetails.

export const GROUP = "rounded-2xl bg-[#F7F7F7] overflow-hidden"
export const ROW = "flex items-center gap-3 min-h-[52px] px-3.5 border-t border-[#EBEBEB] first:border-t-0"
const LABEL = "w-[84px] shrink-0 text-sm text-muted-foreground"
const VALUE = "min-w-0 flex-1 text-right text-[15px] text-foreground [overflow-wrap:anywhere]"
// 16px, so an iPhone doesn't zoom in on a tap
export const INPUT = "min-w-0 flex-1 bg-transparent text-right text-[16px] text-foreground outline-none placeholder:text-[#B0B0B0]"
const CAPTION = "mt-4 mb-1.5 px-1 text-xs font-bold uppercase tracking-[0.04em] text-[#8A8A8A]"
const PRIMARY =
    "w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85 transition-[background-color,opacity,transform] duration-200 active:scale-[0.98] disabled:opacity-35"
const SECONDARY =
    "min-h-12 rounded-xl border border-[#D0D0D0] bg-card text-[15px] font-semibold text-foreground hover:bg-[#F7F7F7] transition-[background-color,transform] duration-200 active:scale-[0.98]"
const LINK = "min-h-11 px-1 text-[13px] font-semibold underline underline-offset-4"
const STEP =
    "w-[34px] h-[34px] shrink-0 rounded-full border border-[#D0D0D0] bg-card flex items-center justify-center text-foreground transition-transform active:scale-95 disabled:opacity-35"
const EASE_OUT = [0.2, 0.8, 0.2, 1] as const
// Pinned to the bottom. In the phone sheet it also covers the sheet's own bottom
// padding, so nothing scrolls out under it; in the modal it keeps its round corners.
const FOOTER =
    "sticky z-10 bg-card px-4 sm:px-5 pt-3 bottom-[calc(max(20px,env(safe-area-inset-bottom))*-1)] -mb-[max(20px,env(safe-area-inset-bottom))] pb-[max(20px,env(safe-area-inset-bottom))] md:bottom-0 md:mb-0 md:pb-5 md:rounded-b-3xl"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const shortDay = (key: string) => format(parseISO(key), "MMM d")
const MAX_GUESTS = 20

type Ask = "cancel" | "reject" | "confirm" | "delete" | null

/**
 * A booking's receipt and Edit booking. Edit is open while `actions.editingDates` is this booking.
 * `linked`: merged with an Airbnb reservation, so its dates are Airbnb's and Edit doesn't move them.
 */
export function BookingSheet({
    booking,
    actions,
    linked = false,
    onUnlink = () => {},
}: {
    booking: Booking
    actions: BookingActions
    linked?: boolean
    /** Takes the Airbnb link away (asked first), so the dates can move */
    onUnlink?: () => Promise<void> | void
}) {
    const editing = actions.editingDates === booking.id
    // Only a switch between the receipt and Edit plays the rise, not the first opening
    const shownFirst = useRef(editing)
    const switched = useRef(false)
    if (shownFirst.current !== editing) switched.current = true

    return (
        <div className="flex flex-col">
            {editing ? (
                <EditBooking key="edit" booking={booking} actions={actions} linked={linked} onUnlink={onUnlink} rise={switched.current} />
            ) : (
                <Receipt key="view" booking={booking} actions={actions} rise={switched.current} />
            )}
        </div>
    )
}

/** Fades in and rises a little; `delay` staggers a screen's parts. */
function Rise({ on, delay = 0, className, children }: { on: boolean; delay?: number; className?: string; children: ReactNode }) {
    const still = useReducedMotion()
    return (
        <motion.div
            className={className}
            initial={on && !still ? { opacity: 0, y: 14 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38, ease: EASE_OUT, delay }}
            // Keeps the fade in script: the browser's own hand-back winks on iPhone (see AdminModal)
            onUpdate={() => {}}
        >
            {children}
        </motion.div>
    )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className={ROW}>
            <span className={LABEL}>{label}</span>
            <span className={VALUE}>{children}</span>
        </div>
    )
}

// --- The receipt ---

function Receipt({ booking, actions, rise }: { booking: Booking; actions: BookingActions; rise: boolean }) {
    const manual = booking.source === "manual"
    const rate = usdLineToRwf(booking.pricePerNight, manual)
    const cleaning = booking.cleaningFee > 0 ? usdLineToRwf(booking.cleaningFee, manual) : 0
    const note = booking.note ?? ""

    return (
        <>
            <Rise on={rise} className="px-4 sm:px-5 pt-1 md:pt-4 flex flex-col items-center gap-1.5 text-center">
                <p className="text-[13px] text-muted-foreground">
                    {booking.houseName} · {shortDay(booking.checkIn)} → {shortDay(booking.checkOut)} · {plural(booking.nights, "night")}
                </p>
                <StatusPill status={booking.status} />
            </Rise>

            <Rise on={rise} delay={0.05} className="px-4 sm:px-5 pt-4 flex flex-col gap-3">
                <div className={GROUP}>
                    <Row label="Check-in">
                        {format(parseISO(booking.checkIn), "EEE, MMM d")} · {CHECK_IN_TIME}
                    </Row>
                    <Row label="Checkout">
                        {format(parseISO(booking.checkOut), "EEE, MMM d")} · {CHECKOUT_TIME}
                    </Row>
                    <Row label="Guests">{booking.guests}</Row>
                    <Row label="Phone">{booking.guestPhone || <span className="text-muted-foreground">None given</span>}</Row>
                    {booking.guestEmail && <Row label="Email">{booking.guestEmail}</Row>}
                </div>

                <div className={`${GROUP} p-3.5 flex flex-col gap-1`}>
                    <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-bold text-foreground">Total paid</span>
                        <span className="text-[19px] font-extrabold text-foreground tabular-nums">{formatRwf(booking.totalRwf)}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                        <span>
                            {formatRwf(rate)} × {plural(booking.nights, "night")}
                            {cleaning > 0 && ` + ${formatRwf(cleaning)} cleaning`}
                        </span>
                        <span className="shrink-0">≈ {formatUsd(booking.total)}</span>
                    </div>
                    {booking.momoTransactionId && (
                        <p className="text-xs font-mono text-muted-foreground [overflow-wrap:anywhere]">MoMo: {booking.momoTransactionId}</p>
                    )}
                </div>

                {booking.specialRequests && (
                    <div className={`${GROUP} px-3.5 py-3 text-sm`}>
                        <span className="block text-xs font-semibold text-muted-foreground">Guest&apos;s request</span>
                        <span className="text-foreground whitespace-pre-line [overflow-wrap:anywhere]">{booking.specialRequests}</span>
                    </div>
                )}
                {note && (
                    <div className={`${GROUP} px-3.5 py-3 text-sm`}>
                        <span className="block text-xs font-semibold text-muted-foreground">Note · only you see it</span>
                        <span className="text-foreground whitespace-pre-line [overflow-wrap:anywhere]">{note}</span>
                    </div>
                )}
                <p className="text-center text-xs text-[#8A8A8A]">
                    {booking.id} · booked {format(parseISO(booking.createdAt), "MMM d, yyyy")}
                </p>
            </Rise>

            <Rise on={rise} delay={0.1} className={`${FOOTER} flex flex-col gap-1.5`}>
                <BookingButtons booking={booking} actions={actions} onEdit={() => actions.openDatesForm(booking)} />
            </Rise>
        </>
    )
}

/**
 * A booking's one main button and its quiet links, in the receipt's footer and
 * in the Calendar's stay card: Accept while it waits (Edit booking and Reject
 * as links), else Edit booking; Cancel booking or Confirm it again; Delete.
 * Each of the last asks first in a small pop-up.
 */
export function BookingButtons({
    booking,
    actions,
    onEdit,
    primary = PRIMARY,
}: {
    booking: Booking
    actions: BookingActions
    onEdit: () => void
    /** The main button's look: the receipt's by default, the stay card's pill there */
    primary?: string
}) {
    const [ask, setAsk] = useState<Ask>(null)
    const [reason, setReason] = useState<RejectionReason>("dates_unavailable")
    const busy = actions.updatingStatus === booking.id
    const deleting = actions.deletingBooking === booking.id
    const past = isAfter(new Date(), parseISO(booking.checkOut))
    const reviewing = booking.status === "pending" && !past

    const close = () => setAsk(null)
    const setStatus = async (status: Booking["status"], why?: RejectionReason) => {
        await actions.handleStatusChange(booking.id, status, why)
        close()
    }
    const remove = async () => {
        await actions.handleDelete(booking.id)
        close()
    }
    const told = booking.guestEmail ? "The guest gets an email" : "There is no email for this guest, so nobody is told."

    return (
        <>
            {reviewing ? (
                <button type="button" onClick={() => actions.handleStatusChange(booking.id, "confirmed")} disabled={busy} className={primary}>
                    {busy ? "Accepting..." : "Accept booking"}
                </button>
            ) : (
                <button type="button" onClick={onEdit} className={primary}>
                    Edit booking
                </button>
            )}
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-4">
                    {reviewing && (
                        <button type="button" onClick={onEdit} className={`${LINK} text-foreground`}>
                            Edit booking
                        </button>
                    )}
                    {reviewing && (
                        <button type="button" onClick={() => setAsk("reject")} className={`${LINK} text-foreground`}>
                            Reject
                        </button>
                    )}
                    {booking.status === "confirmed" && !past && (
                        <button type="button" onClick={() => setAsk("cancel")} className={`${LINK} text-foreground`}>
                            Cancel booking
                        </button>
                    )}
                    {booking.status === "cancelled" && !past && (
                        <button type="button" onClick={() => setAsk("confirm")} className={`${LINK} text-foreground`}>
                            Confirm it again
                        </button>
                    )}
                </div>
                <button type="button" onClick={() => setAsk("delete")} className={`${LINK} text-primary`}>
                    Delete
                </button>
            </div>

            <ConfirmDialog
                open={ask === "cancel" || ask === "reject"}
                onClose={close}
                busy={busy}
                title={ask === "reject" ? "Reject this booking?" : "Cancel this booking?"}
                confirm={ask === "reject" ? "Reject booking" : "Cancel booking"}
                onConfirm={() => setStatus("cancelled", reason)}
            >
                <p>
                    {booking.status === "confirmed" && `${shortDay(booking.checkIn)} → ${shortDay(booking.checkOut)} open up again on the calendar. `}
                    {booking.guestEmail ? `${told} with the reason.` : told}
                </p>
                <p className="mt-3 text-xs font-semibold text-muted-foreground">Reason</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {(Object.keys(REJECTION_REASONS) as RejectionReason[]).map((r) => (
                        <button
                            key={r}
                            type="button"
                            onClick={() => setReason(r)}
                            aria-pressed={reason === r}
                            className={`min-h-9 px-3 rounded-full border text-[13px] font-semibold transition-colors duration-200 ${reason === r
                                ? "border-foreground bg-foreground text-background"
                                : "border-[#D0D0D0] bg-card text-foreground"
                                }`}
                        >
                            {REJECTION_REASONS[r].label}
                        </button>
                    ))}
                </div>
            </ConfirmDialog>

            <ConfirmDialog
                open={ask === "confirm"}
                onClose={close}
                busy={busy}
                title="Confirm this booking again?"
                confirm="Confirm booking"
                onConfirm={() => setStatus("confirmed")}
            >
                <p>
                    {shortDay(booking.checkIn)} → {shortDay(booking.checkOut)} are blocked on the calendar again.{" "}
                    {booking.guestEmail ? `${told} confirming it.` : told}
                </p>
            </ConfirmDialog>

            <ConfirmDialog
                open={ask === "delete"}
                onClose={close}
                busy={deleting}
                title="Delete this booking for good?"
                confirm="Delete"
                onConfirm={remove}
            >
                <p>
                    {booking.status === "confirmed" ? "It leaves the calendar and your earnings, and its nights open up again. " : ""}
                    No email is sent. This can&apos;t be undone.
                </p>
            </ConfirmDialog>
        </>
    )
}

// --- Edit booking ---

function EditBooking({
    booking,
    actions,
    linked,
    onUnlink,
    rise,
}: {
    booking: Booking
    actions: BookingActions
    linked: boolean
    onUnlink: () => Promise<void> | void
    rise: boolean
}) {
    const { datesDraft, setDatesDraft, takenForMove, savingEdit, saveEdit, setEditingDates } = actions
    const [name, setName] = useState(booking.guestName)
    const [phone, setPhone] = useState(booking.guestPhone)
    const [email, setEmail] = useState(booking.guestEmail)
    const [note, setNote] = useState(booking.note ?? "")
    const [calendar, setCalendar] = useState(false)
    // A cancelled booking can't move: only its guest and note change
    const canMove = booking.status !== "cancelled"

    // Merged with Airbnb: the dates stay Airbnb's (guests and total still change, sent with them)
    const { checkIn, checkOut } = linked ? booking : datesDraft
    const nights = checkIn && checkOut ? differenceInCalendarDays(parseISO(checkOut), parseISO(checkIn)) : 0
    // Free nights stay free (at least one night stays paid), as the server keeps them
    const paidNights = nights - Math.min(booking.freeNights ?? 0, Math.max(nights - 1, 0))
    const setPrice = paidNights * ADMIN_NIGHTLY_PRICE_RWF
    const amount = Number(datesDraft.amount)
    const guests = Number(datesDraft.guests) || booking.guests

    const stayChanged =
        canMove &&
        (checkIn !== booking.checkIn ||
            checkOut !== booking.checkOut ||
            Math.round(amount) !== Math.round(booking.totalRwf) ||
            guests !== booking.guests)
    const detailsChanged =
        name.trim() !== booking.guestName ||
        phone.trim() !== booking.guestPhone ||
        email.trim() !== booking.guestEmail ||
        note.trim() !== (booking.note ?? "")
    const valid = name.trim() !== "" && (!stayChanged || (!!checkIn && !!checkOut && amount > 0))
    const canSave = (stayChanged || detailsChanged) && valid && !savingEdit

    const save = () => {
        if (!canSave) return
        saveEdit(booking, {
            guestName: name.trim(),
            guestPhone: phone.trim(),
            guestEmail: email.trim(),
            note: note.trim(),
            stay: stayChanged && checkIn && checkOut ? { checkIn, checkOut, totalRwf: Math.round(amount), guests } : undefined,
        })
    }
    const stepGuests = (by: number) =>
        setDatesDraft((d) => ({ ...d, guests: String(Math.min(MAX_GUESTS, Math.max(1, (Number(d.guests) || booking.guests) + by))) }))

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault()
                save()
            }}
            className="flex flex-col"
        >
            <Rise on={rise} className="px-4 sm:px-5 pt-1 md:pt-4 text-center">
                <p className="text-[13px] text-muted-foreground">
                    {booking.houseName} · {booking.id}
                </p>
            </Rise>

            <Rise on={rise} delay={0.05} className="px-4 sm:px-5 pb-4">
                <p className={CAPTION}>Guest</p>
                <div className={GROUP}>
                    <label className={ROW}>
                        <span className={LABEL}>Name</span>
                        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" placeholder="Guest name" className={INPUT} />
                    </label>
                    <label className={ROW}>
                        <span className={LABEL}>Phone</span>
                        <input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} type="tel" inputMode="tel" autoComplete="off" placeholder="Add" className={INPUT} />
                    </label>
                    <label className={ROW}>
                        <span className={LABEL}>Email</span>
                        <input value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} type="email" inputMode="email" autoComplete="off" placeholder="Add" className={INPUT} />
                    </label>
                </div>

                {canMove && (
                    <>
                        <p className={CAPTION}>Stay</p>
                        <div className={GROUP}>
                            {linked ? (
                                <div className={ROW}>
                                    <span className={LABEL}>Dates</span>
                                    <span className={`${VALUE} flex flex-col items-end`}>
                                        <span className="text-[16px]">
                                            {shortDay(booking.checkIn)} → {shortDay(booking.checkOut)}
                                        </span>
                                        <SetByAirbnb onUnlink={onUnlink} />
                                    </span>
                                </div>
                            ) : (
                            <>
                            <button type="button" onClick={() => setCalendar((o) => !o)} aria-expanded={calendar} className={`${ROW} w-full text-left`}>
                                <span className={LABEL}>Dates</span>
                                <span className={`${VALUE} text-[16px]`}>
                                    {checkIn ? `${shortDay(checkIn)} → ${checkOut ? shortDay(checkOut) : "pick checkout"}` : "Pick dates"}
                                </span>
                                <ChevronRight
                                    aria-hidden="true"
                                    className={`h-4 w-4 shrink-0 text-[#8A8A8A] transition-transform duration-300 ${calendar ? "rotate-90" : ""}`}
                                />
                            </button>
                            <Fold open={calendar}>
                                <div className="px-2 pb-2">
                                    <RangeCalendar
                                        start={checkIn}
                                        end={checkOut}
                                        onChange={(start, end) => setDatesDraft((d) => ({ ...d, checkIn: start, checkOut: end }))}
                                        onDone={() => setCalendar(false)}
                                        unavailable={takenForMove?.id === booking.id ? takenForMove.nights : undefined}
                                    />
                                </div>
                            </Fold>
                            </>
                            )}
                            <div className={ROW}>
                                <span className={LABEL}>Guests</span>
                                <span className={`${VALUE} text-[16px] tabular-nums`}>{guests}</span>
                                <button type="button" onClick={() => stepGuests(-1)} disabled={guests <= 1} aria-label="One guest fewer" className={STEP}>
                                    <Minus className="h-3.5 w-3.5" />
                                </button>
                                <button type="button" onClick={() => stepGuests(1)} disabled={guests >= MAX_GUESTS} aria-label="One guest more" className={STEP}>
                                    <Plus className="h-3.5 w-3.5" />
                                </button>
                            </div>
                        </div>

                        <p className={CAPTION}>Price</p>
                        <div className={GROUP}>
                            <label className={ROW}>
                                <span className={LABEL}>Total paid</span>
                                <input
                                    value={datesDraft.amount}
                                    onChange={(e) => setDatesDraft((d) => ({ ...d, amount: e.target.value.replace(/[^0-9]/g, "") }))}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    aria-label="Total paid, RWF"
                                    className={`${INPUT} font-bold tabular-nums`}
                                />
                                <span className="shrink-0 text-[13px] text-[#8A8A8A]">RWF</span>
                            </label>
                            {nights > 0 && (
                                <div className={`${ROW} min-h-11`}>
                                    <span className="min-w-0 flex-1 text-[13px] text-muted-foreground">
                                        Set price · {plural(paidNights, "night")} × {ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} ={" "}
                                        {setPrice.toLocaleString("en-US")}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setDatesDraft((d) => ({ ...d, amount: String(setPrice) }))}
                                        className={`${LINK} text-foreground`}
                                    >
                                        Use it
                                    </button>
                                </div>
                            )}
                        </div>
                    </>
                )}

                <p className={CAPTION}>Note · only you see it</p>
                <div className={`${GROUP} px-3.5 py-3`}>
                    <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={NOTE_MAX}
                        rows={2}
                        aria-label="Note"
                        placeholder="Arrival time, who paid, anything to remember"
                        className="w-full resize-none bg-transparent text-[16px] text-foreground outline-none placeholder:text-[#B0B0B0]"
                    />
                </div>
                <p className="mt-3 px-1 text-xs leading-relaxed text-[#8A8A8A]">
                    {canMove && !linked && booking.status === "confirmed" ? "New dates move the booking on the calendar. " : ""}No email goes to the guest.
                </p>
            </Rise>

            <Rise on={rise} delay={0.1} className={`${FOOTER} border-t border-[#EFEFEF] flex gap-2`}>
                <button type="button" onClick={() => setEditingDates(null)} className={`${SECONDARY} flex-1`}>
                    Cancel
                </button>
                <button type="submit" disabled={!canSave} className={`${PRIMARY} flex-[2]`}>
                    {savingEdit ? "Saving..." : "Save changes"}
                </button>
            </Rise>
        </form>
    )
}

// --- Merged with Airbnb: the dates are Airbnb's ---

// The server refuses to move a booking merged with an Airbnb reservation
// (PATCH /api/bookings, 409). Where its dates would be picked (Edit booking
// here, Change dates on the Bookings page) they show as "Set by Airbnb", with
// Unlink beside them: it asks first, then the dates can move again.

/** What unlinking does, in the pop-up that asks first (the stay card's Unlink too). */
export function UnlinkWarning() {
    return (
        <p>
            The booking keeps its guest, total and note. The Airbnb reservation shows on its own again, and these nights may show as a
            double booking until you resolve them. No email is sent.
        </p>
    )
}

/**
 * "Set by Airbnb · Unlink". The pop-up closes first and the unlink follows, so
 * it fades out before the dates open up; the page tells the host with a toast.
 */
export function SetByAirbnb({ onUnlink }: { onUnlink: () => Promise<void> | void }) {
    const [ask, setAsk] = useState(false)
    return (
        <span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <Lock aria-hidden="true" className="h-3 w-3" strokeWidth={2.6} />
            Set by Airbnb ·
            <button type="button" onClick={() => setAsk(true)} className="min-h-8 font-semibold text-foreground underline underline-offset-4">
                Unlink
            </button>
            <ConfirmDialog
                open={ask}
                onClose={() => setAsk(false)}
                busy={false}
                title="Unlink from Airbnb?"
                confirm="Unlink"
                keep="Keep linked"
                onConfirm={() => {
                    setAsk(false)
                    void onUnlink()
                }}
            >
                <UnlinkWarning />
            </ConfirmDialog>
        </span>
    )
}

// --- The pop-up that asks first ---

const DIALOG_FOCUSABLE = "button:not([disabled])"

/**
 * A small dialog over the booking: dims it, scales in, fades out. It is put on
 * the page's body, so the sheet's slide can't hold it, and it takes Escape and
 * Tab before the sheet does.
 */
export function ConfirmDialog({
    open,
    onClose,
    busy,
    title,
    confirm,
    onConfirm,
    keep = "Keep it",
    children,
}: {
    open: boolean
    onClose: () => void
    busy: boolean
    title: string
    confirm: string
    onConfirm: () => void
    /** The button that closes it without acting */
    keep?: string
    children: ReactNode
}) {
    const card = useRef<HTMLDivElement>(null)
    const closeRef = useRef(onClose)
    closeRef.current = busy ? () => {} : onClose
    const still = useReducedMotion()
    // The last words stay while it fades out
    const shown = useRef({ title, confirm, keep, children })
    if (open) shown.current = { title, confirm, keep, children }
    const [mounted, setMounted] = useState(false)
    useEffect(() => setMounted(true), [])

    useEffect(() => {
        if (!open) return
        const opener = document.activeElement as HTMLElement | null
        card.current?.querySelector<HTMLElement>(DIALOG_FOCUSABLE)?.focus()
        // On the window, before it reaches the document: the sheet's own Escape and Tab never see it
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault()
                e.stopPropagation()
                closeRef.current()
                return
            }
            if (e.key !== "Tab" || !card.current) return
            e.preventDefault()
            e.stopPropagation()
            const items = Array.from(card.current.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE))
            const next = nextFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey)
            if (next >= 0) items[next].focus()
        }
        window.addEventListener("keydown", onKey, true)
        return () => {
            window.removeEventListener("keydown", onKey, true)
            opener?.focus?.()
        }
    }, [open])

    if (!mounted) return null
    const last = shown.current
    return createPortal(
        <AnimatePresence>
            {open && (
                <div key="ask" className="fixed inset-0 z-[60] flex items-center justify-center p-5">
                    <motion.button
                        type="button"
                        tabIndex={-1}
                        aria-hidden="true"
                        onClick={() => closeRef.current()}
                        className="absolute inset-0 cursor-default"
                        initial={{ backgroundColor: "rgba(0, 0, 0, 0)" }}
                        animate={{ backgroundColor: "rgba(0, 0, 0, 0.45)" }}
                        exit={{ backgroundColor: "rgba(0, 0, 0, 0)" }}
                        transition={{ duration: still ? 0 : 0.22, ease: "easeOut" }}
                    />
                    <motion.div
                        ref={card}
                        role="alertdialog"
                        aria-modal="true"
                        aria-label={last.title}
                        className="relative w-full max-w-[400px] rounded-[22px] bg-card px-5 pt-[22px] pb-[18px] shadow-[0_24px_64px_rgba(0,0,0,0.28)]"
                        initial={still ? false : { opacity: 0, scale: 0.94, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }}
                        transition={{ type: "spring", stiffness: 420, damping: 30, opacity: { duration: 0.18, ease: "easeOut" } }}
                        onUpdate={() => {}}
                    >
                        <h3 className="text-lg font-extrabold text-foreground">{last.title}</h3>
                        <div className="mt-2 text-sm leading-relaxed text-[#484848]">{last.children}</div>
                        <div className="mt-5 flex gap-2">
                            <button type="button" onClick={() => closeRef.current()} className={`${SECONDARY} flex-1 min-h-[46px]`}>
                                {last.keep}
                            </button>
                            <button type="button" onClick={onConfirm} disabled={busy} className={`${PRIMARY} flex-1 min-h-[46px]`}>
                                {busy ? "One moment..." : last.confirm}
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>,
        document.body
    )
}
