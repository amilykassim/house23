"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { addMonths, format, parseISO } from "date-fns"
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Home, Lock, RefreshCw, Settings, TriangleAlert, Unlock } from "lucide-react"
import { toast } from "sonner"
import { houses } from "@/lib/houses"
import { nightsOf } from "@/lib/date-ranges"
import { forgetBookings, loadBookings } from "@/lib/admin-data"
import { formatRwf, formatUsd } from "@/lib/currency"
import { CHECK_IN_TIME, CHECKOUT_TIME } from "@/lib/stay-times"
import {
    assignLanes,
    bookedNights,
    buildStays,
    clashNights,
    comingUp,
    daysBetween,
    daysInMonth,
    defaultStay,
    doubleBookings,
    mergePair,
    monthWeeks,
    needsLook,
    nightState,
    takenNightsOf,
    whenText,
    pastBookingWindow,
    type AirbnbEvent,
    type CalendarStay,
    type ComingUpRow,
} from "@/lib/calendar-grid"
import { exportUrl, postAirbnbChecked, readAirbnb, readAirbnbChecked, readBlockedDates, readFeedReads, unblockWithUndo, type FeedRead } from "@/lib/calendar-actions"
import { SegmentedControl } from "@/components/segmented-control"
import { Collapse, Skeleton, rise, undoable } from "@/components/admin-motion"
import { AdminSheet, useNarrow } from "@/components/admin-sheet"
import { AdminModal } from "@/components/admin-modal"
import { useBookingActions, type Booking, type BookingActions } from "@/components/booking-details"
import { BookingButtons, BookingSheet, ConfirmDialog, UnlinkWarning } from "@/components/booking-sheet"
import { CalendarMonth, colorOf, stayLabel, type CellInfo } from "@/components/calendar-month"
import { ClosedCard, MergeCard } from "@/components/airbnb-clash-card"
import { readBookingPrefill } from "@/lib/booking-prefill"
import { nextDay, takenForNewBooking } from "@/lib/new-booking"
import { AddBookingForm } from "@/components/add-booking-form"
import { PullIndicator, usePullToRefresh } from "@/components/pull-to-refresh"
import { cancelBookingSilently, isLinked, postDetails, postDismiss, postMerge, postUnlink, readAirbnbLinks, type DetailsRequest, type HouseLinks, type MergeRequest } from "@/lib/airbnb-merge"
import { initialDraft } from "@/lib/airbnb-guest"
import { AirbnbGuestForm } from "@/components/airbnb-guest-form"
import { AirbnbLinkedRow, StayBadges, StayDatesCard } from "@/components/stay-summary"
import { feedSilence, needsAirbnbCheck, upcomingNightsOf } from "@/lib/airbnb-open-nights"
import { CheckBanner, CheckOnAirbnbCard, FeedSilenceBanner } from "@/components/open-on-airbnb"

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

// The New booking form: the house and the nights it opens with
interface NewBooking {
    house: string
    checkIn: string | null
    checkOut: string | null
    /** Opened without a house (a bare ?add=1 link): the form offers the house switch */
    chooseHouse?: boolean
}
interface HouseData {
    blocked: string[]
    /** linked: false when the house has no Airbnb link */
    airbnb: { dates: string[]; events: AirbnbEvent[]; linked?: false } | null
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
    const [month, setMonth] = useState(todayKey.slice(0, 7))
    const [monthDir, setMonthDir] = useState<"next" | "prev">("next")
    const [bookings, setBookings] = useState<Booking[]>([])
    const [data, setData] = useState<Record<string, HouseData>>({})
    const [loading, setLoading] = useState(true)
    const [syncing, setSyncing] = useState(false)
    const [lastSynced, setLastSynced] = useState<Date | null>(null)
    // The New booking form, open on the Calendar (an open night was clicked)
    const [adding, setAdding] = useState<NewBooking | null>(null)
    const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [modalBooking, setModalBooking] = useState<string | null>(null)
    const [settingsOpen, setSettingsOpen] = useState(false)
    // The Coming up row folding away after Unblock
    const [leaving, setLeaving] = useState<string | null>(null)
    const [copied, setCopied] = useState<string | null>(null)
    // The imported Airbnb events, folded away until asked for
    const [origin, setOrigin] = useState("")
    // Airbnb reservations merged with a booking, and "Not available" nights left open, per house
    const [links, setLinks] = useState<Record<string, HouseLinks>>({})
    // "Checked on Airbnb" ticks per house (booking id to the dates ticked); null until read, and then nothing asks
    const [checked, setChecked] = useState<Record<string, Record<string, string>> | null>(null)
    // The card open on an Airbnb stay that needs a decision
    const [resolving, setResolving] = useState<{ kind: "merge"; bookingId: string; eventId: string } | { kind: "closed"; stayId: string } | null>(null)

    const both = view === BOTH
    const shown = both ? HOUSES : [view]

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

    // A failed read keeps what was shown; with nothing read yet, no booking asks to be checked
    const loadChecked = useCallback(async () => {
        try {
            setChecked(await readAirbnbChecked(fetch))
        } catch {}
    }, [])

    // Opened from a link (an old Add booking bookmark, or Bookings' "Add a booking"):
    // the New booking form opens, with the house and dates when the link has them
    useEffect(() => {
        const search = window.location.search
        const prefill = readBookingPrefill(search, HOUSES)
        const asked = new URLSearchParams(search).has("add")
        if (!prefill && !asked) return
        if (prefill) {
            setView(prefill.house)
            setMonth(prefill.checkIn.slice(0, 7))
        }
        setAdding(prefill ?? { house: HOUSES[0], checkIn: null, checkOut: null, chooseHouse: true })
        // A reload keeps the Calendar, not the form
        window.history.replaceState(null, "", window.location.pathname)
    }, [])

    useEffect(() => {
        setOrigin(window.location.origin)
        loadBookings<Booking>().then(setBookings).catch(() => {})
        Promise.all([loadBlocked(), loadAirbnb(), loadReads(), loadLinks(), loadChecked()]).finally(() => setLoading(false))
    }, [loadBlocked, loadAirbnb, loadReads, loadLinks, loadChecked])

    // No background refresh here: an open admin tab would keep the database
    // awake. "Sync now" re-reads blocked dates and Airbnb on demand.
    const handleSync = async () => {
        setSyncing(true)
        setMessage(null)
        try {
            await Promise.all([loadBlocked(), loadAirbnb(), loadReads(), loadLinks(), loadChecked()])
            setMessage({ type: "success", text: "Airbnb calendar synced successfully" })
        } catch {
            setMessage({ type: "error", text: "Failed to sync with Airbnb" })
        } finally {
            setSyncing(false)
        }
    }

    // The New booking form, in the modal or the phone sheet
    const lastAdding = useRef<NewBooking | null>(null)
    if (adding) lastAdding.current = adding
    const addForm = (a: NewBooking) => (
        <AddBookingForm
            key={`${a.house}|${a.checkIn}|${a.checkOut}`}
            initialHouse={a.house}
            initialCheckIn={a.checkIn}
            initialCheckOut={a.checkOut}
            houseFixed={!a.chooseHouse}
            takenOf={(h) => takenForNew[h] ?? new Set()}
            onSaved={bookingAdded}
            onDone={() => setAdding(null)}
        />
    )
    // The house is named in the heading when it was already picked on the calendar
    const addTitle = (a: NewBooking | null) => (a && !a.chooseHouse ? `New booking · ${houseName(a.house)}` : "New booking")

    // Pulled down on a phone: read the bookings and every calendar afresh, quietly
    const { pull, refreshing } = usePullToRefresh(() => {
        forgetBookings()
        return Promise.all([
            loadBookings<Booking>().then(setBookings, () => setMessage({ type: "error", text: "Failed to load bookings" })),
            loadBlocked(),
            loadAirbnb(),
            loadReads(),
            loadLinks(),
            loadChecked(),
        ])
    })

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
    const weeks = useMemo(() => monthWeeks(month), [month])

    const selected = stays.find((s) => s.id === selectedId) ?? defaultStay(stays, todayKey)
    const upcomingClashes = clashes.filter((c) => c.to > todayKey || c.from.slice(0, 7) === month)
    // Confirmed bookings with nights from today on that wait for the host's "Checked on Airbnb" tick.
    // Airbnb's link never lists the nights it closed because of ours, so the website can't see them:
    // nights it does show (Airbnb reservations, nights closed there by hand) need no tick.
    const toCheck = useMemo(() => {
        const out = new Set<string>()
        if (!checked) return out
        for (const s of allStays) {
            if (s.kind === "website" && needsAirbnbCheck(s, data[s.house]?.airbnb, checked[s.house] ?? {}, todayKey)) out.add(s.id)
        }
        return out
    }, [allStays, data, checked, todayKey])
    // Airbnb gone quiet on a house's calendar link (it reads it about every hour)
    const silence = useMemo(() => (both ? null : feedSilence(data[view]?.reads, Date.now())), [both, data, view])

    const handByHouse = (h: string, day: string) => blockedSet[h].has(day) && !heldByBooking[h].has(day)
    // The nights the count calls taken, per house; the grid crosses out the same ones
    const takenOf = useMemo(
        () => Object.fromEntries(HOUSES.map((h) => [h, takenNightsOf(month, blockedOf[h], data[h]?.airbnb?.dates ?? [], heldByBooking[h])])),
        [month, blockedOf, data, heldByBooking]
    )
    // Nights a booking added by hand cannot take, per house: the ones the server refuses
    const takenForNew = useMemo(
        () => Object.fromEntries(HOUSES.map((h) => [h, takenForNewBooking({ house: h, bookings, blocked: blockedOf[h], today: todayKey })])),
        [bookings, blockedOf, todayKey]
    )
    const cell = (day: string): CellInfo => {
        const blockedBy = shown.filter((h) => handByHouse(h, day)).map(shortName)
        const clash = Math.max(0, ...shown.map((h) => clashMaps[h]?.get(day) ?? 0))
        const { taken, free } = nightState(day, shown, takenOf, stays)
        const bookable = !both && !takenForNew[view].has(day)
        return { blockedBy, clash, taken, free, bookable }
    }

    const takenText = shown
        .map((h) => `${both ? `${houseName(h)}: ` : ""}${takenOf[h].size} of ${daysInMonth(month)} nights taken`)
        .join(" · ")

    // --- Switching ---

    const pickView = (next: string) => {
        setSheetOpen(false)
        setView(next)
        setMessage(null)
    }
    const goMonth = (step: number) => {
        setMonthDir(step > 0 ? "next" : "prev")
        setMonth((m) => format(addMonths(parseISO(`${m}-01`), step), "yyyy-MM"))
    }
    const showStay = (stay: CalendarStay) => {
        if (stay.house !== view) pickView(stay.house)
        setSelectedId(stay.id)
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

    // --- New booking ---

    const openNewBooking = (house: string, checkIn: string | null, checkOut: string | null = checkIn ? nextDay(checkIn) : null) => {
        setSheetOpen(false)
        setResolving(null)
        setAdding({ house, checkIn, checkOut })
    }
    // A booking just recorded shows at once; its nights are now blocked, so re-read them
    const bookingAdded = (booking: Booking) => {
        setBookings((prev) => [booking, ...prev.filter((b) => b.id !== booking.id)])
        setSelectedId(booking.id)
        void loadBlocked()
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
                remove: () =>
                    setData((prev) => ({ ...prev, [house]: { ...prev[house], blocked: (prev[house]?.blocked ?? []).filter((d) => !nights.includes(d)) } })),
                putBack: () =>
                    setData((prev) => ({ ...prev, [house]: { ...prev[house], blocked: Array.from(new Set([...(prev[house]?.blocked ?? []), ...nights])) } })),
                apply: (dates) => setHouse(house, { blocked: dates }),
                failed: () => toast.error("Couldn't unblock the nights", { description: "They are still blocked. Try again." }),
            })
        }, 300)
    }

    // --- Bookings in the modal ---

    // Merged with an Airbnb reservation (as stored, which is what the server checks): its dates are Airbnb's,
    // so Edit booking doesn't move them. A link whose reservation left Airbnb's feed still counts, and Unlink sits beside the dates.
    const linkedToAirbnb = (b: Booking) => !!links[b.house] && isLinked(links[b.house], b.id)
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
    // The last booking shown stays in the phone sheet while it slides away
    const lastModal = useRef<Booking | null>(null)
    if (modal) lastModal.current = modal
    // The guest's name heads the receipt; Edit booking says so instead
    const bookingTitle = (b: Booking | null) => (!b ? "" : actions.editingDates === b.id ? "Edit booking" : b.guestName)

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
    // The guest of an Airbnb stay, recorded or changed from its card: one booking, linked, no email
    const saveDetails = async (body: DetailsRequest) => {
        const res = await postDetails<Booking>(fetch, body)
        forgetBookings()
        setBookings((prev) => (prev.some((b) => b.id === res.booking.id) ? prev.map((b) => (b.id === res.booking.id ? res.booking : b)) : [res.booking, ...prev]))
        setLinks((prev) => ({ ...prev, [res.house]: res.links }))
        setSelectedId(res.booking.id)
        void loadBlocked()
        toast.success("Guest details saved", { description: `${res.booking.guestName} · ${dayLabel(res.booking.checkIn)} → ${dayLabel(res.booking.checkOut)}. No email was sent.` })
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

    // "Yes, it's closed": tick the booking as checked on Airbnb for its dates, with Undo
    const tickChecked = async (stay: CalendarStay) => {
        try {
            const res = await postAirbnbChecked(fetch, stay.id, true)
            setChecked((prev) => ({ ...(prev ?? {}), [res.house]: res.checked }))
            toast.success("Checked on Airbnb", {
                description: "If the dates change, it asks again.",
                action: {
                    label: "Undo",
                    onClick: () =>
                        postAirbnbChecked(fetch, stay.id, false).then(
                            (r) => setChecked((prev) => ({ ...(prev ?? {}), [r.house]: r.checked })),
                            () => toast.error("Couldn't undo", { description: "Try again." })
                        ),
                },
            })
        } catch {
            toast.error("Couldn't save the tick", { description: "Nothing was changed. Try again." })
        }
    }

    const copy = (house: string) => {
        navigator.clipboard.writeText(exportUrl(origin, house))
        setCopied(house)
        setTimeout(() => setCopied((c) => (c === house ? null : c)), 2000)
    }

    const rows = comingUp({ stays, blocked: blockedOf, houses: shown, today: todayKey })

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
            onRecord={() => selected && openNewBooking(selected.house, selected.checkIn, selected.checkOut)}
            onSaveDetails={saveDetails}
            needsCheck={!!selected && toCheck.has(selected.id)}
            onTick={() => (selected ? tickChecked(selected) : Promise.resolve())}
            actions={actions}
            bare={bare}
        />
    )

    return (
        <>
        {/* Outside the zoomed page, so it sits right under the top bar */}
        <PullIndicator pull={pull} refreshing={refreshing} />
        {/* zoom scales the whole page down a notch on every screen size */}
        {/* The page starts below the floating house switch, so at rest it covers nothing */}
        <div className="[zoom:0.88] px-4 pt-[80px] pb-14 max-w-[1360px] mx-auto flex flex-col gap-6">
            {/* No visible title, to keep the page quiet; screen readers still hear one */}
            <h1 className="sr-only">Calendar</h1>

            {/* The house switch: always floating under the top bar */}
            <div className="fixed z-40 top-[84px] left-0 right-0 flex justify-center px-4 pointer-events-none">
                <div className="pointer-events-auto w-full max-w-[340px] rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
                    <SegmentedControl
                        className="w-full"
                        itemClassName="flex-1 px-4 sm:px-[18px] whitespace-nowrap"
                        options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                        value={view}
                        onChange={pickView}
                    />
                </div>
            </div>

            {/* On a phone the row dissolves so Coming up can sit between the month and Airbnb sync */}
            <div className="flex flex-wrap gap-6 items-start max-md:contents">
                <div {...rise(1)} className="m-rise flex-[999_1_640px] min-w-0 flex flex-col gap-6 max-md:order-1">
                    {/* The month */}
                    <section aria-label="Month calendar" className={`${CARD} p-3.5 sm:px-6 sm:py-5 flex flex-col gap-3`}>
                        <div className="flex flex-col gap-0.5">
                            {/* The month on the left, Today and the arrows held to the right */}
                            <div className="flex items-center gap-2 sm:gap-3">
                                <h2 className="flex-1 min-w-0 truncate text-2xl sm:text-[34px] font-extrabold tracking-[-0.03em] text-foreground">{format(parseISO(`${month}-01`), "MMMM yyyy")}</h2>
                                {month !== todayKey.slice(0, 7) && (
                                    <button type="button" onClick={() => setMonth(todayKey.slice(0, 7))} className={TEXT_LINK}>
                                        Today
                                    </button>
                                )}
                                <button type="button" onClick={() => goMonth(-1)} aria-label="Previous month" className={ROUND_ARROW}>
                                    <ChevronLeft className="h-4 w-4" />
                                </button>
                                <button type="button" onClick={() => goMonth(1)} aria-label="Next month" className={ROUND_ARROW}>
                                    <ChevronRight className="h-4 w-4" />
                                </button>
                            </div>
                            <span className="min-h-5 text-sm text-muted-foreground">{loading ? "" : takenText}</span>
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

                        {!loading && silence && <FeedSilenceBanner silence={silence} />}

                        {(() => {
                            const waiting = stays.filter((s) => toCheck.has(s.id))
                            if (loading || waiting.length === 0) return null
                            const first = waiting[0]
                            return (
                                <CheckBanner
                                    count={waiting.length}
                                    first={upcomingNightsOf(first, todayKey)}
                                    onReview={() => {
                                        showStay(first)
                                        if (narrow) setSheetOpen(true)
                                    }}
                                />
                            )
                        })()}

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
                                    selectedId={selected?.id ?? null}
                                    clashing={clashing}
                                    cell={cell}
                                    attention={attention}
                                    onPickStay={pickStay}
                                    onAddBooking={(day) => openNewBooking(view, day)}
                                />
                            </div>
                        )}


                        {message && (
                            <div className="border-t border-[#EBEBEB] pt-3.5">
                                <div
                                    role="status"
                                    className={`px-4 py-2.5 rounded-xl text-sm font-semibold ${message.type === "success" ? "bg-[#E6F4EA] text-[#1D6B36]" : "bg-[#FEE2E2] text-[#991B1B]"}`}
                                >
                                    {message.text}
                                </div>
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
                        onRecord={() => openNewBooking(closedOpen.house, closedOpen.checkIn, closedOpen.checkOut)}
                        onLeaveOpen={() => leaveOpen(closedOpen.house, closedOpen.eventKey ?? `${closedOpen.checkIn}:${closedOpen.checkOut}`)}
                    />
                )}
            </AdminModal>

            {/* New booking: a modal on wider screens, a bottom sheet on phones like the picked stay */}
            <AdminModal open={!narrow && !!adding} onClose={() => setAdding(null)} labelledBy="new-booking" title={addTitle(adding)} width="max-w-[440px]" animated>
                {adding && addForm(adding)}
            </AdminModal>
            <AdminSheet open={narrow && !!adding} onClose={() => setAdding(null)} label="New booking" title={addTitle(lastAdding.current)}>
                {/* The last form stays while the sheet slides away; the sheet has its own side padding */}
                {lastAdding.current && <div className="-mx-4">{addForm(lastAdding.current)}</div>}
            </AdminSheet>

            {/* A booking: a modal on wider screens, a bottom sheet on phones like the picked stay */}
            <AdminModal
                open={!narrow && !!modal}
                onClose={closeBooking}
                labelledBy="booking-modal"
                width="max-w-[440px]"
                animated
                title={bookingTitle(modal)}
            >
                {modal && (
                    <BookingSheet key={modal.id} booking={modal} actions={actions} linked={linkedToAirbnb(modal)} onUnlink={() => unlink(modal.house, modal.id)} />
                )}
            </AdminModal>
            <AdminSheet open={narrow && !!modal} onClose={closeBooking} label="Booking" title={bookingTitle(lastModal.current)}>
                {/* The sheet has its own side padding; the booking brings its own */}
                {lastModal.current && (
                    <div className="-mx-4">
                        <BookingSheet
                            key={lastModal.current.id}
                            booking={lastModal.current}
                            actions={actions}
                            linked={linkedToAirbnb(lastModal.current)}
                            onUnlink={() => (lastModal.current ? unlink(lastModal.current.house, lastModal.current.id) : undefined)}
                        />
                    </div>
                )}
            </AdminSheet>
        </div>
        </>
    )
}

const nameOf = (s: CalendarStay) => (s.kind === "website" ? s.guestName ?? "a guest" : s.kind === "reserved" ? "an Airbnb guest" : "Airbnb")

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
    const title = both ? "Coming up" : `Coming up at ${houseName(view)}`
    // The first few rows show; the rest fold away behind "Show N more"
    const [showAll, setShowAll] = useState(false)
    const renderRow = (row: ComingUpRow, i: number) => {
        const key = `${row.house}:${row.run ? row.run.start : row.stay?.id}`
        const s = row.stay
        const where = both ? `${houseName(row.house)} · ` : ""
        const length = row.now && s && s.checkIn < today ? `${plural(row.nights, "night")} left` : plural(row.nights, "night")
        let sub = ""
        if (s?.kind === "website") sub = `${where}${s.guestName}${s.guests && s.guests > 1 ? ` + ${s.guests - 1}` : ""} · website · ${length}`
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
            <div className="px-5 sm:px-6 pt-[18px] pb-3.5 border-b border-[#EBEBEB]">
                <h3 id="coming-up" className="text-lg font-bold text-foreground">
                    {title}
                </h3>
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
    onRecord,
    onSaveDetails,
    needsCheck,
    onTick,
    actions,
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
    /** Takes the Airbnb link away; settles once the server has answered (it tells the host itself) */
    onUnlink: (house: string, bookingId: string) => Promise<void>
    /** Opens the New booking form on this stay's house and dates */
    onRecord: () => void
    /** Records or changes the guest of an Airbnb stay; rejects with the reason */
    onSaveDetails: (body: DetailsRequest) => Promise<void>
    /** This booking waits for its "Checked on Airbnb" tick */
    needsCheck: boolean
    /** Saves the tick; settles when done */
    onTick: () => Promise<void>
    /** The booking's Accept, Edit, Reject, Cancel and Delete, as in its receipt */
    actions: BookingActions
    /** Without its own card, inside the phone sheet */
    bare?: boolean
}) {
    // "Add guest details": the form takes the card's place below
    // the heading, and the heading follows the name as it is typed
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState<{ name: string; guests: number } | null>(null)
    // Unlink asks first, in the same pop-up as cancel and delete
    const [askUnlink, setAskUnlink] = useState(false)
    const [unlinking, setUnlinking] = useState(false)
    useEffect(() => {
        setEditing(false)
        setDraft(null)
        setAskUnlink(false)
    }, [stay?.id])

    if (!stay) {
        return (
            <section aria-label="Selected stay" className={`${CARD} p-4 text-center text-sm text-muted-foreground`}>
                No stays to show yet. Bookings and Airbnb reservations appear here when you pick them on the calendar.
            </section>
        )
    }
    const nights = daysBetween(stay.checkIn, stay.checkOut)
    const until = daysBetween(today, stay.checkIn)
    const now = stay.checkIn <= today && stay.checkOut > today
    const headline =
        now
            ? stay.kind === "closed"
                ? "Closed now"
                : "Currently hosting"
            : stay.checkOut <= today
              ? `Checked out ${fullDay(stay.checkOut)}`
              : until === 1
                ? "Arrives tomorrow"
                : `Arrives in ${until} days`
    const color = stay.kind === "closed" ? "#6A6A6A" : colorOf(stay.house)
    // A reservation with no booking of ours on its nights can take the guest's details
    const canAddDetails = stay.kind === "reserved" && !clash
    const typed = editing && draft ? draft.name.trim() : ""
    const group = editing
        ? typed
            ? `${typed}${draft && draft.guests > 1 ? ` + ${draft.guests - 1}` : ""}`
            : "Airbnb guest"
        : stay.kind === "website"
          ? `${stay.guestName ?? "Guest"}${stay.guests && stay.guests > 1 ? ` + ${stay.guests - 1}` : ""}`
          : stay.kind === "reserved"
            ? "Airbnb guest"
            : "Closed on Airbnb"
    const typedLetter = typed.charAt(0).toUpperCase()
    const [eventStart, eventEnd] = (stay.linkedEvent ?? `${stay.checkIn}:${stay.checkOut}`).split(":")
    const status =
        stay.kind === "reserved"
            ? { text: "Reserved on Airbnb", bg: "#F2F2F2", fg: "#222222" }
            : stay.kind === "closed"
              ? { text: "Not available on Airbnb", bg: "#F2F2F2", fg: "#484848" }
              : stay.status === "pending"
                ? { text: "Pending · doesn't block nights", bg: "#FEF3C7", fg: "#92400E" }
                : { text: "Confirmed", bg: "#F2F2F2", fg: "#484848" }
    const other = clash ? (clash.first.id === stay.id ? clash.second : clash.first) : null
    // A booking's name opens its full receipt (email, request, MoMo, price breakdown)
    const openable = stay.kind === "website" && !!booking && !editing

    return (
        <section aria-label="Selected stay" className={bare ? "pt-1 flex flex-col gap-3" : `${CARD} p-4 flex flex-col gap-3`}>
            <div className={`${bare ? "text-[13px]" : "text-[11px]"} font-bold uppercase tracking-[0.08em] text-muted-foreground`}>{houseName(stay.house)}</div>
            {(() => {
                const who = (
                    <>
                        <span className={`shrink-0 ${bare ? "w-14 h-14 text-xl" : "w-12 h-12 text-lg"} rounded-full text-white font-bold flex items-center justify-center`} style={{ background: color }}>
                            {editing ? (
                                typedLetter ? (
                                    <span key={typedLetter} className="m-pop">
                                        {typedLetter}
                                    </span>
                                ) : (
                                    <Home aria-hidden="true" className="m-pop h-5 w-5" />
                                )
                            ) : stay.kind === "website" ? (
                                (stay.guestName ?? "?").trim().charAt(0).toUpperCase()
                            ) : (
                                <Home aria-hidden="true" className="h-5 w-5" />
                            )}
                        </span>
                        <div className="min-w-0 flex flex-col">
                            <div className={`${bare ? "text-[24px]" : "text-[20px]"} font-bold tracking-[-0.01em] leading-tight text-foreground [overflow-wrap:anywhere]`}>
                                {group}
                                {openable && <ChevronRight aria-hidden="true" className="inline-block ml-1 -mt-0.5 h-4 w-4 align-middle text-[#8A8A8A]" strokeWidth={2.4} />}
                            </div>
                            {/* The dates card makes way for the form while editing, so the dates come up here */}
                            {editing ? (
                                <div className={`${bare ? "text-[15px]" : "text-[13px]"} leading-snug text-muted-foreground`}>
                                    {dayLabel(stay.checkIn)} – {dayLabel(stay.checkOut)} · {plural(nights, "night")}
                                </div>
                            ) : (
                                <StayBadges headline={headline} now={now} status={status} large={bare} />
                            )}
                        </div>
                    </>
                )
                return openable ? (
                    <button
                        type="button"
                        onClick={() => onOpen(false)}
                        className="-m-1.5 p-1.5 rounded-xl flex items-center gap-3 text-left transition-colors duration-200 hover:bg-[#F7F7F7]"
                    >
                        {who}
                    </button>
                ) : (
                    <div className="flex items-center gap-3">{who}</div>
                )
            })()}
            <ConfirmDialog
                open={askUnlink && !!stay.linkedEvent}
                onClose={() => setAskUnlink(false)}
                busy={unlinking}
                title="Unlink from Airbnb?"
                confirm="Unlink"
                keep="Keep linked"
                onConfirm={async () => {
                    setUnlinking(true)
                    try {
                        await onUnlink(stay.house, stay.id)
                    } finally {
                        setUnlinking(false)
                        setAskUnlink(false)
                    }
                }}
            >
                <UnlinkWarning />
            </ConfirmDialog>
            {clash && other && (
                <div className="rounded-xl border border-[#F3C4BE] bg-[#FFF0EE] px-3 py-2.5 flex flex-col gap-1 text-[#A1261A]">
                    <span className="text-[13px] font-bold">Double-booked: {plural(clash.nights, "night")}</span>
                    <span className="text-xs leading-snug">
                        Overlaps {nameOf(other)} from {dayLabel(clash.from)} to {dayLabel(clash.to)}.{" "}
                        {canResolve ? "Usually it's the same guest: merge them into one booking." : "Open the booking to change its dates, or reject it."}
                    </span>
                    {canResolve && (
                        <button type="button" onClick={onResolve} className="self-start min-h-9 mt-0.5 px-3.5 rounded-full bg-foreground text-background text-[13px] font-bold hover:bg-foreground/85">
                            Resolve
                        </button>
                    )}
                </div>
            )}
            {!editing && stay.kind === "website" && needsCheck && (
                <CheckOnAirbnbCard key={stay.id} nights={upcomingNightsOf(stay, today)} onTick={onTick} onChangeDates={() => onOpen(true)} large={bare} />
            )}
            {editing ? (
                <AirbnbGuestForm
                    stay={{ house: stay.house, start: eventStart, end: eventEnd }}
                    nights={nights}
                    initial={initialDraft(null, nights)}
                    onDraft={setDraft}
                    onSave={async (body) => {
                        await onSaveDetails(body)
                        setEditing(false)
                        setDraft(null)
                    }}
                    onCancel={() => {
                        setEditing(false)
                        setDraft(null)
                    }}
                />
            ) : (
                <>
                <StayDatesCard
                    checkIn={fullDay(stay.checkIn)}
                    checkOut={fullDay(stay.checkOut)}
                    checkInTime={stay.kind !== "closed" ? CHECK_IN_TIME : undefined}
                    checkOutTime={stay.kind !== "closed" ? CHECKOUT_TIME : undefined}
                    nights={plural(nights, "night")}
                    large={bare}
                    total={
                        stay.kind === "closed" ? undefined : booking ? (
                            <span className="text-right">
                                <span className={`${bare ? "text-[21px]" : "text-[17px]"} font-bold tracking-[-0.01em] text-foreground`}>{formatRwf(booking.totalRwf)}</span>
                                <span className={`ml-1.5 ${bare ? "text-[14px]" : "text-xs"} text-muted-foreground`}>≈ {formatUsd(booking.total)}</span>
                            </span>
                        ) : stay.kind === "reserved" ? (
                            <span className={`${bare ? "text-[15px]" : "text-[13px]"} font-semibold text-foreground`}>Paid through Airbnb</span>
                        ) : (
                            <span className={`${bare ? "text-[15px]" : "text-[13px]"} text-muted-foreground`}>Loading…</span>
                        )
                    }
                />
                {stay.linkedEvent && <AirbnbLinkedRow onUnlink={() => setAskUnlink(true)} large={bare} />}
                {booking?.note && (
                    <div className="rounded-xl bg-[#F7F7F7] px-3 py-2 flex flex-col">
                        <span className="text-xs font-semibold text-muted-foreground">Note</span>
                        <span className="text-[13px] text-foreground whitespace-pre-line [overflow-wrap:anywhere]">{booking.note}</span>
                    </div>
                )}
                {stay.kind === "closed" && !pastBookingWindow(stay, today) && (
                    <button
                        type="button"
                        onClick={onRecord}
                        className="min-h-11 rounded-full bg-foreground text-background flex items-center justify-center text-sm font-bold hover:bg-foreground/85"
                    >
                        Record this booking
                    </button>
                )}
                {stay.kind === "website" ? (
                    // One main button, as in the receipt: Accept while it waits, else Edit booking; the rest are quiet links
                    booking ? (
                        <div className="flex flex-col gap-1">
                            <BookingButtons
                                key={booking.id}
                                booking={booking}
                                actions={actions}
                                onEdit={() => onOpen(true)}
                                // The same shape as New booking's Save booking and the receipt's main button
                                primary="w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold hover:bg-foreground/85 transition-[background-color,opacity,transform] duration-200 active:scale-[0.98] disabled:opacity-45"
                            />
                        </div>
                    ) : (
                        <button type="button" disabled className="w-full min-h-12 rounded-xl bg-foreground text-background text-[15px] font-bold disabled:opacity-45">
                            Edit booking
                        </button>
                    )
                ) : canAddDetails ? (
                    <div className="flex flex-col items-center gap-1">
                        <button type="button" onClick={() => setEditing(true)} className="w-full min-h-11 rounded-full bg-foreground text-background text-sm font-bold hover:bg-foreground/85">
                            Add guest details
                        </button>
                        <a
                            href="https://www.airbnb.com/hosting/calendar"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-10 px-2 flex items-center text-[13px] font-semibold text-foreground underline underline-offset-4"
                        >
                            Open on Airbnb
                        </a>
                    </div>
                ) : (
                    <a
                        href="https://www.airbnb.com/hosting/calendar"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-11 rounded-full border border-[#B0B0B0] flex items-center justify-center text-sm font-semibold text-foreground no-underline hover:bg-[#F7F7F7]"
                    >
                        Manage on Airbnb
                    </a>
                )}
                </>
            )}
        </section>
    )
}
