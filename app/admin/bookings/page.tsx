"use client"

import { NEW_BOOKING_HREF } from "@/lib/booking-prefill"
import { Fragment, useState, useEffect, useMemo } from "react"
import Link from "next/link"
import { format, parseISO } from "date-fns"
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { houses } from "@/lib/houses"
import { formatRwf } from "@/lib/currency"
import { loadBookings } from "@/lib/admin-data"
import { SegmentedControl } from "@/components/segmented-control"
import { Fold, StatusPill } from "@/components/admin-booking-review"
import { Skeleton, rise } from "@/components/admin-motion"
import { BookingDetails, STATUS_LABEL, useBookingActions, type Booking } from "@/components/booking-details"
import { compareByStay, firstCurrentIndex, stayLinks, type StayLink } from "@/lib/booking-sequence"
import { isLinked, postUnlink, readAirbnbLinks, type HouseLinks } from "@/lib/airbnb-merge"
import { toast } from "sonner"

const PAGE_ARROW =
    "w-11 h-11 rounded-full border border-[#B0B0B0] bg-card flex items-center justify-center text-foreground hover:bg-[#F7F7F7] disabled:text-[#B0B0B0] disabled:border-[#DDDDDD] disabled:hover:bg-card disabled:cursor-not-allowed"

const allStatuses = ["all", "pending", "confirmed", "cancelled"] as const
type Order = "newest" | "calendar"
const orderOptions: { id: Order; label: string }[] = [
    { id: "newest", label: "Newest first" },
    { id: "calendar", label: "By calendar" },
]

/** The line above a stay in calendar order: how it follows the previous stay in its house. */
function linkText(link: StayLink): { text: string; warn: boolean } {
    const after = `after ${link.previousGuest}`
    if (link.gapNights === 0) return { text: `Same-day changeover ${after}`, warn: false }
    if (link.gapNights > 0) return { text: `${link.gapNights} empty ${link.gapNights === 1 ? "night" : "nights"} ${after}`, warn: false }
    const n = -link.gapNights
    return { text: `Overlaps ${link.previousGuest} by ${n} ${n === 1 ? "night" : "nights"}`, warn: true }
}
const ITEMS_PER_PAGE = 10

export default function AdminBookingsPage() {
    const [bookings, setBookings] = useState<Booking[]>([])
    const [loading, setLoading] = useState(true)
    const [search, setSearch] = useState("")
    const [statusFilter, setStatusFilter] = useState<string>("all")
    const [houseFilter, setHouseFilter] = useState<string>("all")
    const [order, setOrder] = useState<Order>("newest")
    const [currentPage, setCurrentPage] = useState(1)
    const [expandedBooking, setExpandedBooking] = useState<string | null>(null)
    const actions = useBookingActions(bookings, setBookings, { onDeleted: () => setExpandedBooking(null) })

    const fetchBookings = () => {
        setLoading(true)
        loadBookings<Booking>()
            .then(setBookings)
            .catch(() => { })
            .finally(() => setLoading(false))
    }

    useEffect(() => {
        fetchBookings()
    }, [])

    // Bookings merged with an Airbnb reservation keep Airbnb's dates (the server refuses to move them).
    // Not loaded: the dates look open, and a move is refused with the reason.
    const [airbnbLinks, setAirbnbLinks] = useState<Record<string, HouseLinks>>({})
    useEffect(() => {
        readAirbnbLinks(fetch).then(setAirbnbLinks, () => {})
    }, [])
    const linkedToAirbnb = (b: Booking) => !!airbnbLinks[b.house] && isLinked(airbnbLinks[b.house], b.id)
    const unlink = async (b: Booking) => {
        try {
            const res = await postUnlink(fetch, b.house, b.id)
            setAirbnbLinks((prev) => ({ ...prev, [res.house]: res.links }))
            toast.success("Unlinked from Airbnb", { description: "The dates can be changed now. The Airbnb reservation shows on its own again." })
        } catch {
            toast.error("Couldn't unlink", { description: "Nothing was changed. Try again." })
        }
    }

    const filtered = useMemo(() => {
        return bookings
            .filter((b) => {
                if (statusFilter !== "all" && b.status !== statusFilter) return false
                if (houseFilter !== "all" && b.house !== houseFilter) return false
                if (search) {
                    const q = search.toLowerCase()
                    return (
                        b.guestName.toLowerCase().includes(q) ||
                        b.guestPhone.includes(q) ||
                        b.id.toLowerCase().includes(q) ||
                        b.momoTransactionId.toLowerCase().includes(q)
                    )
                }
                return true
            })
            .sort(order === "calendar" ? compareByStay : (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    }, [bookings, statusFilter, houseFilter, search, order])

    // Over every booking, so a hidden previous stay is still named
    const links = useMemo(() => stayLinks(bookings), [bookings])

    // Reset to page 1 when filters change; in calendar order, open on the page with today's stays
    useEffect(() => {
        if (order !== "calendar") {
            setCurrentPage(1)
            return
        }
        const i = firstCurrentIndex(filtered, format(new Date(), "yyyy-MM-dd"))
        setCurrentPage(Math.floor(Math.min(i, Math.max(filtered.length - 1, 0)) / ITEMS_PER_PAGE) + 1)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the filters change, not when a booking is edited
    }, [statusFilter, houseFilter, search, order])

    const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE)
    const paginatedBookings = useMemo(() => {
        const start = (currentPage - 1) * ITEMS_PER_PAGE
        return filtered.slice(start, start + ITEMS_PER_PAGE)
    }, [filtered, currentPage])

    const totalRevenue = filtered
        .filter((b) => b.status !== "cancelled")
        .reduce((sum, b) => sum + b.totalRwf, 0)

    const countOf = (status: string) => (status === "all" ? bookings.length : bookings.filter((b) => b.status === status).length)
    const statusOptions = allStatuses.map((s) => ({
        id: s as string,
        label: `${s === "all" ? "All" : STATUS_LABEL[s]} · ${countOf(s)}`,
    }))
    const houseOptions = [
        { id: "all", label: houses.length === 2 ? "Both houses" : "All houses" },
        ...houses.map((h) => ({ id: h.slug as string, label: h.name })),
    ]
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

    return (
        // zoom scales the whole page down a notch on every screen size
        <div className="[zoom:0.88] px-4 pt-7 sm:pt-12 pb-14 max-w-[880px] mx-auto flex flex-col gap-6">
            <div {...rise(0)} className="m-rise flex flex-wrap items-center justify-between gap-4">
                <h1 className="text-[28px] sm:text-[34px] leading-tight font-bold tracking-[-0.02em] text-foreground">Bookings</h1>
                <Link
                    href={NEW_BOOKING_HREF}
                    className="min-h-13 px-5 rounded-xl bg-foreground text-background text-[15px] font-bold flex items-center gap-2 hover:bg-foreground/85 transition-colors"
                >
                    <Plus className="h-5 w-5" />
                    Add a booking
                </Link>
            </div>

            {/* Search */}
            <label {...rise(1)} className="m-rise rounded-2xl border border-[#B0B0B0] bg-card px-5 py-3 flex flex-col gap-0.5 focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground">
                <span className="text-[13px] font-semibold text-muted-foreground">Search</span>
                <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Name, phone, booking or MoMo ID"
                    autoComplete="off"
                    className="w-full bg-transparent text-[17px] leading-7 text-foreground placeholder:text-[#8A8A8A] outline-none"
                />
            </label>

            {/* Filters */}
            <div {...rise(2)} className="m-rise flex flex-col gap-3">
                <div className="flex flex-wrap gap-3">
                    <div className="max-w-full overflow-x-auto rounded-full">
                        <SegmentedControl
                            className="w-max"
                            itemClassName="px-3.5 sm:px-[18px] whitespace-nowrap"
                            options={statusOptions}
                            value={statusFilter}
                            onChange={setStatusFilter}
                        />
                    </div>
                    {houses.length > 1 && (
                        <div className="max-w-full overflow-x-auto rounded-full">
                            <SegmentedControl
                                className="w-max"
                                itemClassName="px-3.5 sm:px-[18px] whitespace-nowrap"
                                options={houseOptions}
                                value={houseFilter}
                                onChange={setHouseFilter}
                            />
                        </div>
                    )}
                    <div className="max-w-full overflow-x-auto rounded-full">
                        <SegmentedControl
                            className="w-max"
                            itemClassName="px-3.5 sm:px-[18px] whitespace-nowrap"
                            options={orderOptions}
                            value={order}
                            onChange={setOrder}
                        />
                    </div>
                </div>
                <p className="text-sm text-muted-foreground">
                    <strong className="text-foreground">{filtered.length}</strong> {filtered.length === 1 ? "booking" : "bookings"} ·{" "}
                    <strong className="text-foreground">{formatRwf(totalRevenue)}</strong> revenue
                </p>
            </div>

            {/* Bookings List */}
            {loading ? (
                <div aria-label="Loading the bookings" className="flex flex-col gap-3">
                    {[0, 1, 2, 3, 4].map((i) => (
                        <Skeleton key={i} className="h-[76px] rounded-2xl" />
                    ))}
                </div>
            ) : filtered.length === 0 ? (
                <div className="rounded-2xl bg-[#F7F7F7] p-12 text-center">
                    <p className="text-[15px] text-muted-foreground">No bookings found</p>
                </div>
            ) : (
                // Keyed by filter and page (not search, which would replay on every key), so the rows rise in again
                <div key={`${statusFilter}:${houseFilter}:${order}:${currentPage}`} className="flex flex-col gap-3">
                    {paginatedBookings.map((booking, index) => {
                        const isExpanded = expandedBooking === booking.id
                        // Calendar order: a month heading where the month changes, and how the stay follows the last one
                        const calendar = order === "calendar"
                        const month = format(parseISO(booking.checkIn), "MMMM yyyy")
                        const prevOnPage = paginatedBookings[index - 1]
                        const showMonth = calendar && (!prevOnPage || format(parseISO(prevOnPage.checkIn), "MMMM yyyy") !== month)
                        const link = calendar ? links.get(booking.id) : undefined
                        const linkLine = link ? linkText(link) : null

                        return (
                            <Fragment key={booking.id}>
                            {showMonth && (
                                <h2 className={`text-[15px] font-semibold text-foreground ${index > 0 ? "pt-3" : ""}`}>{month}</h2>
                            )}
                            {linkLine && (
                                <p
                                    className={`-mb-1.5 pl-4 sm:pl-5 text-[13px] ${linkLine.warn ? "font-semibold text-primary" : "text-muted-foreground"}`}
                                >
                                    {houses.length > 1 && houseFilter === "all" ? `${booking.houseName} · ` : ""}
                                    {linkLine.text}
                                </p>
                            )}
                            <div
                                {...rise(index, 40)}
                                className={`m-rise m-card rounded-2xl border bg-card overflow-hidden ${isExpanded ? "border-foreground ring-1 ring-foreground" : "border-border"}`}
                            >
                                {/* Main row */}
                                <button
                                    type="button"
                                    onClick={() => setExpandedBooking(isExpanded ? null : booking.id)}
                                    aria-expanded={isExpanded}
                                    className="w-full px-4 sm:px-5 py-[18px] flex items-center gap-3 sm:gap-4 text-left hover:bg-[#F7F7F7] transition-colors"
                                >
                                    <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                                        <div className="flex items-baseline gap-2 min-w-0">
                                            <span className="text-[17px] font-semibold text-foreground truncate">{booking.guestName}</span>
                                            <span className="shrink-0 text-[13px] text-muted-foreground hidden sm:inline">{booking.id}</span>
                                        </div>
                                        <span className="text-sm text-muted-foreground">
                                            {booking.houseName} · {format(parseISO(booking.checkIn), "MMM d")} →{" "}
                                            {format(parseISO(booking.checkOut), "MMM d")}
                                            <span className="hidden sm:inline"> · {plural(booking.nights, "night")}</span>
                                        </span>
                                    </div>
                                    <StatusPill status={booking.status} />
                                    <span className="min-w-14 text-right text-[17px] font-semibold text-foreground whitespace-nowrap">{formatRwf(booking.totalRwf)}</span>
                                    <ChevronDown
                                        className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 ${isExpanded ? "rotate-180" : ""}`}
                                    />
                                </button>

                                {/* Expanded details */}
                                <Fold open={isExpanded}>
                                    <BookingDetails booking={booking} actions={actions} linked={linkedToAirbnb(booking)} onUnlink={() => unlink(booking)} />
                                </Fold>
                            </div>
                            </Fragment>
                        )
                    })}
                </div>
            )}

            {/* Pagination */}
            {!loading && filtered.length > ITEMS_PER_PAGE && (
                <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">
                        <strong className="text-foreground">{(currentPage - 1) * ITEMS_PER_PAGE + 1}</strong> to{" "}
                        <strong className="text-foreground">{Math.min(currentPage * ITEMS_PER_PAGE, filtered.length)}</strong> of{" "}
                        <strong className="text-foreground">{filtered.length}</strong>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                            disabled={currentPage === 1}
                            aria-label="Previous page"
                            className={PAGE_ARROW}
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </button>
                        {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
                            <button
                                key={page}
                                type="button"
                                onClick={() => setCurrentPage(page)}
                                aria-current={page === currentPage ? "page" : undefined}
                                className={`h-11 min-w-11 px-2 rounded-full text-sm font-semibold transition-colors ${page === currentPage
                                    ? "bg-foreground text-background"
                                    : "text-foreground hover:bg-[#F2F2F2]"
                                    }`}
                            >
                                {page}
                            </button>
                        ))}
                        <button
                            type="button"
                            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                            disabled={currentPage === totalPages}
                            aria-label="Next page"
                            className={PAGE_ARROW}
                        >
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    </div>
                </nav>
            )}
        </div>
    )
}
