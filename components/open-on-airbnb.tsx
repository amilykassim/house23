"use client"

import { useState } from "react"
import { format, parseISO } from "date-fns"
import { TriangleAlert } from "lucide-react"
import { silenceTitle } from "@/lib/airbnb-open-nights"

export const AIRBNB_CALENDAR = "https://www.airbnb.com/hosting/calendar"

const day = (key: string) => format(parseISO(key), "MMM d")
const fullDay = (key: string) => format(parseISO(key), "EEE, MMM d")

/** "Sat, Dec 26" for one night, "Dec 28 – Dec 31" for a run (first and last night). */
export function nightsLabel(nights: string[]): string {
    if (nights.length === 0) return ""
    return nights.length === 1 ? fullDay(nights[0]) : `${day(nights[0])} – ${day(nights[nights.length - 1])}`
}

/** "Is Sat, Dec 26 closed on Airbnb?", "Are both nights closed on Airbnb?", "Are all 4 nights ...?" */
export function checkTitle(nights: string[]): string {
    if (nights.length === 1) return `Is ${fullDay(nights[0])} closed on Airbnb?`
    if (nights.length === 2) return "Are both nights closed on Airbnb?"
    return `Are all ${nights.length} nights closed on Airbnb?`
}

const yesText = (n: number) => (n === 1 ? "Yes, it's closed" : n === 2 ? "Yes, both are closed" : `Yes, all ${n} are closed`)

/**
 * On a booking not yet checked on Airbnb: the website can't see Airbnb's
 * calendar, so the host looks and ticks it. The tick holds for these dates.
 */
export function CheckOnAirbnbCard({
    nights,
    onTick,
    onChangeDates,
    large = false,
}: {
    /** The booking's nights from today on */
    nights: string[]
    /** Saves the tick; settles when done (it tells the host the result itself) */
    onTick: () => Promise<void>
    onChangeDates: () => void
    large?: boolean
}) {
    const [saving, setSaving] = useState(false)
    return (
        <div role="alert" className="m-rise rounded-2xl border border-[#ECD3A0] bg-[#FFFAF0] p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-1">
                <span className={`${large ? "text-[16px]" : "text-[14px]"} font-bold text-[#5C3B00]`}>{checkTitle(nights)}</span>
                <span className={`${large ? "text-[14px]" : "text-[13px]"} leading-snug text-[#6B4A10]`}>
                    {nights.length > 1 ? `${nightsLabel(nights)}. ` : ""}The website can&apos;t see Airbnb&apos;s calendar. Have a look, then tick it. If the dates change, it asks again.
                </span>
            </div>
            <a
                href={AIRBNB_CALENDAR}
                target="_blank"
                rel="noopener noreferrer"
                className={`${large ? "min-h-12 text-[15px]" : "min-h-11 text-sm"} rounded-xl border-[1.5px] border-foreground bg-white text-foreground font-bold flex items-center justify-center no-underline hover:bg-[#F7F7F7]`}
            >
                Open Airbnb calendar
            </a>
            <button
                type="button"
                disabled={saving}
                onClick={async () => {
                    setSaving(true)
                    try {
                        await onTick()
                    } finally {
                        setSaving(false)
                    }
                }}
                className={`${large ? "min-h-12 text-[15px]" : "min-h-11 text-sm"} rounded-xl bg-foreground text-background font-bold hover:bg-foreground/85 transition-[background-color,opacity,transform] duration-200 active:scale-[0.98] disabled:opacity-45`}
            >
                {saving ? "Saving…" : yesText(nights.length)}
            </button>
            <button
                type="button"
                onClick={onChangeDates}
                className={`self-start ${large ? "min-h-11 text-[15px]" : "min-h-10 text-[13px]"} px-0.5 font-semibold text-foreground underline underline-offset-4`}
            >
                {nights.length === 1 ? "It's open: change dates here" : "One is open: change dates here"}
            </button>
        </div>
    )
}

/** Above the month: how many bookings wait to be checked on Airbnb; Review opens the first. */
export function CheckBanner({ count, first, onReview }: { count: number; first: string[]; onReview: () => void }) {
    return (
        <button
            type="button"
            onClick={onReview}
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#ECD3A0] bg-[#FFFAF0] text-left text-sm font-semibold text-[#5C3B00]"
        >
            <TriangleAlert aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
            <span className="flex-1">
                {count === 1 ? `1 booking to check on Airbnb (${nightsLabel(first)})` : `${count} bookings to check on Airbnb`}
            </span>
            <span className="underline">Review</span>
        </button>
    )
}

/** Above the month: Airbnb has gone quiet on our calendar link. */
export function FeedSilenceBanner({ silence }: { silence: { hours: number | null } }) {
    return (
        <div role="status" className="rounded-2xl border border-[#ECD3A0] bg-[#FFFAF0] p-4 flex flex-col gap-2.5">
            <span className="text-[15px] font-bold text-[#5C3B00]">{silenceTitle(silence)}</span>
            <span className="text-[13px] leading-snug text-[#6B4A10]">Usually it&apos;s every hour. Until it reads again, nights booked here may still be open on Airbnb.</span>
            <a
                href={AIRBNB_CALENDAR}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 rounded-xl bg-foreground text-background text-sm font-bold flex items-center justify-center no-underline hover:bg-foreground/85"
            >
                Check the connection on Airbnb
            </a>
        </div>
    )
}
