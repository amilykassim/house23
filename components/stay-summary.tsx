import type { ReactNode } from "react"
import { Link2 } from "lucide-react"

// The Calendar's selected stay, its top half (option B): the house as a small
// label, two badges under the guest's name, one card with the dates, times and
// total, and the Airbnb link with Unlink beneath it. `large` is the phone
// sheet: the page is zoomed down, so the sheet's words are set a size up.

export type StayStatus = { text: string; bg: string; fg: string }

/** Under the guest's name: when the stay is (black while it is going on), then its status */
export function StayBadges({ headline, now, status, large = false }: { headline: string; now: boolean; status: StayStatus; large?: boolean }) {
    const badge = large ? "px-3 py-1 rounded-full text-[14px] font-semibold" : "px-2.5 py-0.5 rounded-full text-xs font-semibold"
    return (
        <span className="mt-1.5 flex flex-wrap gap-1.5">
            <span className={`${badge} ${now ? "bg-foreground text-background" : "bg-[#F2F2F2] text-[#484848]"}`}>{headline}</span>
            <span className={badge} style={{ background: status.bg, color: status.fg }}>
                {status.text}
            </span>
        </span>
    )
}

const SIZES = {
    base: {
        cell: "px-3.5 py-3",
        label: "text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground",
        day: "mt-0.5 text-[15px] font-semibold text-foreground",
        time: "text-[13px] text-muted-foreground",
        foot: "text-[13px] text-muted-foreground",
    },
    large: {
        cell: "px-4 py-3.5",
        label: "text-[12px] font-bold uppercase tracking-[0.06em] text-muted-foreground",
        day: "mt-0.5 text-[18px] font-semibold text-foreground",
        time: "text-[15px] text-muted-foreground",
        foot: "text-[15px] text-muted-foreground",
    },
}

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
    large = false,
}: {
    checkIn: string
    checkOut: string
    checkInTime?: string
    checkOutTime?: string
    /** "8 nights" */
    nights: string
    total?: ReactNode
    large?: boolean
}) {
    const s = SIZES[large ? "large" : "base"]
    return (
        <div className="rounded-2xl border border-[#DDDDDD]">
            <div className="grid grid-cols-2 border-b border-[#EBEBEB]">
                <div className={`${s.cell} border-r border-[#EBEBEB]`}>
                    <div className={s.label}>Check-in</div>
                    <div className={s.day}>{checkIn}</div>
                    {checkInTime && <div className={s.time}>{checkInTime}</div>}
                </div>
                <div className={s.cell}>
                    <div className={s.label}>Checkout</div>
                    <div className={s.day}>{checkOut}</div>
                    {checkOutTime && <div className={s.time}>{checkOutTime}</div>}
                </div>
            </div>
            <div className={`${s.cell} flex justify-between items-baseline gap-3`}>
                <span className={s.foot}>{total ? `Total · ${nights}` : nights}</span>
                {total}
            </div>
        </div>
    )
}

/** A booking merged with an Airbnb reservation; Unlink only asks (the caller opens its pop-up) */
export function AirbnbLinkedRow({ onUnlink, large = false }: { onUnlink: () => void; large?: boolean }) {
    const size = large ? "text-[15px]" : "text-[13px]"
    return (
        <div className="-mt-1 flex items-center justify-between gap-3">
            <span className={`flex items-center gap-1.5 ${size} text-muted-foreground`}>
                <Link2 aria-hidden="true" className={`${large ? "h-4 w-4" : "h-3.5 w-3.5"} shrink-0`} strokeWidth={2.4} />
                Linked to an Airbnb reservation
            </span>
            <button type="button" onClick={onUnlink} className={`min-h-11 shrink-0 ${size} font-semibold text-foreground underline underline-offset-4`}>
                Unlink
            </button>
        </div>
    )
}
