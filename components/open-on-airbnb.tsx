"use client"

import { useState } from "react"
import { format, parseISO } from "date-fns"
import { TriangleAlert } from "lucide-react"
import { openTitle, silenceTitle } from "@/lib/airbnb-open-nights"

export const AIRBNB_CALENDAR = "https://www.airbnb.com/hosting/calendar"

const day = (key: string) => format(parseISO(key), "MMM d")
const fullDay = (key: string) => format(parseISO(key), "EEE, MMM d")

/** "Sun, Dec 27", "Sun, Dec 27 and Mon, Dec 28", "Dec 27, Dec 28, Dec 29 and 2 more nights" */
export function nightsText(open: string[]): string {
    if (open.length === 1) return fullDay(open[0])
    if (open.length <= 3) return `${open.slice(0, -1).map(fullDay).join(", ")} and ${fullDay(open[open.length - 1])}`
    return `${open.slice(0, 3).map(day).join(", ")} and ${open.length - 3} more ${open.length - 3 === 1 ? "night" : "nights"}`
}

// The night chips show up to a week; a longer stay keeps the sentence alone
const MAX_CHIPS = 7

/**
 * On a booking whose nights are not all shown as taken on Airbnb: which are
 * open, and the ways to fix it. Close them on Airbnb (opens Airbnb), change the
 * booking here, or read Airbnb again once they are closed.
 */
export function OpenOnAirbnbCard({
    nights,
    open,
    onChangeDates,
    onRecheck,
    large = false,
}: {
    /** The booking's nights from today on */
    nights: string[]
    /** Those not shown as taken on Airbnb */
    open: string[]
    onChangeDates: () => void
    /** Reads Airbnb again; settles when done (it tells the host the result itself) */
    onRecheck: () => Promise<void>
    large?: boolean
}) {
    const [checking, setChecking] = useState(false)
    const openSet = new Set(open)
    const link = `${large ? "min-h-11 text-[15px]" : "min-h-10 text-[13px]"} px-0.5 font-semibold text-foreground underline underline-offset-4 disabled:opacity-45`
    return (
        <div role="alert" className="m-rise rounded-2xl border border-[#ECD3A0] bg-[#FFFAF0] p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-1">
                <span className={`${large ? "text-[16px]" : "text-[14px]"} font-bold text-[#5C3B00]`}>{openTitle(open.length, nights.length)}</span>
                <span className={`${large ? "text-[14px]" : "text-[13px]"} leading-snug text-[#6B4A10]`}>
                    Airbnb guests can book {nightsText(open)}. Close {open.length === 1 ? "it" : "them"} there, or change this booking.
                </span>
            </div>
            {nights.length > 1 && nights.length <= MAX_CHIPS && (
                <ul className="grid grid-cols-2 gap-2" aria-label="Nights on Airbnb">
                    {nights.map((n) => (
                        <li
                            key={n}
                            className={`rounded-xl bg-white px-2.5 py-1.5 flex flex-col ${openSet.has(n) ? "border-[1.5px] border-[#D9A441]" : "border border-[#EBEBEB]"}`}
                        >
                            <span className="text-[12px] text-[#6A6A6A]">{fullDay(n)}</span>
                            <span className={`text-[13px] font-bold ${openSet.has(n) ? "text-[#7A4F00]" : "text-foreground"}`}>{openSet.has(n) ? "Open" : "Closed ✓"}</span>
                        </li>
                    ))}
                </ul>
            )}
            <a
                href={AIRBNB_CALENDAR}
                target="_blank"
                rel="noopener noreferrer"
                className={`${large ? "min-h-12 text-[15px]" : "min-h-11 text-sm"} rounded-xl bg-foreground text-background font-bold flex items-center justify-center no-underline hover:bg-foreground/85 transition-[background-color,transform] duration-200 active:scale-[0.98]`}
            >
                {open.length === 1 ? `Close ${day(open[0])} on Airbnb` : `Close ${open.length} nights on Airbnb`}
            </a>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
                <button type="button" onClick={onChangeDates} className={link}>
                    Change dates here
                </button>
                <button
                    type="button"
                    disabled={checking}
                    onClick={async () => {
                        setChecking(true)
                        try {
                            await onRecheck()
                        } finally {
                            setChecking(false)
                        }
                    }}
                    className={link}
                >
                    {checking ? "Checking Airbnb…" : "I closed it · Check again"}
                </button>
            </div>
        </div>
    )
}

/** Above the month: a booking with nights open on Airbnb, one line, opens the booking's stay. */
export function OpenNightsBanner({ who, open, onReview }: { who: string; open: string[]; onReview: () => void }) {
    return (
        <button
            type="button"
            onClick={onReview}
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#ECD3A0] bg-[#FFFAF0] text-left text-sm font-semibold text-[#5C3B00]"
        >
            <TriangleAlert aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
            <span className="flex-1">
                {who}: {open.length === 1 ? "1 night" : `${open.length} nights`} open on Airbnb ({open.length === 1 ? fullDay(open[0]) : `${day(open[0])} – ${day(open[open.length - 1])}`})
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
