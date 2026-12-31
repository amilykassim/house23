"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { format, parseISO, startOfDay } from "date-fns"
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react"
import { houses } from "@/lib/houses"
import { SegmentedControl } from "@/components/segmented-control"
import { PillMenu } from "@/components/pill-menu"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { useCountUp, useGrown, useTween } from "@/components/admin-motion"
import { DateRangePicker } from "@/components/date-range-picker"
import { ADMIN_NIGHTLY_PRICE_RWF } from "@/lib/currency"
import type { Expense } from "@/lib/expenses"
import { personalForPeriod, type PersonalExpense, type StipendMonth } from "@/lib/personal"
import { readSavedAfterPersonal, resolveAfterPersonal, saveAfterPersonal } from "@/lib/personal-view"
import {
    periodFor,
    periodTitle,
    shiftAnchor,
    summarizeEarnings,
    emptyNightsAhead,
    type EarningsBooking,
    type Period,
    type PeriodKind,
} from "@/lib/earnings"

// One fixed colour per house, in listing order (never reassigned by rank).
const HOUSE_COLORS = ["#2A78D6", "#EB6834", "#1BAF7A", "#EDA100"]
export const houseColor = (slug: string) => HOUSE_COLORS[houses.findIndex((h) => h.slug === slug)] ?? HOUSE_COLORS[0]
// "all" or one house slug, for the house switch on Insights and its detail page
export const HOUSE_FILTERS = [{ id: "all", label: "All houses" }, ...houses.map((h) => ({ id: h.slug, label: h.name }))]
const NO_PERSONAL = { expenses: [], stipends: [] }
const NO_UNAVAILABLE: Record<string, string[]> = {}

/** A money figure that glides to its new value when `trigger` flips; "−" in front when signed and below zero. */
function Glide({ value, trigger, arrive, signed = false }: { value: number; trigger: unknown; arrive: number; signed?: boolean }) {
    const shown = useTween(value, trigger)
    return (
        <>
            {signed && shown < 0 ? "−" : ""}
            {money((signed ? Math.abs(shown) : shown) * arrive)}
        </>
    )
}

/** Text that fades across when `swapKey` changes; other changes show at once. */
function Swap({ swapKey, className, children }: { swapKey: boolean; className: string; children: React.ReactNode }) {
    return (
        <MotionConfig reducedMotion="user">
            <AnimatePresence mode="wait" initial={false}>
                <motion.span
                    key={String(swapKey)}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: "easeOut" }}
                    className={`block ${className}`}
                >
                    {children}
                </motion.span>
            </AnimatePresence>
        </MotionConfig>
    )
}

/** On/off for taking personal money off Expenses and Profit. */
function PersonalToggle({ after, onChange }: { after: boolean; onChange: (after: boolean) => void }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={after}
            onClick={() => onChange(!after)}
            className={`shrink-0 min-h-11 pl-2 pr-3 sm:pl-2.5 sm:pr-4 rounded-full border bg-card flex items-center gap-2 sm:gap-2.5 text-[13px] sm:text-sm font-semibold text-foreground whitespace-nowrap ${after ? "border-foreground ring-1 ring-foreground" : "border-[#B0B0B0]"}`}
        >
            <span className={`relative w-9 h-[22px] shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none ${after ? "bg-foreground" : "bg-[#C9C9C9]"}`}>
                <span
                    className={`absolute top-[3px] left-[3px] w-4 h-4 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-transform duration-200 motion-reduce:transition-none ${after ? "translate-x-[14px]" : ""}`}
                />
            </span>
            Take off personal
        </button>
    )
}

/** "after personal" tag on a headline card while personal money is taken off. */
function AfterPersonalTag({ onDark = false }: { onDark?: boolean }) {
    return (
        <span
            className={`ml-1.5 inline-block align-[1px] px-2 py-px rounded-full text-[11px] font-bold ${onDark ? "bg-background/15 text-background" : "bg-card border border-border text-foreground"}`}
        >
            after personal
        </span>
    )
}
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
// The period menu behind the calendar icon beside the house switch
export const PERIOD_KINDS: { id: PeriodKind; label: string }[] = [
    { id: "week", label: "Week" },
    { id: "month", label: "Month" },
    { id: "year", label: "Year" },
    { id: "custom", label: "Custom dates" },
]
// Plain arrow beside the period, no circle
const PERIOD_ARROW = "shrink-0 w-11 h-11 rounded-full flex items-center justify-center text-foreground hover:bg-[#F7F7F7]"
const CHART_HEIGHT = 170
const DAY_CHART_HEIGHT = 140
// Two tiles per row on phones, as many as fit from tablet width up
const TILE_GRID = "grid grid-cols-2 gap-3 sm:gap-4 sm:[grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]"
const CARD = "m-card rounded-[20px] border border-border bg-card p-5 sm:p-6 flex flex-col"

// Hovering, tapping or dragging across a chart selects the bar under the pointer.
const scrub = (count: number, select: (index: number) => void) => (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const index = Math.floor(((e.clientX - box.left) / box.width) * count)
    select(Math.max(0, Math.min(count - 1, index)))
}

// "yyyy-MM-dd"
export const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)
export const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} RWF`
export const houseName = (booking: EarningsBooking) =>
    houses.find((h) => h.slug === booking.house)?.name ?? booking.houseName ?? booking.house
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

interface TileProps {
    label: string
    value: string
    note: string
    /** Makes the tile a link to the page with its details */
    href?: string
}

function Tile({ label, value, note, href }: TileProps) {
    const content = (
        <>
            <span className="flex items-center justify-between gap-2 text-[13px] font-semibold text-muted-foreground">
                {label}
                {href && <ChevronRight className="h-4 w-4 shrink-0" />}
            </span>
            <span className="text-[19px] sm:text-[24px] leading-tight font-bold tracking-[-0.02em] text-foreground tabular-nums">{value}</span>
            <span className="text-[13px] text-muted-foreground">{note}</span>
        </>
    )
    if (!href) {
        return (
            <div className="m-lift min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-1">
                {content}
            </div>
        )
    }
    return (
        <Link
            href={href}
            className="m-lift min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-1 hover:bg-[#F2F2F2]"
        >
            {content}
        </Link>
    )
}

// "Sat 3 to Sat 10 Oct", or with both months when the stay crosses one
export function stayLabel(checkIn: string, checkOut: string) {
    const start = parseISO(checkIn)
    const end = parseISO(checkOut)
    const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
    return `${format(start, sameMonth ? "EEE d" : "EEE d MMM")} to ${format(end, "EEE d MMM")}`
}

export function EarningsInsights({
    bookings,
    expenses = [],
    personal = NO_PERSONAL,
    unavailable = NO_UNAVAILABLE,
    bank,
}: {
    bookings: EarningsBooking[]
    expenses?: Expense[]
    // Money taken for ourselves; without it every month counts the standard stipend
    personal?: { expenses: PersonalExpense[]; stipends: StipendMonth[] }
    // Nights per house taken outside the bookings (manual blocks, Airbnb), for Empty nights
    unavailable?: Record<string, string[]>
    // The bank's balance (null: never typed) and its latest line; without it (not loaded) there is no card
    bank?: { balance: number | null; last?: { name: string; amount: number } }
}) {
    // The view (period and house) lives in the URL, so coming back from a
    // detail page or reloading shows the same thing.
    const params = useSearchParams()
    const [kind, setKind] = useState<PeriodKind>(() => {
        const k = params.get("kind")
        return k === "week" || k === "year" || k === "custom" ? k : "month"
    })
    const [anchor, setAnchor] = useState(() => {
        const at = params.get("at")
        return startOfDay(at && isDay(at) ? parseISO(at) : new Date())
    })
    const [customStart, setCustomStart] = useState<string | null>(() => {
        const from = params.get("from")
        return from && isDay(from) ? from : format(periodFor("month", new Date()).start, "yyyy-MM-dd")
    })
    const [customEnd, setCustomEnd] = useState<string | null>(() => {
        const to = params.get("to")
        return to && isDay(to) ? to : format(new Date(), "yyyy-MM-dd")
    })
    const [house, setHouse] = useState(() => {
        const slug = params.get("house")
        return houses.some((h) => h.slug === slug) ? (slug as string) : "all"
    })
    const [hoveredBar, setHoveredBar] = useState<number | null>(null)
    const [hoveredDay, setHoveredDay] = useState<number | null>(null)
    // Expenses and Profit before (default) or after the money we took for
    // ourselves: the stipend plus personal expenses. The choice is remembered
    // on this device; a link's "stipend" value wins ("stipend" stays the URL
    // name, for old links).
    const [afterStipend, setAfterStipendState] = useState(() =>
        resolveAfterPersonal(params.get("stipend"), readSavedAfterPersonal(globalThis.localStorage))
    )
    const setAfterStipend = (after: boolean) => {
        setAfterStipendState(after)
        saveAfterPersonal(globalThis.localStorage, after)
    }
    // Motion: the headline figures count up once on arrival (0 → 1), bars grow in
    const arrive = useCountUp(1, true)
    const grown = useGrown(true)

    const view = new URLSearchParams({ kind, house })
    if (afterStipend) view.set("stipend", "after")
    if (kind === "custom") {
        if (customStart) view.set("from", customStart)
        if (customEnd) view.set("to", customEnd)
    } else {
        view.set("at", format(anchor, "yyyy-MM-dd"))
    }
    const viewQuery = view.toString()
    useEffect(() => {
        window.history.replaceState(null, "", `?${viewQuery}`)
    }, [viewQuery])

    const shownHouses = useMemo(() => (house === "all" ? houses : houses.filter((h) => h.slug === house)), [house])
    const shownBookings = useMemo(
        () => (house === "all" ? bookings : bookings.filter((b) => b.house === house)),
        [bookings, house]
    )
    const period: Period | null = useMemo(() => {
        if (kind !== "custom") return periodFor(kind, anchor)
        if (!customStart || !customEnd || customEnd < customStart) return null
        return { kind: "custom", start: parseISO(customStart), end: parseISO(customEnd) }
    }, [kind, anchor, customStart, customEnd])

    const summary = useMemo(
        () => (period ? summarizeEarnings(shownBookings, period, shownHouses.map((h) => h.slug)) : null),
        [shownBookings, period, shownHouses]
    )

    const pickKind = (next: PeriodKind) => {
        setKind(next)
        setAnchor(startOfDay(new Date()))
        setHoveredBar(null)
        setHoveredDay(null)
    }
    const shift = (step: number) => {
        if (kind === "custom") return
        setAnchor((a) => shiftAnchor(kind, a, step))
        setHoveredBar(null)
    }

    // Above the sections after it: its period menu opens over them
    const header = (
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-[28px] sm:text-[34px] leading-tight font-bold tracking-[-0.02em] text-foreground">Earnings</h1>
            {/* Beside the title; nothing to take personal money off until a period is picked */}
            {period && summary && (
                <div className="sm:ml-auto">
                    <PersonalToggle after={afterStipend} onChange={setAfterStipend} />
                </div>
            )}
            {/* On a phone: one line, the switch taking the room the button leaves */}
            <div className="flex w-full sm:w-auto flex-nowrap items-center gap-2 sm:gap-3">
                {houses.length > 1 && (
                    // Scrolls sideways inside its pill only if the labels can't fit (very large text)
                    <div className="min-w-0 flex-1 sm:flex-none overflow-x-auto rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        <SegmentedControl
                            className="w-full min-w-max"
                            itemClassName="flex-auto sm:flex-none px-2 min-[360px]:px-3 sm:px-5 whitespace-nowrap max-[339px]:px-1.5 max-[339px]:text-[13px]"
                            options={HOUSE_FILTERS}
                            value={house}
                            onChange={(next) => {
                                setHouse(next)
                                setHoveredBar(null)
                            }}
                        />
                    </div>
                )}
                <PillMenu
                    options={PERIOD_KINDS}
                    value={kind}
                    onChange={pickKind}
                    label="Period"
                    icon={<CalendarDays className="h-[18px] w-[18px]" />}
                    alignEnd
                    className="shrink-0"
                />
            </div>
        </div>
    )

    const customInputs = kind === "custom" && (
        <div className="max-w-[560px]">
            <DateRangePicker
                startLabel="From"
                endLabel="To"
                startPrompt="Pick the first day"
                endPrompt="Pick the last day"
                start={customStart}
                end={customEnd}
                onChange={(start, end) => {
                    setCustomStart(start)
                    setCustomEnd(end)
                    setHoveredBar(null)
                }}
                allowSameDay
            />
        </div>
    )

    if (!period || !summary) {
        return (
            <div className="m-stagger space-y-6">
                {header}
                {customInputs}
                <p className="text-sm text-muted-foreground">Pick a start date and an end date to see the earnings.</p>
            </div>
        )
    }

    const { total, previousTotal } = summary
    // The detail page shows this period and house, and links back to this view
    const detailQuery = new URLSearchParams({
        from: format(period.start, "yyyy-MM-dd"),
        to: format(period.end, "yyyy-MM-dd"),
        house,
        back: viewQuery,
    }).toString()

    // Expenses dated inside the period; one for "all houses" counts once.
    // With one house picked: its own expenses, plus its equal share of any
    // still recorded for all houses.
    const periodStart = format(period.start, "yyyy-MM-dd")
    const periodEnd = format(period.end, "yyyy-MM-dd")
    const datedExpenses = expenses.filter((e) => e.date >= periodStart && e.date <= periodEnd)
    const periodExpenses =
        house === "all"
            ? datedExpenses
            : datedExpenses
                .filter((e) => e.house === house || e.house === "all")
                .map((e) => (e.house === "all" ? { ...e, amountRwf: e.amountRwf / houses.length } : e))
    const spent = periodExpenses.reduce((sum, e) => sum + e.amountRwf, 0)
    // Personal money inside the period (stipend + personal expenses); one
    // house carries its equal share
    const personalAll = personalForPeriod(periodStart, periodEnd, personal.expenses, personal.stipends).total
    const personalShare = house === "all" ? personalAll : personalAll / houses.length
    const costs = afterStipend ? spent + personalShare : spent
    const profit = total - costs
    const spentByCategory: Record<string, number> = {}
    periodExpenses.forEach((e) => {
        spentByCategory[e.category] = (spentByCategory[e.category] || 0) + e.amountRwf
    })
    const categoriesBySpend = Object.keys(spentByCategory).sort((x, y) => spentByCategory[y] - spentByCategory[x])
    const topCategory = categoriesBySpend[0] ?? ""
    // What each shown house cost, with its share of anything recorded for all
    const spentByHouse = shownHouses.map((h) => {
        const amount = datedExpenses.reduce(
            (sum, e) => sum + (e.house === h.slug ? e.amountRwf : e.house === "all" ? e.amountRwf / houses.length : 0),
            0
        )
        const earned = summary.byHouse[h.slug]?.total || 0
        const nights = summary.byHouse[h.slug]?.nights || 0
        return { ...h, amount, earned, nights, perNight: nights > 0 ? amount / nights : null }
    })
    const houseSpendMax = Math.max(...spentByHouse.map((h) => h.amount), 1)
    // Houses with a cost per booked night, dearest first
    const byNightCost = spentByHouse
        .filter((h) => h.perNight !== null && h.amount > 0)
        .sort((x, y) => (y.perNight as number) - (x.perNight as number))
    const change = previousTotal > 0 ? Math.round(((total - previousTotal) / previousTotal) * 100) : null
    const previousName =
        kind === "week" ? "the week before" : kind === "month" ? "the month before" : kind === "year" ? "the year before" : "the period before"
    const delta =
        change === null
            ? `nothing earned ${previousName}`
            : `${change >= 0 ? "up" : "down"} ${Math.abs(change)}% on ${previousName}`

    const maxBucket = Math.max(...summary.buckets.map((b) => b.total), 1)
    const hovered = hoveredBar !== null ? summary.buckets[hoveredBar] : null
    const hasEarnings = total > 0

    const weekdayTotal = summary.weekdays.reduce((sum, v) => sum + v, 0)
    const weekdayMax = Math.max(...summary.weekdays, 1)
    const bestDay = summary.weekdays.indexOf(Math.max(...summary.weekdays))
    const quietDay = summary.weekdays.indexOf(Math.min(...summary.weekdays))
    const weekendTotal = summary.weekdays[4] + summary.weekdays[5] + summary.weekdays[6]
    const weekendShare = weekdayTotal > 0 ? Math.round((weekendTotal / weekdayTotal) * 100) : 0

    // Only nights that can still be booked: from tonight to the period's end,
    // not booked, blocked or taken on Airbnb (the admin calendar's open nights)
    const empty = emptyNightsAhead(shownBookings, period, shownHouses.map((h) => h.slug), startOfDay(new Date()), unavailable)
    const emptyNights = empty.total
    const emptyWorth = emptyNights * ADMIN_NIGHTLY_PRICE_RWF
    const periodOver = format(period.end, "yyyy-MM-dd") < format(new Date(), "yyyy-MM-dd")
    const houseMax = Math.max(...shownHouses.map((h) => summary.byHouse[h.slug]?.total || 0), 1)
    const website = summary.bookings - summary.byHand
    const ranked = houses
        .map((h) => ({ name: h.name, total: summary.byHouse[h.slug]?.total || 0 }))
        .sort((x, y) => y.total - x.total)
    const lead = ranked.length > 1 ? Math.round(ranked[0].total - ranked[1].total) : 0

    return (
        <div className="m-stagger space-y-6">
            {header}
            {customInputs}

            {/* Headline */}
            <section className="flex flex-col gap-1">
                {/* On a phone the date sits between arrows at the two edges; wider, the arrows sit beside it */}
                <div className="flex items-center justify-between sm:justify-start gap-1">
                    {kind !== "custom" && (
                        <button type="button" onClick={() => shift(-1)} aria-label={`Previous ${kind}`} className={`${PERIOD_ARROW} -ml-3.5`}>
                            <ChevronLeft className="h-4 w-4" />
                        </button>
                    )}
                    <span className="min-w-0 sm:min-w-[150px] text-center text-[17px] leading-tight font-bold tracking-[-0.01em] text-foreground">{periodTitle(period)}</span>
                    {kind !== "custom" && (
                        <button type="button" onClick={() => shift(1)} aria-label={`Next ${kind}`} className={`${PERIOD_ARROW} -mr-3.5 sm:mr-0`}>
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    )}
                </div>
                {/* Revenue − expenses = profit, for the chosen period */}
                <div className={`mt-2 grid grid-cols-2 ${bank ? "lg:grid-cols-4" : "sm:grid-cols-3"} gap-3 sm:gap-4`}>
                    <div className="m-lift min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-1">
                        <span className="text-[13px] font-semibold text-muted-foreground">Total revenue</span>
                        <span className="text-[19px] sm:text-[26px] leading-tight font-bold tracking-[-0.02em] text-foreground tabular-nums">
                            {money(total * arrive)}
                        </span>
                        <span className="text-[13px] text-muted-foreground">{delta}</span>
                    </div>
                    <div className="m-lift min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-1">
                        <Swap swapKey={afterStipend} className="text-[13px] font-semibold text-muted-foreground">
                            Expenses
                            {afterStipend && <AfterPersonalTag />}
                        </Swap>
                        <span className="text-[19px] sm:text-[26px] leading-tight font-bold tracking-[-0.02em] text-foreground tabular-nums">
                            <Glide value={costs} trigger={afterStipend} arrive={arrive} />
                        </span>
                        <Swap swapKey={afterStipend} className="text-[13px] text-muted-foreground">
                            {afterStipend
                                ? `${plural(periodExpenses.length, "expense")} and ${money(personalShare)} personal`
                                : periodExpenses.length === 0
                                    ? "none recorded"
                                    : `${plural(periodExpenses.length, "expense")}, mostly ${topCategory.toLowerCase()}`}
                        </Swap>
                    </div>
                    {bank && (
                        <Link
                            href={`/admin/insights/bank?back=${encodeURIComponent(viewQuery)}`}
                            className="group m-lift min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-1 hover:bg-[#F2F2F2]"
                        >
                            <span className="flex items-center justify-between gap-2 text-[13px] font-semibold text-muted-foreground">
                                In the bank
                                <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-[3px]" />
                            </span>
                            <span className="text-[19px] sm:text-[26px] leading-tight font-bold tracking-[-0.02em] text-foreground tabular-nums">
                                {bank.balance === null ? "Not set yet" : `${bank.balance < 0 ? "−" : ""}${money(Math.abs(bank.balance) * arrive)}`}
                            </span>
                            <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                                {bank.balance === null
                                    ? "Tap to set your balance"
                                    : bank.last
                                        ? `last: ${bank.last.name} ${bank.last.amount < 0 ? "−" : "+"}${Math.abs(bank.last.amount).toLocaleString("en-US")}`
                                        : "See all transactions"}
                            </span>
                        </Link>
                    )}
                    <div className={`m-lift ${bank ? "" : "col-span-2 sm:col-span-1 "}min-w-0 rounded-[20px] bg-foreground p-4 sm:p-5 flex flex-col gap-1`}>
                        <Swap swapKey={afterStipend} className="text-[13px] font-semibold text-background/75">
                            {profit < 0 ? "Loss" : "Profit"}
                            {afterStipend && <AfterPersonalTag onDark />}
                        </Swap>
                        <span className={`${bank ? "text-[19px] sm:text-[26px]" : "text-[26px]"} leading-tight font-bold tracking-[-0.02em] text-background tabular-nums`}>
                            <Glide value={profit} trigger={afterStipend} arrive={arrive} signed />
                        </span>
                        <Swap swapKey={afterStipend} className="text-[13px] text-background/75">
                            {afterStipend
                                ? `${money(personalShare)} personal taken off${total > 0 && profit >= 0 ? ` · ${Math.round((profit / total) * 100)}% kept` : ""}`
                                : total > 0
                                    ? profit >= 0
                                        ? `${Math.round((profit / total) * 100)}% of revenue kept`
                                        : "expenses were higher than revenue"
                                    : "revenue minus expenses"}
                        </Swap>
                    </div>
                </div>
            </section>

            {/* Earnings over the period, stacked by house */}
            <section className={`${CARD} gap-4`}>
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                    <div className="flex gap-4 text-sm text-muted-foreground">
                        {shownHouses.map((h) => (
                            <span key={h.slug} className="flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: houseColor(h.slug) }} />
                                {h.name}
                            </span>
                        ))}
                    </div>
                    <span className="text-sm font-semibold text-foreground min-h-5">
                        {hovered
                            ? `${hovered.name} · ${money(hovered.total)}${shownHouses.length > 1
                                ? ` (${shownHouses.map((h) => `${h.name} ${money(hovered.byHouse[h.slug] || 0)}`).join(", ")})`
                                : ""}`
                            : hasEarnings
                                ? "Tap or hover a bar for the detail"
                                : "No confirmed earnings in this period"}
                    </span>
                </div>
                <div
                    onPointerDown={scrub(summary.buckets.length, setHoveredBar)}
                    onPointerMove={scrub(summary.buckets.length, setHoveredBar)}
                    onMouseLeave={() => setHoveredBar(null)}
                    className={`flex items-end border-b border-border touch-pan-y ${summary.buckets.length > 12 ? "gap-0.5 sm:gap-1" : "gap-2 sm:gap-4"}`}
                    style={{ height: CHART_HEIGHT + 20 }}
                >
                    {summary.buckets.map((bucket, index) => {
                        const segments = houses
                            .map((h) => ({ slug: h.slug, color: houseColor(h.slug), value: bucket.byHouse[h.slug] || 0 }))
                            .filter((s) => s.value > 0)
                        return (
                            <div
                                key={bucket.key}
                                className={`flex-1 min-w-0 h-full flex flex-col-reverse items-center gap-0.5 rounded-t-md transition-colors ${hoveredBar === index ? "bg-[#F7F7F7]" : ""}`}
                            >
                                {segments.map((s, i) => (
                                    <div
                                        key={s.slug}
                                        className={`m-grow-h w-full max-w-7 ${i === segments.length - 1 ? "rounded-t" : ""}`}
                                        style={{ height: grown ? Math.max(Math.round((s.value / maxBucket) * CHART_HEIGHT), 2) : 2, background: s.color }}
                                    />
                                ))}
                            </div>
                        )
                    })}
                </div>
                <div className={`flex text-xs text-muted-foreground text-center ${summary.buckets.length > 12 ? "gap-0.5 sm:gap-1" : "gap-2 sm:gap-4"}`}>
                    {summary.buckets.map((bucket) => (
                        <span key={bucket.key} className="flex-1 min-w-0 whitespace-nowrap">
                            {bucket.label}
                        </span>
                    ))}
                </div>
            </section>

            <section className={TILE_GRID}>
                <Tile
                    label="Nights booked"
                    value={String(summary.nights)}
                    note={`of ${summary.capacity} available`}
                    href={`/admin/insights/bookings?${detailQuery}&view=nights`}
                />
                <Tile
                    label="Occupancy"
                    value={`${Math.min(Math.round((summary.nights / Math.max(summary.capacity, 1)) * 100), 100)}%`}
                    note={shownHouses.length > 1 ? "all houses together" : "of the period"}
                />
                <Tile
                    label="Bookings"
                    value={String(summary.bookings)}
                    note={`${summary.byHand} added by hand`}
                    href={`/admin/insights/bookings?${detailQuery}`}
                />
                <Tile
                    label="Average per booking"
                    value={summary.bookings > 0 ? money(total / summary.bookings) : "–"}
                    note="earned in this period"
                />
            </section>

            <h2 className="mt-4 text-[22px] font-bold tracking-[-0.01em] text-foreground">Patterns</h2>

            {hasEarnings ? (
                <section className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
                    <div className="m-lift rounded-[20px] bg-[#F7F7F7] p-4 sm:p-[22px] flex flex-col gap-2">
                        <span className="text-[13px] font-semibold text-muted-foreground">Best day</span>
                        <span className="text-xl font-bold tracking-[-0.01em] leading-tight text-foreground">{WEEKDAYS[bestDay]}s earn the most</span>
                        <span className="text-sm text-muted-foreground">
                            {money(summary.weekdays[bestDay])} in this period, {Math.round((summary.weekdays[bestDay] / weekdayTotal) * 100)}% of the total
                        </span>
                    </div>
                    <div className="m-lift rounded-[20px] bg-[#F7F7F7] p-4 sm:p-[22px] flex flex-col gap-2">
                        <span className="text-[13px] font-semibold text-muted-foreground">Weekends</span>
                        <span className="text-xl font-bold tracking-[-0.01em] leading-tight text-foreground">{weekendShare}% comes from Friday to Sunday</span>
                        <span className="text-sm text-muted-foreground">
                            {money(weekendTotal)} of {money(weekdayTotal)}
                        </span>
                    </div>
                    <div className="m-lift rounded-[20px] bg-[#F7F7F7] p-4 sm:p-[22px] flex flex-col gap-2">
                        <span className="text-[13px] font-semibold text-muted-foreground">Room to grow</span>
                        <span className="text-xl font-bold tracking-[-0.01em] leading-tight text-foreground">{WEEKDAYS[quietDay]}s are the quietest</span>
                        <span className="text-sm text-muted-foreground">
                            {money(summary.weekdays[quietDay])} earned. A {quietDay < 4 ? "midweek" : "weekend"} offer could fill them.
                        </span>
                    </div>
                </section>
            ) : (
                <p className="text-sm text-muted-foreground">
                    Patterns appear once there are confirmed bookings in this period.
                </p>
            )}

            <section className="flex flex-wrap items-stretch gap-4">
                {/* Earnings by weekday */}
                <div className={`flex-[999_1_420px] min-w-0 ${CARD} gap-4`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                        <h3 className="text-[17px] font-semibold text-foreground">By day of the week</h3>
                        <span className="text-sm font-semibold text-foreground min-h-5">
                            {hoveredDay !== null ? `${WEEKDAYS[hoveredDay]} · ${money(summary.weekdays[hoveredDay])}` : ""}
                        </span>
                    </div>
                    <div
                        onPointerDown={scrub(7, setHoveredDay)}
                        onPointerMove={scrub(7, setHoveredDay)}
                        onMouseLeave={() => setHoveredDay(null)}
                        className="flex items-end gap-2 sm:gap-3 border-b border-border touch-pan-y"
                        style={{ height: DAY_CHART_HEIGHT + 40 }}
                    >
                        {summary.weekdays.map((value, index) => (
                            <div
                                key={WEEKDAYS[index]}
                                className={`flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1.5 rounded-t-md transition-colors ${hoveredDay === index ? "bg-[#F7F7F7]" : ""}`}
                            >
                                <span className="text-[13px] font-semibold text-foreground text-center whitespace-nowrap">
                                    {hasEarnings && index === bestDay ? Math.round(value).toLocaleString("en-US") : ""}
                                </span>
                                <div
                                    className={`m-grow-h w-full max-w-12 rounded-t ${hasEarnings && index === bestDay ? "bg-foreground" : "bg-[#D5D5D5]"}`}
                                    style={{ height: grown ? Math.max(Math.round((value / weekdayMax) * DAY_CHART_HEIGHT), 2) : 2 }}
                                />
                            </div>
                        ))}
                    </div>
                    <div className="flex gap-2 sm:gap-3 text-[13px] text-muted-foreground text-center">
                        {WEEKDAYS.map((day) => (
                            <span key={day} className="flex-1 min-w-0">
                                {day.slice(0, 3)}
                            </span>
                        ))}
                    </div>
                    {hasEarnings && (
                        <div className="flex flex-col gap-2 pt-2">
                            <div className="flex gap-0.5 h-3.5">
                                <div className="m-grow-w rounded-l-full bg-[#D5D5D5]" style={{ width: grown ? `${100 - weekendShare}%` : "0%" }} />
                                <div className="flex-1 rounded-r-full bg-foreground" />
                            </div>
                            <div className="flex justify-between gap-4 text-sm text-foreground">
                                <span>Mon to Thu · {100 - weekendShare}%</span>
                                <span>Fri to Sun · {weekendShare}%</span>
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex-[1_1_300px] min-w-0 flex flex-col gap-4">
                    <div className={`flex-1 ${CARD} gap-3.5`}>
                        <h3 className="text-[17px] font-semibold text-foreground">By house</h3>
                        {shownHouses.map((h) => {
                            const house = summary.byHouse[h.slug] || { total: 0, nights: 0, freeNights: 0 }
                            return (
                                <div key={h.slug} className="flex flex-col gap-1.5">
                                    <div className="flex justify-between gap-4 text-[15px] text-foreground">
                                        <span>{h.name}</span>
                                        <span className="font-semibold">
                                            {money(house.total)} · {plural(house.nights, "night")}
                                            {house.freeNights > 0 && ` · ${house.freeNights} free`}
                                        </span>
                                    </div>
                                    <div className="h-2 rounded-full bg-[#EBEBEB] overflow-hidden">
                                        <div
                                            className="m-grow-w h-2 rounded-full"
                                            style={{ width: grown ? `${Math.round((house.total / houseMax) * 100)}%` : "0%", background: houseColor(h.slug) }}
                                        />
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                    <div className={`flex-1 ${CARD} gap-3.5`}>
                        <h3 className="text-[17px] font-semibold text-foreground">Where bookings came from</h3>
                        {[
                            { name: "Website", count: website },
                            { name: "Added by hand", count: summary.byHand },
                        ].map((source) => (
                            <div key={source.name} className="flex flex-col gap-1.5">
                                <div className="flex justify-between gap-4 text-[15px] text-foreground">
                                    <span>{source.name}</span>
                                    <span className="font-semibold">{plural(source.count, "booking")}</span>
                                </div>
                                <div className="h-2 rounded-full bg-[#EBEBEB] overflow-hidden">
                                    <div
                                        className="m-grow-w h-2 rounded-full bg-muted-foreground"
                                        style={{ width: grown ? `${summary.bookings > 0 ? Math.round((source.count / summary.bookings) * 100) : 0}%` : "0%" }}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Up to five tiles: narrower columns keep them on one line, and on a
                phone an odd last tile takes the full width */}
            <section className="grid grid-cols-2 gap-3 sm:gap-4 sm:[grid-template-columns:repeat(auto-fit,minmax(170px,1fr))] [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1">
                <Tile
                    label="Empty nights"
                    value={String(emptyNights)}
                    note={
                        periodOver
                            ? "this period is over"
                            : shownHouses.length > 1
                                ? `left to book, worth ${money(emptyWorth)} · ${shownHouses.map((h) => `${h.name}: ${empty.byHouse[h.slug] ?? 0}`).join(" · ")}`
                                : `left to book, worth ${money(emptyWorth)} at ${ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} a night`
                    }
                />
                <Tile
                    label="Free nights"
                    value={String(summary.freeNights)}
                    note={
                        summary.freeNights === 0
                            ? "none given in this period"
                            : shownHouses.length > 1
                                ? shownHouses.map((h) => `${h.name}: ${summary.byHouse[h.slug]?.freeNights || 0}`).join(" · ")
                                : `of ${plural(summary.nights, "night")} booked`
                    }
                />
                <Tile
                    label="Average stay"
                    value={summary.bookings > 0 ? `${summary.averageStay.toFixed(1)} nights` : "–"}
                    note="per booking"
                />
                <Tile
                    label="Booked ahead"
                    value={summary.leadDays !== null ? plural(Math.round(summary.leadDays), "day") : "–"}
                    note="before check-in, on average"
                />
                {ranked.length > 1 && (
                    <Tile
                        label="Stronger house"
                        value={hasEarnings && lead > 0 ? ranked[0].name : "–"}
                        note={
                            !hasEarnings
                                ? "no earnings in this period"
                                : lead > 0
                                    ? `${money(lead)} ahead of ${ranked[1].name}`
                                    : "the houses are level"
                        }
                    />
                )}
            </section>

            <h2 className="mt-4 text-[22px] font-bold tracking-[-0.01em] text-foreground">Expenses</h2>

            {periodExpenses.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    No expenses recorded in this period.{" "}
                    <Link href="/admin/expenses" className="font-semibold text-foreground underline underline-offset-2">
                        Add an expense
                    </Link>
                </p>
            ) : (
                <>
                    <section className={TILE_GRID}>
                        <Tile label="Spent" value={money(spent)} note={plural(periodExpenses.length, "expense")} />
                        <Tile
                            label="Share of revenue"
                            value={total > 0 ? `${Math.round((spent / total) * 100)}%` : "–"}
                            note={total > 0 ? `of ${money(total)} earned` : "nothing earned in this period"}
                        />
                        <Tile
                            label="Cost per booked night"
                            value={summary.nights > 0 ? money(spent / summary.nights) : "–"}
                            note={summary.nights > 0 ? `over ${plural(summary.nights, "night")} booked` : "no nights booked in this period"}
                        />
                        <Tile
                            label="Biggest cost"
                            value={topCategory}
                            note={`${money(spentByCategory[topCategory])}, ${Math.round((spentByCategory[topCategory] / spent) * 100)}% of spending`}
                        />
                    </section>

                    <section className="flex flex-wrap items-stretch gap-4">
                        <div className={`flex-[1_1_300px] min-w-0 ${CARD} gap-3.5`}>
                            <h3 className="text-[17px] font-semibold text-foreground">By category</h3>
                            {categoriesBySpend.map((category) => (
                                <div key={category} className="flex flex-col gap-1.5">
                                    <div className="flex justify-between gap-4 text-[15px] text-foreground">
                                        <span>{category}</span>
                                        <span className="font-semibold">
                                            {money(spentByCategory[category])} · {Math.round((spentByCategory[category] / spent) * 100)}%
                                        </span>
                                    </div>
                                    <div className="h-2 rounded-full bg-[#EBEBEB] overflow-hidden">
                                        <div
                                            className="m-grow-w h-2 rounded-full bg-foreground"
                                            style={{ width: grown ? `${Math.max(Math.round((spentByCategory[category] / spentByCategory[topCategory]) * 100), 1)}%` : "0%" }}
                                        />
                                    </div>
                                </div>
                            ))}
                            <Link
                                href="/admin/expenses"
                                className="mt-auto pt-1 self-start text-[15px] font-semibold text-foreground underline underline-offset-2"
                            >
                                See all expenses
                            </Link>
                        </div>

                        <div className={`flex-[1_1_300px] min-w-0 ${CARD} gap-3.5`}>
                            <h3 className="text-[17px] font-semibold text-foreground">By house</h3>
                            {spentByHouse.map((h) => (
                                <div key={h.slug} className="flex flex-col gap-1.5">
                                    <div className="flex justify-between gap-4 text-[15px] text-foreground">
                                        <span className="flex items-center gap-2">
                                            <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: houseColor(h.slug) }} />
                                            {h.name}
                                        </span>
                                        <span className="font-semibold">{money(h.amount)}</span>
                                    </div>
                                    <div className="h-2 rounded-full bg-[#EBEBEB] overflow-hidden">
                                        <div
                                            className="m-grow-w h-2 rounded-full"
                                            style={{ width: grown ? `${Math.round((h.amount / houseSpendMax) * 100)}%` : "0%", background: houseColor(h.slug) }}
                                        />
                                    </div>
                                    <span className="text-[13px] text-muted-foreground">
                                        {h.perNight !== null ? `${money(h.perNight)} per booked night` : "no nights booked"}
                                        {h.earned > 0 && ` · ${Math.round((h.amount / h.earned) * 100)}% of what it earned`}
                                    </span>
                                </div>
                            ))}
                            {byNightCost.length > 1 && (
                                <p className="mt-auto rounded-2xl bg-muted p-4 text-[15px] text-foreground">
                                    {byNightCost[0].name} carried the highest cost per booked night: {money(byNightCost[0].perNight as number)} over{" "}
                                    {plural(byNightCost[0].nights, "night")}, against {money(byNightCost[byNightCost.length - 1].perNight as number)} at{" "}
                                    {byNightCost[byNightCost.length - 1].name}.
                                </p>
                            )}
                        </div>
                    </section>
                </>
            )}
        </div>
    )
}
