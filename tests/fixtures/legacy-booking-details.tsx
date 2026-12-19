// @ts-nocheck -- a frozen copy, typed loosely on purpose
// A frozen copy of the expanded booking on the Bookings page as it was at
// commit ca171f2 (app/admin/bookings/page.tsx, lines 480-782), before it moved
// to components/booking-details.tsx. tests/booking-details.test.cjs renders
// both and checks they give the same HTML. Do not edit.
import { format, parseISO, isAfter } from "date-fns"
import { Phone, Mail, AlertCircle } from "lucide-react"
import { formatRwf, formatUsd, usdLineToRwf } from "@/lib/currency"
import { BUTTON_DARK, BUTTON_OUTLINE, ConfirmPanel, Fold, RejectPanel } from "@/components/admin-booking-review"
import { DateRangePicker } from "@/components/date-range-picker"

const STATUS_LABEL: Record<string, string> = { pending: "Pending", confirmed: "Confirmed", cancelled: "Cancelled" }

const PANEL = "min-w-0 rounded-xl bg-[#F7F7F7] p-4 flex flex-col gap-1.5 text-sm"
const PANEL_TITLE = "text-[13px] font-semibold text-muted-foreground"
const FIELD = "rounded-xl border border-[#B0B0B0] bg-card px-3.5 py-2.5 flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground"
const FIELD_INPUT = "w-full bg-transparent text-[16px] text-foreground outline-none"
const DELETE_LINK = "min-h-11 px-2 text-sm font-semibold text-primary underline underline-offset-4"
const DELETE_YES = "min-h-11 px-4 rounded-full bg-primary text-primary-foreground text-sm font-bold hover:bg-primary/90 disabled:opacity-45"
const DELETE_NO = "min-h-11 px-4 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground hover:bg-[#F7F7F7]"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function LegacyBookingDetails({ booking, s }: { booking: any; s: any }) {
    const { updatingStatus, deletingBooking, confirmDelete, setConfirmDelete, rejectingBooking, setRejectingBooking, confirmingBooking, setConfirmingBooking, selectedReason, setSelectedReason, editingDates, setEditingDates, datesDraft, setDatesDraft, takenForMove, savingDates, handleStatusChange, openDatesForm, handleDatesSave, handleDelete } = s
    const checkOutPassed = isAfter(new Date(), parseISO(booking.checkOut))
    const busy = updatingStatus === booking.id
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
    return (
                                    <div className="px-4 sm:px-5 pb-5 flex flex-col gap-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            {/* Guest details */}
                                            <div className={PANEL}>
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
                                            <div className={PANEL}>
                                                <h4 className={PANEL_TITLE}>Stay</h4>
                                                <p className="text-foreground">{format(parseISO(booking.checkIn), "EEE, MMM d, yyyy")}</p>
                                                <p className="text-muted-foreground">to</p>
                                                <p className="text-foreground">{format(parseISO(booking.checkOut), "EEE, MMM d, yyyy")}</p>
                                                <p className="text-muted-foreground">
                                                    {plural(booking.nights, "night")} · {booking.id}
                                                </p>
                                                {booking.status !== "cancelled" && !checkOutPassed && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openDatesForm(booking)}
                                                        aria-expanded={editingDates === booking.id}
                                                        className="self-start min-h-11 -mb-2 text-sm font-semibold text-foreground underline underline-offset-4"
                                                    >
                                                        Change dates, total or guests
                                                    </button>
                                                )}
                                            </div>

                                            {/* Payment details */}
                                            <div className={PANEL}>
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
                                                className="rounded-xl border border-[#DDDDDD] p-4 flex flex-col gap-3"
                                            >
                                                <DateRangePicker
                                                    startLabel="Check-in"
                                                    endLabel="Check-out"
                                                    start={datesDraft.checkIn}
                                                    end={datesDraft.checkOut}
                                                    onChange={(checkIn, checkOut) => setDatesDraft((d) => ({ ...d, checkIn, checkOut }))}
                                                    unavailable={takenForMove?.id === booking.id ? takenForMove.nights : undefined}
                                                />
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
                                                    {booking.status === "confirmed"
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

                                        {/* Review Actions for Pending */}
                                        {booking.status === "pending" && (
                                            <div className="pt-4 border-t border-[#EBEBEB]">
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
                                            <div className="pt-4 border-t border-[#EBEBEB]">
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
                                            <p className="pt-4 border-t border-[#EBEBEB] text-sm text-muted-foreground flex items-center gap-1.5">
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
