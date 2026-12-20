import type { ReactNode } from "react"
import { Link2 } from "lucide-react"

// The Calendar's selected stay, its top half (option B): the house as a small
// label, two badges under the guest's name, one card with the dates, times and
// total, and the Airbnb link with Unlink beneath it.

export type StayStatus = { text: string; bg: string; fg: string }

/** Under the guest's name: when the stay is (black while it is going on), then its status */
export function StayBadges({ headline, now, status }: { headline: string; now: boolean; status: StayStatus }) {
    return (
        <span className="mt-1.5 flex flex-wrap gap-1.5">
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${now ? "bg-foreground text-background" : "bg-[#F2F2F2] text-[#484848]"}`}>
                {headline}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold" style={{ background: status.bg, color: status.fg }}>
                {status.text}
            </span>
        </span>
    )
}

const LABEL = "text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground"

/**
 * Check-in and checkout side by side, with their times when given, and below
 * them the nights and the total. Without a total (a stay closed on Airbnb) the
 * line keeps the nights alone.
 */
export function StayDatesCard({
    checkIn,
    checkOut,
    checkInTime,
    checkOutTime,
    nights,
    total,
}: {
    checkIn: string
    checkOut: string
    checkInTime?: string
    checkOutTime?: string
    /** "8 nights" */
    nights: string
    total?: ReactNode
}) {
    return (
        <div className="rounded-2xl border border-[#DDDDDD]">
            <div className="grid grid-cols-2 border-b border-[#EBEBEB]">
                <div className="px-3.5 py-3 border-r border-[#EBEBEB]">
                    <div className={LABEL}>Check-in</div>
                    <div className="mt-0.5 text-[15px] font-semibold text-foreground">{checkIn}</div>
                    {checkInTime && <div className="text-[13px] text-muted-foreground">{checkInTime}</div>}
                </div>
                <div className="px-3.5 py-3">
                    <div className={LABEL}>Checkout</div>
                    <div className="mt-0.5 text-[15px] font-semibold text-foreground">{checkOut}</div>
                    {checkOutTime && <div className="text-[13px] text-muted-foreground">{checkOutTime}</div>}
                </div>
            </div>
            <div className="px-3.5 py-3 flex justify-between items-baseline gap-3">
                <span className="text-[13px] text-muted-foreground">{total ? `Total · ${nights}` : nights}</span>
                {total}
            </div>
        </div>
    )
}

/** A booking merged with an Airbnb reservation; Unlink only asks (the caller opens its pop-up) */
export function AirbnbLinkedRow({ onUnlink }: { onUnlink: () => void }) {
    return (
        <div className="-mt-1 flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} />
                Linked to an Airbnb reservation
            </span>
            <button type="button" onClick={onUnlink} className="min-h-11 shrink-0 text-[13px] font-semibold text-foreground underline underline-offset-4">
                Unlink
            </button>
        </div>
    )
}
