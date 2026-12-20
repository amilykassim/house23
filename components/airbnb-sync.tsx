"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { AdminSheet } from "@/components/admin-sheet"
import { getHouseBySlug } from "@/lib/houses"
import { silenceTitle } from "@/lib/airbnb-feed-health"

export const AIRBNB_CALENDAR = "https://www.airbnb.com/hosting/calendar"

/** Each house's Airbnb listing (the number in its airbnb.com/rooms/ link and calendar link). */
export const AIRBNB_LISTINGS: Record<string, string> = {
    "house-23": "1386016117652787910",
    "house-22": "1665868630097310364",
}

/** The house's own calendar on Airbnb; the host calendar when the house is unknown. */
export function airbnbCalendarUrl(house?: string | null): string {
    const listing = house ? AIRBNB_LISTINGS[house] : undefined
    return listing ? `https://www.airbnb.com/multicalendar/${listing}` : AIRBNB_CALENDAR
}

/**
 * Opens Airbnb's host calendar, where the host refreshes the calendar
 * imported from this website, so Airbnb closes new nights now instead of at
 * its next read (about every 3 hours). Airbnb has no direct link to that
 * page, so the way there is written under the button.
 */
export function SyncOnAirbnb({ house, onOpen }: { house?: string | null; onOpen?: () => void } = {}) {
    const url = airbnbCalendarUrl(house)
    return (
        <div className="flex flex-col gap-1.5">
            <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onOpen}
                className="min-h-11 rounded-full bg-foreground text-background text-sm font-bold flex items-center justify-center no-underline hover:bg-foreground/85 transition-[background-color,transform] duration-200 active:scale-[0.98]"
            >
                Sync on Airbnb
            </a>
            <span className="text-[12px] leading-snug text-muted-foreground text-center">
                {url === AIRBNB_CALENDAR ? "Pick the listing → " : ""}Availability → Connect calendars → Refresh Calendar
            </span>
        </div>
    )
}

// Whether a booking change has asked for the sheet, and for which house; any page's actions can ask
let asked = false
let askedHouse: string | null = null
const listeners = new Set<() => void>()
const setAsked = (value: boolean) => {
    asked = value
    listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => {
        listeners.delete(l)
    }
}

/** After a booking is added, moved or deleted: bring up the Sync on Airbnb sheet for its house. */
export function askToSyncOnAirbnb(house: string) {
    askedHouse = house
    setAsked(true)
}
/** The house the sheet was asked for: its calendar is the one to sync. */
export const syncOnAirbnbHouse = () => askedHouse
/** Whether the sheet has been asked for and not yet closed. */
export const syncOnAirbnbAsked = () => asked
/** Closes it: the sheet's close button, or a tap on Sync on Airbnb. */
export const dismissSyncOnAirbnb = () => setAsked(false)

/** A modal, sheet or alert is open on the page (the booking's own, say). */
export const otherDialogOpen = (doc: Pick<Document, "querySelector">) => doc.querySelector('[aria-modal="true"]') !== null

/**
 * The bottom sheet with the Sync on Airbnb button, in the admin layout so every
 * page's booking changes bring it up. It waits for the booking's own modal or
 * sheet to close, so two never stack.
 */
export function SyncOnAirbnbSheet() {
    const wanted = useSyncExternalStore(subscribe, () => asked, () => false)
    const [open, setOpen] = useState(false)
    const house = useSyncExternalStore(subscribe, () => askedHouse, () => null)
    const name = house ? getHouseBySlug(house)?.name : undefined

    useEffect(() => {
        if (!wanted || open) return
        const tryOpen = () => {
            if (otherDialogOpen(document)) return false
            setOpen(true)
            return true
        }
        if (tryOpen()) return
        const watch = new MutationObserver(() => {
            if (tryOpen()) watch.disconnect()
        })
        watch.observe(document.body, { childList: true, subtree: true })
        return () => watch.disconnect()
    }, [wanted, open])

    const close = () => {
        setOpen(false)
        dismissSyncOnAirbnb()
    }

    return (
        <AdminSheet open={open} onClose={close} label="Sync on Airbnb" title={name ? `Update ${name} on Airbnb` : "Update Airbnb now"}>
            <div className="mx-auto w-full max-w-md pt-1 pb-2">
                <SyncOnAirbnb house={house} onOpen={close} />
            </div>
        </AdminSheet>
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
