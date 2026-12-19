"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { addMonths, format, parseISO } from "date-fns"
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Home, Loader2, Lock, RefreshCw, Settings, TriangleAlert, Unlock } from "lucide-react"
import { toast } from "sonner"
import { houses } from "@/lib/houses"
import { nightsOf } from "@/lib/date-ranges"
import { loadBookings } from "@/lib/admin-data"
import { formatRwf, formatUsd } from "@/lib/currency"
import { CHECK_IN_TIME, CHECKOUT_TIME } from "@/lib/stay-times"
import {
    assignLanes,
    blockedByHandInMonth,
    bookedNights,
    buildStays,
    clashNights,
    comingUp,
    daysBetween,
    daysInMonth,
    defaultStay,
    doubleBookings,
    isPickable,
    mergePair,
    monthWeeks,
    needsLook,
    nightsTaken,
    splitPicked,
    whenText,
    pastBookingWindow,
    type AirbnbEvent,
    type CalendarStay,
    type ComingUpRow,
} from "@/lib/calendar-grid"
import { exportUrl, postBlockedDates, readAirbnb, readBlockedDates, readFeedReads, unblockWithUndo, type FeedRead } from "@/lib/calendar-actions"
import { SegmentedControl } from "@/components/segmented-control"
import { Collapse, Skeleton, rise, undoable } from "@/components/admin-motion"
import { AdminSheet, useNarrow } from "@/components/admin-sheet"
import { AdminModal } from "@/components/admin-modal"
import { BookingDetails, useBookingActions, type Booking } from "@/components/booking-details"
import { CalendarMonth, LOOK, colorOf, stayLabel, type CellInfo } from "@/components/calendar-month"
import { ClosedCard, MergeCard } from "@/components/airbnb-clash-card"
import { addBookingHref } from "@/lib/booking-prefill"
import { cancelBookingSilently, postDismiss, postMerge, postUnlink, readAirbnbLinks, type HouseLinks, type MergeRequest } from "@/lib/airbnb-merge"

const BOTH = "both"
const HOUSES = houses.map((h) => h.slug)
const houseName = (slug: string) => houses.find((h) => h.slug === slug)?.name ?? slug
const shortName = (slug: string) => houseName(slug).replace(/^House\s+/i, "")
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const dayLabel = (key: string) => format(parseISO(key), "MMM d")
const fullDay = (key: string) => format(parseISO(key), "EEE, MMM d")

const ROUND_ARROW =
    "w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-full border border-[#DDDDDD] bg-card flex items-center justify-center text-foreground hover:bg-[#F7F7F7]"
const TEXT_LINK = "min-h-11 px-1 text-sm font-semibold text-foreground underline underline-offset-4"
const PILL_OUTLINE = "min-h-10 px-4 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground hover:bg-[#F7F7F7]"
const CARD = "m-card rounded-3xl border border-[#DDDDDD] bg-card"
// Coming up rows shown before "Show N more"
const SHOWN = 3

type Mode = "stays" | "block"
interface HouseData {
    blocked: string[]
    airbnb: { dates: string[]; events: AirbnbEvent[] } | null
    reads: FeedRead[] | null
}
const EMPTY_HOUSE: HouseData = { blocked: [], airbnb: null, reads: null }

export default function AdminCalendarPage() {
    const todayKey = format(new Date(), "yyyy-MM-dd")
    // One house at a time: easier to read than both on one calendar
    const [view, setView] = useState<string>(HOUSES[0])
    // Phones: the picked stay shows in a bottom sheet instead of the side column
    const narrow = useNarrow()
    const [sheetOpen, setSheetOpen] = useState(false)
    // Once the house switch scrolls up under the top bar, a copy floats below it
    const switchRef = useRef<HTMLDivElement>(null)
    const [switchGone, setSwitchGone] = useState(false)
    const still = useReducedMotion()
    useEffect(() => {
        const el = switchRef.current
        if (!el || typeof IntersectionObserver === "undefined") return
        // The admin top bar is 64px tall
        const io = new IntersectionObserver(([e]) => setSwitchGone(!e.isIntersecting && e.boundingClientRect.top < 64), { rootMargin: "-64px 0px 0px 0px" })
        io.observe(el)
        return () => io.disconnect()
    }, [])
    const [month, setMonth] = useState(todayKey.slice(0, 7))
    const [monthDir, setMonthDir] = useState<"next" | "prev">("next")
    const [mode, setMode] = useState<Mode>("stays")
    const [bookings, setBookings] = useState<Booking[]>([])
    const [data, setData] = useState<Record<string, HouseData>>({})
    const [loading, setLoading] = useState(true)
    const [syncing, setSyncing] = useState(false)
    const [saving, setSaving] = useState(false)
    const [lastSynced, setLastSynced] = useState<Date | null>(null)
    const [picked, setPicked] = useState<Set<string>>(new Set())
    const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [modalBooking, setModalBooking] = useState<string | null>(null)
    const [settingsOpen, setSettingsOpen] = useState(false)
    // The Coming up row folding away after Unblock
    const [leaving, setLeaving] = useState<string | null>(null)
    const [copied, setCopied] = useState<string | null>(null)
    // The imported Airbnb events, folded away until asked for
    const [eventsOpen, setEventsOpen] = useState(false)
    const [origin, setOrigin] = useState("")
    // Airbnb reservations merged with a booking, and "Not available" nights left open, per house
    const [links, setLinks] = useState<Record<string, HouseLinks>>({})
    // The card open on an Airbnb stay that needs a decision
    const [resolving, setResolving] = useState<{ kind: "merge"; bookingId: string; eventId: string } | { kind: "closed"; stayId: string } | null>(null)

    const both = view === BOTH
    const shown = both ? HOUSES : [view]
    const blockMode = mode === "block" && !both

    // --- Loading ---

    const setHouse = (house: string, patch: Partial<HouseData>) =>
        setData((prev) => ({ ...prev, [house]: { ...EMPTY_HOUSE, ...prev[house], ...patch } }))

    const loadBlocked = useCallback(async () => {
        const results = await Promise.all(HOUSES.map((h) => readBlockedDates(fetch, h).then((d) => [h, d] as const, () => null)))
        if (results.some((r) => r === null)) setMessage({ type: "error", text: "Failed to load blocked dates" })
        for (const r of results) if (r) setHouse(r[0], { blocked: r[1] })
    }, [])

    const loadAirbnb = useCallback(async () => {
        const results = await Promise.all(HOUSES.map((h) => readAirbnb(fetch, h).then((d) => [h, d] as const, () => null)))
        // An Airbnb read that fails keeps what was shown, as before
        for (const r of results) if (r) setHouse(r[0], { airbnb: r[1] })
        if (results.some((r) => r !== null)) setLastSynced(new Date())
    }, [])

    const loadReads = useCallback(async () => {
        const results = await Promise.all(HOUSES.map(async (h) => [h, await readFeedReads(fetch, h)] as const))
        for (const [h, reads] of results) setHouse(h, { reads })
    }, [])

    // A failed read keeps what was shown; with nothing read yet, no event is merged
    const loadLinks = useCallback(async () => {
        try {
            setLinks(await readAirbnbLinks(fetch))
        } catch {}
    }, [])

    useEffect(() => {
        setOrigin(window.location.origin)
        loadBookings<Booking>().then(setBookings).catch(() => {})
        Promise.all([loadBlocked(), loadAirbnb(), loadReads(), loadLinks()]).finally(() => setLoading(false))
    }, [loadBlocked, loadAirbnb, loadReads, loadLinks])

    // No background refresh here: an open admin tab would keep the database
    // awake. "Sync now" re-reads blocked dates and Airbnb on demand.
    const handleSync = async () => {
        setSyncing(true)
        setMessage(null)
        try {
            await Promise.all([loadBlocked(), loadAirbnb(), loadReads(), loadLinks()])
            setMessage({ type: "success", text: "Airbnb calendar synced successfully" })
        } catch {
            setMessage({ type: "error", text: "Failed to sync with Airbnb" })
        } finally {
            setSyncing(false)
        }
    }

    // The booking modal's actions; a change to a booking moves blocked nights, so re-read them
    const actions = useBookingActions(bookings, setBookings, {
        onChanged: () => void loadBlocked(),
        onDeleted: () => setModalBooking(null),
    })

    // --- What the month shows ---

    const blockedOf = useMemo(() => Object.fromEntries(HOUSES.map((h) => [h, data[h]?.blocked ?? []])), [data])
    const allStays = useMemo(
        () =>
            buildStays({
                bookings,
                airbnb: Object.fromEntries(HOUSES.map((h) => [h, data[h]?.airbnb?.events ?? []])),
                blocked: blockedOf,
                houses: HOUSES,
                links: Object.fromEntries(HOUSES.map((h) => [h, links[h]?.links ?? {}])),
            }),
        [bookings, data, blockedOf, links]
    )
    const stays = useMemo(() => allStays.filter((s) => shown.includes(s.house)), [allStays, shown])
    const lanes = useMemo(() => assignLanes(allStays), [allStays])
    // Every house's double bookings, so one in the house not on screen still shows its warning
    const clashes = useMemo(() => doubleBookings(allStays), [allStays])
    const clashing = useMemo(() => new Set(clashes.flatMap((c) => [c.first.id, c.second.id])), [clashes])
    const merges = useMemo(() => clashes.map(mergePair).filter((p): p is NonNullable<typeof p> => p !== null), [clashes])
    const attention = useMemo(
        () => new Set(stays.filter((s) => needsLook(s, todayKey, new Set(links[s.house]?.dismissed ?? []))).map((s) => s.id)),
        [stays, todayKey, links]
    )
    const clashMaps = useMemo(() => Object.fromEntries(shown.map((h) => [h, clashNights(stays, h)])), [stays, shown])
    const heldByBooking = useMemo(() => Object.fromEntries(HOUSES.map((h) => [h, bookedNights(allStays, h)])), [allStays])
    const blockedSet = useMemo(() => Object.fromEntries(HOUSES.map((h) => [h, new Set(blockedOf[h])])), [blockedOf])
    const airbnbSet = useMemo(() => Object.fromEntries(HOUSES.map((h) => [h, new Set(data[h]?.airbnb?.dates ?? [])])), [data])
    const weeks = useMemo(() => monthWeeks(month), [month])

    const selected = stays.find((s) => s.id === selectedId) ?? defaultStay(stays, todayKey)
    const upcomingClashes = clashes.filter((c) => c.to > todayKey || c.from.slice(0, 7) === month)

    const handByHouse = (h: string, day: string) => blockedSet[h].has(day) && !heldByBooking[h].has(day)
    const cell = (day: string): CellInfo => {
        const blockedBy = shown.filter((h) => handByHouse(h, day)).map(shortName)
        const clash = Math.max(0, ...shown.map((h) => clashMaps[h]?.get(day) ?? 0))
        const bothFree =
            both && shown.every((h) => !blockedSet[h].has(day) && !airbnbSet[h].has(day) && !stays.some((s) => s.house === h && s.checkIn <= day && s.checkOut > day))
        const pickable = blockMode && isPickable(day, { month, today: todayKey, airbnbDates: airbnbSet[view], heldByBooking: heldByBooking[view] })
        const isPicked = blockMode && picked.has(day)
        return { blockedBy, clash, bothFree, pickable, picked: isPicked, pickedBlocked: isPicked && blockedSet[view].has(day) }
    }

    const takenText = shown
        .map((h) => {
            const taken = nightsTaken(month, blockedOf[h], data[h]?.airbnb?.dates ?? [])
            return `${both ? `${houseName(h)}: ` : ""}${taken} of ${daysInMonth(month)} nights taken`
        })
        .join(" · ")

    // --- Switching ---

    const pickView = (next: string) => {
        setSheetOpen(false)
        setView(next)
        setPicked(new Set())
        setMessage(null)
        if (next === BOTH) setMode("stays")
    }
    const goMonth = (step: number) => {
        setMonthDir(step > 0 ? "next" : "prev")
        setMonth((m) => format(addMonths(parseISO(`${m}-01`), step), "yyyy-MM"))
    }
    const showStay = (stay: CalendarStay) => {
        if (stay.house !== view) pickView(stay.house)
        setSelectedId(stay.id)
        setMode("stays")
        const first = stay.checkIn > todayKey ? stay.checkIn : todayKey < stay.checkOut ? todayKey : stay.checkIn
        if (first.slice(0, 7) !== month) {
            setMonthDir(first.slice(0, 7) > month ? "next" : "prev")
            setMonth(first.slice(0, 7))
        }
    }

    // A stay that needs a decision opens its card; any stay shows in the panel
    const mergeOf = (stay: CalendarStay) => merges.find((m) => m.booking.id === stay.id || m.event.id === stay.id) ?? null
    const pickStay = (stay: CalendarStay) => {
        setSelectedId(stay.id)
        const m = mergeOf(stay)
        if (m) setResolving({ kind: "merge", bookingId: m.booking.id, eventId: m.event.id })
        else if (attention.has(stay.id)) setResolving({ kind: "closed", stayId: stay.id })
        // On a phone the stay opens in a sheet from the bottom (no card to decide on first)
        else setSheetOpen(true)
    }

    // --- Block dates ---

    const { toBlock, toUnblock } = blockMode ? splitPicked(picked, blockedSet[view]) : { toBlock: [], toUnblock: [] }
    const togglePick = (day: string) => {
        setMessage(null)
        setPicked((prev) => {
            const next = new Set(prev)
            if (next.has(day)) next.delete(day)
            else next.add(day)
            return next
        })
    }
    const selectAllBlocked = () =>
        setPicked((prev) => new Set([...Array.from(prev), ...blockedByHandInMonth(month, todayKey, blockedOf[view], heldByBooking[view])]))

    const sendBlocked = async (dates: string[], action: "block" | "unblock") => {
        if (dates.length === 0) return
        const house = view
        setSaving(true)
        setMessage(null)
        try {
            const next = await postBlockedDates(fetch, house, dates, action)
            setHouse(house, { blocked: next })
            setPicked(new Set())
            setMessage({
                type: "success",
                text:
                    action === "block"
                        ? `Blocked ${plural(dates.length, "night")} on ${houseName(house)}. Airbnb closes them on its next read.`
                        : `Unblocked ${plural(dates.length, "night")} on ${houseName(house)}.`,
            })
        } catch {
            setMessage({ type: "error", text: action === "block" ? "Failed to block dates" : "Failed to unblock dates" })
        } finally {
            setSaving(false)
        }
    }

    // A run blocked by hand, from Coming up: it leaves the list at once, and
    // the request goes out when the Undo toast runs out
    const unblockRow = (row: ComingUpRow) => {
        if (!row.run) return
        const run = row.run
        const house = row.house
        const nights = nightsOf(run)
        const key = `${house}:${run.start}`
        setLeaving(key)
        setTimeout(() => {
            setLeaving(null)
            unblockWithUndo({
                house,
                nights,
                title: `Unblocked ${plural(nights.length, "night")}`,
                description: `${format(parseISO(run.start), "EEE d MMM")}${run.days > 1 ? ` → ${format(parseISO(run.end), "EEE d MMM")}` : ""} · ${houseName(house)}`,
                fetcher: fetch,
                undoable,
                remove: () => {
                    setData((prev) => ({ ...prev, [house]: { ...prev[house], blocked: (prev[house]?.blocked ?? []).filter((d) => !nights.includes(d)) } }))
                    setPicked((prev) => new Set(Array.from(prev).filter((d) => !nights.includes(d))))
                },
                putBack: () =>
                    setData((prev) => ({ ...prev, [house]: { ...prev[house], blocked: Array.from(new Set([...(prev[house]?.blocked ?? []), ...nights])) } })),
                apply: (dates) => setHouse(house, { blocked: dates }),
                failed: () => toast.error("Couldn't unblock the nights", { description: "They are still blocked. Try again." }),
            })
        }, 300)
    }

    // --- Bookings in the modal ---

    const bookingOf = (stay: CalendarStay | null) => (stay && stay.kind === "website" ? bookings.find((b) => b.id === stay.id) ?? null : null)
    const openBooking = (id: string, changeDates = false) => {
        setModalBooking(id)
        const booking = bookings.find((b) => b.id === id)
        if (changeDates && booking && actions.editingDates !== id) actions.openDatesForm(booking)
    }
    const closeBooking = () => {
        setModalBooking(null)
        actions.setEditingDates(null)
        actions.setConfirmDelete(null)
        actions.setRejectingBooking(null)
        actions.setConfirmingBooking(null)
    }
    const modal = modalBooking ? bookings.find((b) => b.id === modalBooking) ?? null : null

    // --- Airbnb stays that need a decision (no email goes to the guest from any of these) ---

    const replaceBooking = (b: Booking) => setBookings((prev) => prev.map((x) => (x.id === b.id ? b : x)))
    const mergeNow = async (request: MergeRequest) => {
        const res = await postMerge<Booking>(fetch, request)
        replaceBooking(res.booking)
        setLinks((prev) => ({ ...prev, [res.house]: res.links }))
        setResolving(null)
        setSelectedId(res.booking.id)
        void loadBlocked()
        toast.success("Merged into one booking", {
            description: `${res.booking.guestName} · ${dayLabel(res.booking.checkIn)} → ${dayLabel(res.booking.checkOut)}. No email was sent to the guest.`,
        })
    }
    const cancelOurs = async (id: string) => {
        const res = await cancelBookingSilently<Booking>(fetch, id)
        replaceBooking(res.booking)
        setResolving(null)
        void loadBlocked()
        toast.success("Website booking cancelled", { description: `${res.booking.guestName}'s nights are open again. No email was sent to the guest.` })
    }
    const unlink = async (house: string, bookingId: string) => {
        try {
            const res = await postUnlink(fetch, house, bookingId)
            setLinks((prev) => ({ ...prev, [res.house]: res.links }))
            toast.success("Unlinked from Airbnb", { description: "The Airbnb reservation shows on its own again." })
        } catch {
            toast.error("Couldn't unlink", { description: "Nothing was changed. Try again." })
        }
    }
    const leaveOpen = async (house: string, key: string) => {
        const res = await postDismiss(fetch, house, key, true)
        setLinks((prev) => ({ ...prev, [res.house]: res.links }))
        setResolving(null)
        toast.success("Left open on the website", {
            description: "The grey bar stays. We won't ask again about these nights.",
            action: {
                label: "Undo",
                onClick: () =>
                    postDismiss(fetch, house, key, false).then(
                        (r) => setLinks((prev) => ({ ...prev, [r.house]: r.links })),
                        () => toast.error("Couldn't undo", { description: "Try again." })
                    ),
            },
        })
    }
    const mergeOpen = resolving?.kind === "merge" ? merges.find((m) => m.booking.id === resolving.bookingId && m.event.id === resolving.eventId) ?? null : null
    const mergeBooking = mergeOpen ? bookings.find((b) => b.id === mergeOpen.booking.id) ?? null : null
    const closedOpen = resolving?.kind === "closed" ? stays.find((s) => s.id === resolving.stayId && attention.has(s.id)) ?? null : null

    const copy = (house: string) => {
        navigator.clipboard.writeText(exportUrl(origin, house))
        setCopied(house)
        setTimeout(() => setCopied((c) => (c === house ? null : c)), 2000)
    }

    const rows = comingUp({ stays, blocked: blockedOf, houses: shown, today: todayKey })
    const shownEvents = shown.flatMap((h) => (data[h]?.airbnb?.events ?? []).map((e) => ({ house: h, ...e })))

    // The selected stay: in the side column, or on a phone in the sheet (bare: the sheet is its card)
    const stayPanel = (bare: boolean) => (
        <StayPanel
            stay={selected}
            booking={bookingOf(selected)}
            both={both}
            today={todayKey}
            clash={selected ? clashes.find((c) => c.first.id === selected.id || c.second.id === selected.id) ?? null : null}
            onOpen={(change) => {
                setSheetOpen(false)
                if (selected) openBooking(selected.id, change)
            }}
            onResolve={
                selected
                    ? () => {
                          setSheetOpen(false)
                          pickStay(selected)
                      }
                    : () => {}
            }
            canResolve={!!selected && (!!mergeOf(selected) || attention.has(selected.id))}
            onUnlink={unlink}
            bare={bare}
        />
    )

    return (
        // zoom scales the whole page down a notch on every screen size
        <div className="[zoom:0.88] px-4 pt-7 sm:pt-12 pb-14 max-w-[1360px] mx-auto flex flex-col gap-6">
            <div {...rise(0)} className="m-rise flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="text-[28px] sm:text-[34px] leading-tight font-bold tracking-[-0.02em] text-foreground">Calendar</h1>
                    <p className="text-[15px] text-muted-foreground">Website bookings, Airbnb reservations and blocked nights in one place</p>
                </div>
                {/* As wide as the side column below it, halves equal */}
                <div ref={switchRef} className="w-full sm:w-[340px] max-w-full overflow-x-auto rounded-full">
                    <SegmentedControl
                        className="w-full"
                        itemClassName="flex-1 px-4 sm:px-[18px] whitespace-nowrap"
                        options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                        value={view}
                        onChange={pickView}
                    />
                </div>
            </div>

            {/* The same switch, floating under the top bar while the one above is scrolled away */}
            <AnimatePresence>
                {switchGone && (
                    <motion.div
                        className="fixed z-40 top-[84px] left-0 right-0 flex justify-center px-4 pointer-events-none"
                        initial={{ opacity: 0, y: still ? 0 : -12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: still ? 0 : -12 }}
                        transition={{ duration: still ? 0 : 0.2 }}
                    >
                        <div className="pointer-events-auto w-full max-w-[340px] rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
                            <SegmentedControl
                                className="w-full"
                                itemClassName="flex-1 px-4 sm:px-[18px] whitespace-nowrap"
                                options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                                value={view}
                                onChange={pickView}
                            />
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* On a phone the row dissolves so Coming up can sit between the month and Airbnb sync */}
            <div className="flex flex-wrap gap-6 items-start max-md:contents">
                <div {...rise(1)} className="m-rise flex-[999_1_640px] min-w-0 flex flex-col gap-6 max-md:order-1">
                    {/* The month */}
                    <section aria-label="Month calendar" className={`${CARD} p-3.5 sm:px-6 sm:py-5 flex flex-col gap-3`}>
                        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                            <h2 className="text-2xl sm:text-[34px] font-extrabold tracking-[-0.03em] text-foreground mr-1">{format(parseISO(`${month}-01`), "MMMM yyyy")}</h2>
                            <button type="button" onClick={() => goMonth(-1)} aria-label="Previous month" className={ROUND_ARROW}>
                                <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => goMonth(1)} aria-label="Next month" className={ROUND_ARROW}>
                                <ChevronRight className="h-4 w-4" />
                            </button>
                            {month !== todayKey.slice(0, 7) && (
                                <button type="button" onClick={() => setMonth(todayKey.slice(0, 7))} className={TEXT_LINK}>
                                    Today
                                </button>
                            )}
                            <span className="flex-1 min-w-[180px] text-sm text-muted-foreground">{loading ? "" : takenText}</span>
                            <div className="flex gap-1 p-1 rounded-full bg-muted" role="group" aria-label="What clicking does">
                                {(["stays", "block"] as Mode[]).map((m) => {
                                    const on = (blockMode ? "block" : "stays") === m
                                    const off = m === "block" && both
                                    return (
                                        <button
                                            key={m}
                                            type="button"
                                            onClick={() => {
                                                setMode(m)
                                                setMessage(null)
                                            }}
                                            disabled={off}
                                            aria-pressed={on}
                                            title={off ? "Pick House 23 or House 22 to block dates" : undefined}
                                            className={`relative min-h-10 px-4 rounded-full text-sm font-semibold ${off ? "text-[#8A8A8A] cursor-not-allowed" : "text-foreground"}`}
                                        >
                                            {/* The white thumb slides between the two, like the house switch */}
                                            {on && (
                                                <motion.span
                                                    layoutId="calendar-mode-thumb"
                                                    className="absolute inset-0 rounded-full bg-card shadow-[0_1px_3px_rgba(0,0,0,0.18)]"
                                                    transition={{ type: "spring", stiffness: 480, damping: 38 }}
                                                />
                                            )}
                                            <span className="relative">{m === "stays" ? "Stays" : "Block dates"}</span>
                                        </button>
                                    )
                                })}
                            </div>
                        </div>

                        {upcomingClashes.map((c) => {
                            const m = mergePair(c)
                            return (
                                <button
                                    key={`${c.first.id}|${c.second.id}`}
                                    type="button"
                                    onClick={() => {
                                        if (m) {
                                            showStay(m.booking)
                                            setResolving({ kind: "merge", bookingId: m.booking.id, eventId: m.event.id })
                                        } else showStay(c.second.status === "pending" ? c.second : c.first.status === "pending" ? c.first : c.second)
                                    }}
                                    className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#F3C4BE] bg-[#FFF0EE] text-left text-sm font-semibold text-[#A1261A]"
                                >
                                    <TriangleAlert aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
                                    <span className="flex-1">
                                        {houseName(c.house)} is double-booked: {nameOf(c.first)} and {nameOf(c.second)} overlap by {plural(c.nights, "night")} ({dayLabel(c.from)} – {dayLabel(c.to)})
                                    </span>
                                    <span className="underline">{m ? "Resolve" : "Review"}</span>
                                </button>
                            )
                        })}

                        {loading ? (
                            <div className="grid grid-cols-7 gap-1.5" aria-label="Loading the calendar">
                                {Array.from({ length: 35 }, (_, i) => (
                                    <Skeleton key={i} className="h-[100px] rounded-[14px]" />
                                ))}
                            </div>
                        ) : (
                            <div key={month} className={monthDir === "next" ? "m-in-next" : "m-in-prev"}>
                                <CalendarMonth
                                    month={month}
                                    weeks={weeks}
                                    today={todayKey}
                                    stays={stays}
                                    lanes={lanes}
                                    houseOrder={HOUSES}
                                    both={both}
                                    shortName={shortName}
                                    blockMode={blockMode}
                                    selectedId={selected?.id ?? null}
                                    clashing={clashing}
                                    cell={cell}
                                    attention={attention}
                                    onPickStay={pickStay}
                                    onPickNight={togglePick}
                                />
                            </div>
                        )}

                        <Legend both={both} view={view} />

                        {(blockMode || message) && (
                        <div className="border-t border-[#EBEBEB] pt-3.5 flex flex-col gap-3">
                            {blockMode && (
                                <>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <span className="mr-auto text-[15px] font-semibold text-foreground">
                                            {picked.size > 0 ? `${plural(picked.size, "night")} selected` : "Click open nights to block them, or blocked nights to unblock them"}
                                        </span>
                                        <button type="button" onClick={selectAllBlocked} className={TEXT_LINK}>
                                            Select all blocked
                                        </button>
                                        {picked.size > 0 && (
                                            <button type="button" onClick={() => setPicked(new Set())} className={TEXT_LINK}>
                                                Clear selection
                                            </button>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <button
                                            type="button"
                                            onClick={() => sendBlocked(toBlock, "block")}
                                            disabled={toBlock.length === 0 || saving}
                                            className="min-h-12 rounded-xl bg-[#B8473F] text-white text-[15px] font-bold flex items-center justify-center gap-2 hover:bg-[#A33E37] disabled:opacity-45 disabled:hover:bg-[#B8473F]"
                                        >
                                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                                            Block {plural(toBlock.length, "night")}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => sendBlocked(toUnblock, "unblock")}
                                            disabled={toUnblock.length === 0 || saving}
                                            className="min-h-12 rounded-xl border border-[#B0B0B0] bg-card text-foreground text-[15px] font-semibold flex items-center justify-center gap-2 hover:bg-[#F7F7F7] disabled:opacity-45 disabled:hover:bg-card"
                                        >
                                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlock className="h-4 w-4" />}
                                            Unblock {plural(toUnblock.length, "night")}
                                        </button>
                                    </div>
                                </>
                            )}
                            {message && (
                                <div
                                    role="status"
                                    className={`px-4 py-2.5 rounded-xl text-sm font-semibold ${message.type === "success" ? "bg-[#E6F4EA] text-[#1D6B36]" : "bg-[#FEE2E2] text-[#991B1B]"}`}
                                >
                                    {message.text}
                                </div>
                            )}
                        </div>
                        )}
                    </section>
                </div>

                <div {...rise(2)} className="m-rise flex-[1_1_340px] min-w-0 flex flex-col gap-6 max-md:order-3">
                    {/* On a phone the stay opens in the sheet below instead */}
                    <div className="hidden md:block">{stayPanel(false)}</div>

                    <section aria-labelledby="airbnb-sync" className={`${CARD} p-5 sm:p-[22px] flex flex-col gap-4`}>
                        <div className="flex items-center gap-3">
                            <h3 id="airbnb-sync" className="flex-1 text-lg font-bold text-foreground">
                                Airbnb calendar sync
                            </h3>
                            <button
                                type="button"
                                onClick={() => setSettingsOpen(true)}
                                aria-label="Airbnb sync settings"
                                className="shrink-0 w-11 h-11 rounded-full border border-[#DDDDDD] bg-card flex items-center justify-center hover:bg-[#F7F7F7]"
                            >
                                <Settings className="h-5 w-5" />
                            </button>
                        </div>
                        <div className="flex items-center gap-3">
                            <span className="flex-1 text-[13px] text-muted-foreground">{lastSynced ? `Last synced ${format(lastSynced, "HH:mm:ss")}` : "Not synced yet"}</span>
                            <button
                                type="button"
                                onClick={handleSync}
                                disabled={syncing}
                                className="shrink-0 min-h-11 px-4 rounded-full border border-foreground bg-card text-sm font-semibold text-foreground flex items-center gap-2 hover:bg-[#F7F7F7] disabled:opacity-45"
                            >
                                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                                {syncing ? "Syncing..." : "Sync now"}
                            </button>
                        </div>
                        {shownEvents.length > 0 && (
                            <div className="border-t border-[#EBEBEB] pt-2">
                                <h4>
                                    <button
                                        type="button"
                                        onClick={() => setEventsOpen((o) => !o)}
                                        aria-expanded={eventsOpen}
                                        aria-controls="airbnb-events"
                                        className="w-full min-h-11 flex items-center justify-between gap-2 text-left text-[13px] font-bold text-muted-foreground hover:text-foreground"
                                    >
                                        Imported from Airbnb ({shownEvents.length})
                                        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-300 ${eventsOpen ? "rotate-180" : ""}`} />
                                    </button>
                                </h4>
                                <Collapse open={eventsOpen} id="airbnb-events">
                                    <div className="pt-1 flex flex-col gap-2">
                                        {shownEvents.map((event, idx) => (
                                            <div key={idx} className="px-3.5 py-2.5 rounded-xl bg-[#F7F7F7] flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                                                <span className="text-sm font-semibold text-foreground">
                                                    {format(parseISO(event.start), "MMM d")} → {format(parseISO(event.end), "MMM d, yyyy")}
                                                </span>
                                                <span className="text-[13px] text-muted-foreground">
                                                    {both ? `${houseName(event.house)} · ` : ""}
                                                    {event.summary}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </Collapse>
                            </div>
                        )}
                    </section>
                </div>
            </div>

            <AdminSheet open={narrow && sheetOpen && !!selected && !resolving} onClose={() => setSheetOpen(false)} label="Selected stay">
                {stayPanel(true)}
            </AdminSheet>

            {/* Below both columns, full width: the month and the side column end level */}
            {!loading && (
                <div className="max-md:order-2">
                    <ComingUp rows={rows} both={both} view={view} today={todayKey} leaving={leaving} onShow={showStay} onOpen={(id) => openBooking(id)} onUnblock={unblockRow} />
                </div>
            )}

            <AdminModal
                open={settingsOpen}
                onClose={() => setSettingsOpen(false)}
                labelledBy="sync-settings"
                title="Airbnb sync settings"
                footer={
                    <button type="button" onClick={() => setSettingsOpen(false)} className="min-h-12 px-7 rounded-xl bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85">
                        Done
                    </button>
                }
            >
                <div className="px-5 sm:px-6 py-5 flex flex-col gap-5">
                    <div className="flex flex-col gap-3">
                        <h3 className="text-lg font-bold text-foreground">Export to Airbnb</h3>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                            Copy a house’s link and paste it into Airbnb → Your Listing → Availability → Calendar → Import calendar. Airbnb will periodically fetch your blocked dates.
                        </p>
                        {HOUSES.map((h) => (
                            <div key={h} className="flex flex-col gap-2 px-4 py-3.5 rounded-2xl bg-[#F7F7F7]">
                                <div className="flex items-center gap-2">
                                    <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full" style={{ background: colorOf(h) }} />
                                    <span className="flex-1 text-[15px] font-bold text-foreground">{houseName(h)}</span>
                                    <button type="button" onClick={() => copy(h)} disabled={!origin} aria-label={`Copy ${houseName(h)}’s link`} className={`${PILL_OUTLINE} flex items-center gap-2`}>
                                        {copied === h ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                        {copied === h ? "Copied" : "Copy"}
                                    </button>
                                </div>
                                <span className="text-[13px] font-mono text-[#484848] [overflow-wrap:anywhere]">{origin ? exportUrl(origin, h) : "Loading..."}</span>
                            </div>
                        ))}
                    </div>
                    <div className="border-t border-[#EBEBEB] pt-4 flex flex-col gap-3">
                        <h3 className="text-lg font-bold text-foreground">Last read by</h3>
                        {HOUSES.map((h) => {
                            const reads = data[h]?.reads
                            if (!reads) return null
                            return (
                                <div key={h} className="flex flex-col gap-1 text-[13px] text-muted-foreground">
                                    <span className="font-bold text-foreground">{houseName(h)}</span>
                                    {reads.length === 0 ? (
                                        <p className="font-semibold text-[#A1261A]">
                                            Nothing has read this calendar yet. If Airbnb has not read it within a few hours, the import on Airbnb is missing or uses a different URL.
                                        </p>
                                    ) : (
                                        <ul className="flex flex-col gap-1">
                                            {reads.map((read) => (
                                                <li key={read.at} className="truncate">
                                                    <span className="font-semibold text-foreground">{format(new Date(read.at), "EEE d MMM, HH:mm")}</span> · {read.userAgent}
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                </div>
            </AdminModal>

            <AdminModal
                open={!!(mergeOpen && mergeBooking)}
                onClose={() => setResolving(null)}
                labelledBy="merge-card"
                title={mergeOpen ? `Double booking · ${houseName(mergeOpen.booking.house)}` : ""}
            >
                {mergeOpen && mergeBooking && (
                    <MergeCard
                        key={`${mergeOpen.booking.id}|${mergeOpen.event.id}`}
                        house={mergeOpen.booking.house}
                        houseLabel={houseName(mergeOpen.booking.house)}
                        booking={mergeBooking}
                        event={mergeOpen.event}
                        onMerge={mergeNow}
                        onCancelOurs={() => cancelOurs(mergeBooking.id)}
                    />
                )}
            </AdminModal>

            <AdminModal
                open={!!closedOpen}
                onClose={() => setResolving(null)}
                labelledBy="closed-card"
                title={closedOpen ? `Closed on Airbnb · ${houseName(closedOpen.house)}` : ""}
            >
                {closedOpen && (
                    <ClosedCard
                        key={closedOpen.id}
                        houseLabel={houseName(closedOpen.house)}
                        stay={closedOpen}
                        recordHref={addBookingHref(closedOpen.house, closedOpen.checkIn, closedOpen.checkOut)}
                        onLeaveOpen={() => leaveOpen(closedOpen.house, closedOpen.eventKey ?? `${closedOpen.checkIn}:${closedOpen.checkOut}`)}
                    />
                )}
            </AdminModal>

            <AdminModal
                open={!!modal}
                onClose={closeBooking}
                labelledBy="booking-modal"
                width="max-w-[820px]"
                title={modal ? `${modal.guestName} · ${dayLabel(modal.checkIn)} → ${dayLabel(modal.checkOut)}` : ""}
                footer={
                    <button type="button" onClick={closeBooking} className="min-h-12 px-7 rounded-xl bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85">
                        Done
                    </button>
                }
            >
                {modal && (
                    <div className="pt-4">
                        <p className="px-4 sm:px-5 pb-3 text-sm text-muted-foreground">
                            {modal.houseName} · {plural(modal.nights, "night")}
                        </p>
                        <BookingDetails booking={modal} actions={actions} />
                    </div>
                )}
            </AdminModal>
        </div>
    )
}

const nameOf = (s: CalendarStay) => (s.kind === "website" ? s.guestName ?? "a guest" : s.kind === "reserved" ? "an Airbnb guest" : "Airbnb")

function Legend({ both, view }: { both: boolean; view: string }) {
    const swatch = "w-[26px] h-3 rounded-md"
    return (
        <div className="flex flex-wrap gap-x-[18px] gap-y-2 pt-0.5 text-[13px] text-muted-foreground">
            {both ? (
                HOUSES.map((h) => (
                    <span key={h} className="flex items-center gap-2">
                        <span className={swatch} style={{ background: colorOf(h) }} />
                        {houseName(h)}
                    </span>
                ))
            ) : (
                <span className="flex items-center gap-2">
                    <span className={swatch} style={{ background: colorOf(view) }} />
                    Confirmed stay
                </span>
            )}
            <span className="flex items-center gap-2">
                <span className="w-[22px] h-2 rounded-md border-2 border-dashed border-[#6A6A6A]" />
                Pending
            </span>
            <span className="flex items-center gap-1.5">
                <Home aria-hidden="true" className="h-3.5 w-3.5 text-[#484848]" strokeWidth={2.6} />
                Booked on Airbnb
            </span>
            <span className="flex items-center gap-2">
                <span className={swatch} style={{ background: "#6A6A6A" }} />
                Closed on Airbnb
            </span>
            <span className="flex items-center gap-2">
                <span className={swatch} style={{ background: "#6A6A6A", boxShadow: `0 0 0 1.5px #FFFFFF, 0 0 0 3px ${LOOK}` }} />
                Closed on Airbnb, not recorded here
            </span>
            <span className="flex items-center gap-2">
                <span className="w-[18px] h-3.5 rounded border border-[#DDDDDD]" style={{ background: "repeating-linear-gradient(135deg, #E6E6E6 0 4px, #FFFFFF 4px 8px)" }} />
                Blocked by hand
            </span>
            <span className="flex items-center gap-2">
                <span className="w-[18px] h-3.5 rounded border border-[#F3C4BE] bg-[#FFF0EE]" />
                Double-booked night
            </span>
            <span className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-[#B8473F]" />
                Today
            </span>
        </div>
    )
}

function ComingUp({
    rows,
    both,
    view,
    today,
    leaving,
    onShow,
    onOpen,
    onUnblock,
}: {
    rows: ComingUpRow[]
    both: boolean
    view: string
    today: string
    leaving: string | null
    onShow: (stay: CalendarStay) => void
    onOpen: (id: string) => void
    onUnblock: (row: ComingUpRow) => void
}) {
    const stayCount = rows.filter((r) => r.kind === "stay").length
    const blockedCount = rows.length - stayCount
    const title = both ? "Coming up" : `Coming up at ${houseName(view)}`
    // The first few rows show; the rest fold away behind "Show N more"
    const [showAll, setShowAll] = useState(false)
    const renderRow = (row: ComingUpRow, i: number) => {
        const key = `${row.house}:${row.run ? row.run.start : row.stay?.id}`
        const s = row.stay
        const where = both ? `${houseName(row.house)} · ` : ""
        const length = row.now && s && s.checkIn < today ? `${plural(row.nights, "night")} left` : plural(row.nights, "night")
        let sub = ""
        if (s?.kind === "website") sub = `${where}Booked by ${s.guestName}${s.guests && s.guests > 1 ? ` + ${s.guests - 1}` : ""} · website · ${length}`
        else if (s?.kind === "reserved") sub = `${where}Booked on Airbnb · name not shared · ${length}`
        else if (s?.kind === "closed") sub = `${where}Closed on Airbnb · ${length}`
        else if (row.run) sub = `${where}Blocked by hand · ${plural(row.run.days, "night")}${row.run.startedOn ? ` · started ${format(parseISO(row.run.startedOn), "EEE d MMM")}` : ""}`
        const run = row.run
        const title = s
            ? `${dayLabel(s.checkIn)} → ${dayLabel(s.checkOut)}`
            : run && run.start === run.end
              ? run.startedOn ? "Today" : fullDay(run.start)
              : run
                ? `${run.startedOn ? "Today" : dayLabel(run.start)} → ${dayLabel(run.end)}`
                : fullDay(row.start)
        const chipBg = row.now ? colorOf(row.house) : "#F2F2F2"
        return (
            <li
                key={key}
                className={`m-row px-4 sm:px-6 py-2.5 flex items-center gap-3 sm:gap-3.5 ${leaving === key ? "m-fold-away" : "m-rise"}`}
                style={{ animationDelay: leaving === key ? undefined : `${Math.min(i, 10) * 45}ms` }}
            >
                <span aria-hidden="true" className="w-12 h-12 shrink-0 rounded-xl flex flex-col items-center justify-center leading-none" style={{ background: chipBg, color: row.now ? "#FFFFFF" : "#222222" }}>
                    <span className="text-[17px] font-bold">{format(parseISO(row.start), "d")}</span>
                    <span className="mt-1 text-[10px] font-bold uppercase">{format(parseISO(row.start), "MMM")}</span>
                </span>
                <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold text-foreground">{title}</span>
                    <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>
                </span>
                <span className={`hidden sm:inline shrink-0 px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap ${row.now ? "bg-foreground text-background" : "bg-[#F2F2F2] text-[#484848]"}`}>
                    {row.now && row.kind === "stay" ? "Currently hosting" : whenText(row.start, today)}
                </span>
                {s?.kind === "website" ? (
                    <button type="button" onClick={() => onOpen(s.id)} className={`${PILL_OUTLINE} shrink-0 sm:min-w-[116px]`}>
                        View booking
                    </button>
                ) : s ? (
                    <button type="button" onClick={() => onShow(s)} className={`${PILL_OUTLINE} shrink-0 sm:min-w-[116px]`}>
                        Show stay
                    </button>
                ) : (
                    <button
                        type="button"
                        onClick={() => onUnblock(row)}
                        disabled={leaving !== null}
                        aria-label={`Unblock ${title}`}
                        className={`${PILL_OUTLINE} shrink-0 sm:min-w-[116px] flex items-center justify-center gap-1.5`}
                    >
                        <Unlock className="h-3.5 w-3.5" />
                        Unblock
                    </button>
                )}
            </li>
        )
    }
    if (rows.length === 0) {
        return (
            <section aria-label={title} className={`${CARD} m-rise px-5 sm:px-6 py-5 flex items-center gap-4`}>
                <div aria-hidden="true" className="w-11 h-11 shrink-0 rounded-full bg-[#F7F7F7] flex items-center justify-center">
                    <Lock className="h-[18px] w-[18px] text-muted-foreground" />
                </div>
                <div className="flex flex-col gap-0.5">
                    <span className="text-[15px] font-bold text-foreground">Nothing coming up</span>
                    <span className="text-[13px] text-muted-foreground">No stays or blocked nights from today on. Every night is open to guests.</span>
                </div>
            </section>
        )
    }
    return (
        <section aria-labelledby="coming-up" className={`${CARD} overflow-hidden`}>
            <div className="px-5 sm:px-6 pt-[18px] pb-3.5 flex flex-wrap items-end justify-between gap-2 border-b border-[#EBEBEB]">
                <div className="flex flex-col gap-0.5">
                    <h3 id="coming-up" className="text-lg font-bold text-foreground">
                        {title}
                    </h3>
                    <span className="text-[13px] text-muted-foreground">From today on · stays, Airbnb reservations and nights you blocked</span>
                </div>
                <span className="text-[13px] font-semibold text-muted-foreground tabular-nums">
                    {plural(stayCount, "stay")} · {blockedCount === 1 ? "1 blocked stretch" : `${blockedCount} blocked stretches`}
                </span>
            </div>
            <ul className={rows.length > SHOWN ? "pt-1.5" : "py-1.5"}>{rows.slice(0, SHOWN).map(renderRow)}</ul>
            {rows.length > SHOWN && (
                <>
                    <Collapse open={showAll} id="coming-up-more">
                        <ul>{rows.slice(SHOWN).map((row, k) => renderRow(row, k))}</ul>
                    </Collapse>
                    <div className="px-5 sm:px-6 pt-1 pb-3 border-t border-[#EBEBEB]">
                        <button
                            type="button"
                            onClick={() => setShowAll((o) => !o)}
                            aria-expanded={showAll}
                            aria-controls="coming-up-more"
                            className="min-h-11 flex items-center gap-1.5 text-sm font-semibold text-foreground underline underline-offset-4"
                        >
                            {showAll ? "Show fewer" : `Show ${rows.length - SHOWN} more`}
                            <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-300 ${showAll ? "rotate-180" : ""}`} />
                        </button>
                    </div>
                </>
            )}
        </section>
    )
}

function StayPanel({
    stay,
    booking,
    both,
    today,
    clash,
    onOpen,
    onResolve,
    canResolve,
    onUnlink,
    bare = false,
}: {
    stay: CalendarStay | null
    booking: Booking | null
    both: boolean
    today: string
    clash: ReturnType<typeof doubleBookings>[number] | null
    onOpen: (changeDates: boolean) => void
    /** Open the card that resolves this stay (a merge, or nights to close) */
    onResolve: () => void
    canResolve: boolean
    onUnlink: (house: string, bookingId: string) => void
    /** Without its own card, inside the phone sheet */
    bare?: boolean
}) {
    if (!stay) {
        return (
            <section aria-label="Selected stay" className={`${CARD} p-[22px] text-center text-[15px] text-muted-foreground`}>
                No stays to show yet. Bookings and Airbnb reservations appear here when you pick them on the calendar.
            </section>
        )
    }
    const nights = daysBetween(stay.checkIn, stay.checkOut)
    const until = daysBetween(today, stay.checkIn)
    const headline =
        stay.checkIn <= today && stay.checkOut > today
            ? stay.kind === "closed"
                ? "Closed now"
                : "Currently hosting"
            : stay.checkOut <= today
              ? `Checked out ${fullDay(stay.checkOut)}`
              : until === 1
                ? "Arrives tomorrow"
                : `Arrives in ${until} days`
    const color = stay.kind === "closed" ? "#6A6A6A" : colorOf(stay.house)
    const group =
        stay.kind === "website" ? `${stay.guestName ?? "Guest"}${stay.guests && stay.guests > 1 ? ` + ${stay.guests - 1}` : ""}` : stay.kind === "reserved" ? "Airbnb guest" : "Closed on Airbnb"
    const status =
        stay.kind === "reserved"
            ? { text: "Reserved on Airbnb", bg: "#F2F2F2", fg: "#222222" }
            : stay.kind === "closed"
              ? { text: "Not available on Airbnb", bg: "#F2F2F2", fg: "#484848" }
              : stay.status === "pending"
                ? { text: "Pending · doesn't block nights", bg: "#FEF3C7", fg: "#92400E" }
                : { text: "Confirmed", bg: "#DBEAFE", fg: "#1E40AF" }
    const other = clash ? (clash.first.id === stay.id ? clash.second : clash.first) : null
    const canChange = !!booking && booking.status !== "cancelled" && stay.checkOut > today

    return (
        <section aria-label="Selected stay" className={bare ? "pt-1 flex flex-col gap-3.5" : `${CARD} p-5 sm:p-[22px] flex flex-col gap-3.5`}>
            <div className="text-[15px] font-semibold text-center text-foreground">{headline}</div>
            <div className="flex flex-col items-center gap-2 text-center">
                <span className="w-[76px] h-[76px] rounded-full text-white text-3xl font-bold flex items-center justify-center" style={{ background: color }}>
                    {stay.kind === "website" ? (stay.guestName ?? "?").trim().charAt(0).toUpperCase() : <Home aria-hidden="true" className="h-8 w-8" />}
                </span>
                <div className="text-2xl font-extrabold tracking-[-0.02em] leading-tight text-foreground [overflow-wrap:anywhere]">{group}</div>
                <div className="text-[15px] leading-snug text-muted-foreground">
                    {dayLabel(stay.checkIn)} – {dayLabel(stay.checkOut)} · {plural(nights, "night")}
                    <br />
                    Velstays · {houseName(stay.house)}
                </div>
                <span className="px-3 py-1 rounded-full text-[13px] font-semibold" style={{ background: status.bg, color: status.fg }}>
                    {status.text}
                </span>
                {stay.linkedEvent && (
                    <span className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                        <span className="flex items-center gap-1.5 font-semibold text-foreground">
                            <Home aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2.6} />
                            Merged with an Airbnb reservation
                        </span>
                        <button type="button" onClick={() => onUnlink(stay.house, stay.id)} className="min-h-8 font-semibold text-foreground underline underline-offset-4">
                            Unlink
                        </button>
                    </span>
                )}
            </div>
            {clash && other && (
                <div className="rounded-[14px] border border-[#F3C4BE] bg-[#FFF0EE] px-3.5 py-3 flex flex-col gap-1 text-[#A1261A]">
                    <span className="text-sm font-bold">Double-booked: {plural(clash.nights, "night")}</span>
                    <span className="text-[13px] leading-snug">
                        Overlaps {nameOf(other)} from {dayLabel(clash.from)} to {dayLabel(clash.to)}.{" "}
                        {canResolve ? "Usually it's the same guest: merge them into one booking." : "Open the booking to change its dates, or reject it."}
                    </span>
                    {canResolve && (
                        <button type="button" onClick={onResolve} className="self-start min-h-10 mt-1 px-4 rounded-full bg-[#A1261A] text-white text-sm font-bold hover:bg-[#8E2016]">
                            Resolve
                        </button>
                    )}
                </div>
            )}
            <div className="rounded-2xl shadow-[0_4px_18px_rgba(0,0,0,0.1)] p-4 flex flex-col gap-3.5">
                <div className="flex justify-between gap-3 text-sm">
                    <div>
                        <div className="font-bold text-foreground">Check-in</div>
                        <div className="text-muted-foreground">{fullDay(stay.checkIn)}</div>
                        {stay.kind !== "closed" && <div className="text-muted-foreground">{CHECK_IN_TIME}</div>}
                    </div>
                    <div className="text-right">
                        <div className="font-bold text-foreground">Checkout</div>
                        <div className="text-muted-foreground">{fullDay(stay.checkOut)}</div>
                        {stay.kind !== "closed" && <div className="text-muted-foreground">{CHECKOUT_TIME}</div>}
                    </div>
                </div>
                {stay.kind !== "closed" && (
                    <div className="border-t border-[#EBEBEB] pt-3 flex justify-between items-baseline gap-3">
                        <span className="text-sm text-muted-foreground">Total</span>
                        {booking ? (
                            <span className="text-right">
                                <span className="text-[17px] font-bold text-foreground">{formatRwf(booking.totalRwf)}</span>
                                <br />
                                <span className="text-[13px] text-muted-foreground">≈ {formatUsd(booking.total)}</span>
                            </span>
                        ) : stay.kind === "reserved" ? (
                            <span className="text-[15px] font-semibold text-foreground">Paid through Airbnb</span>
                        ) : (
                            <span className="text-[15px] text-muted-foreground">Loading…</span>
                        )}
                    </div>
                )}
            </div>
            {stay.kind === "closed" && !pastBookingWindow(stay, today) && (
                <a
                    href={addBookingHref(stay.house, stay.checkIn, stay.checkOut)}
                    className="min-h-12 rounded-full bg-foreground text-background flex items-center justify-center text-[15px] font-bold no-underline hover:bg-foreground/85"
                >
                    Record this booking
                </a>
            )}
            {stay.kind === "website" ? (
                <div className="flex gap-2.5">
                    <button type="button" onClick={() => onOpen(false)} disabled={!booking} className="flex-1 min-h-12 rounded-full bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85 disabled:opacity-45">
                        Open booking
                    </button>
                    {canChange && (
                        <button type="button" onClick={() => onOpen(true)} className="flex-1 min-h-12 rounded-full border border-[#B0B0B0] bg-card text-[15px] font-semibold text-foreground hover:bg-[#F7F7F7]">
                            Edit booking
                        </button>
                    )}
                </div>
            ) : (
                <a
                    href="https://www.airbnb.com/hosting/calendar"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-12 rounded-full border border-[#B0B0B0] flex items-center justify-center text-[15px] font-semibold text-foreground no-underline hover:bg-[#F7F7F7]"
                >
                    Manage on Airbnb
                </a>
            )}
        </section>
    )
}
