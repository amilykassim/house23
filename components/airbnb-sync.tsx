"use client"

import { silenceTitle } from "@/lib/airbnb-feed-health"

export const AIRBNB_CALENDAR = "https://www.airbnb.com/hosting/calendar"

/**
 * Opens Airbnb's host calendar, where the host refreshes the calendar
 * imported from this website, so Airbnb closes new nights now instead of at
 * its next read (about every 3 hours). Airbnb has no direct link to that
 * page, so the way there is written under the button.
 */
export function SyncOnAirbnb() {
    return (
        <div className="flex flex-col gap-1.5">
            <a
                href={AIRBNB_CALENDAR}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 rounded-full bg-foreground text-background text-sm font-bold flex items-center justify-center no-underline hover:bg-foreground/85 transition-[background-color,transform] duration-200 active:scale-[0.98]"
            >
                Sync on Airbnb
            </a>
            <span className="text-[12px] leading-snug text-muted-foreground text-center">Pick the listing → Availability → Connect calendars → Refresh Calendar</span>
        </div>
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
