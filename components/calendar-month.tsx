"use client"

import { format, parseISO } from "date-fns"
import { Home, Lock } from "lucide-react"
import { weekBars, type CalendarStay, type WeekBar } from "@/lib/calendar-grid"

// The admin Calendar's month: day cells, with each stay drawn as a bar from
// the middle of its check-in day to the middle of its checkout day.

// The houses' blue and orange, as on the Dashboard (components/earnings-insights.tsx),
// a shade deeper so white names on the bars stay readable (4.5:1 or more)
export const HOUSE_COLOR: Record<string, string> = { "house-23": "#222222", "house-22": "#222222" }
export const colorOf = (house: string) => HOUSE_COLOR[house] ?? "#222222"
/** The ring on "Not available" nights the website still sells */
export const LOOK = "#E0A35A"
const CLOSED = "#6A6A6A"
/** The dot on free nights: 5.0:1 on white, 4.7:1 on the past days' grey */
const FREE = "#1A7F4B"
const HATCH = "repeating-linear-gradient(135deg, #E6E6E6 0 5px, #FFFFFF 5px 10px)"
const label = (key: string) => format(parseISO(key), "MMM d")

export interface CellInfo {
    /** Houses (short names) that blocked this night by hand */
    blockedBy: string[]
    /** Guests on this night when two or more, in the houses shown */
    clash: number
    /** Counted as taken in every house shown: blocked, on Airbnb or held by a confirmed booking */
    taken: boolean
    /** Nothing on this night in any house shown: not taken and no stay drawn on it */
    free: boolean
    pickable: boolean
    picked: boolean
    /** Picked and already blocked: pressing Unblock would open it */
    pickedBlocked: boolean
}

export function stayLabel(stay: CalendarStay): string {
    if (stay.kind === "reserved") return "Airbnb · Reserved"
    if (stay.kind === "closed") return "Airbnb · Not available"
    const party = stay.guests && stay.guests > 1 ? ` + ${stay.guests - 1}` : ""
    return `${stay.guestName ?? "Guest"}${party}${stay.status === "pending" ? " · Pending" : ""}`
}

export function CalendarMonth({
    month,
    weeks,
    today,
    stays,
    lanes,
    houseOrder,
    both,
    shortName,
    blockMode,
    selectedId,
    clashing,
    attention,
    cell,
    onPickStay,
    onPickNight,
}: {
    month: string
    weeks: { day: string; inMonth: boolean }[][]
    today: string
    stays: CalendarStay[]
    lanes: Map<string, number>
    houseOrder: string[]
    both: boolean
    shortName: (house: string) => string
    blockMode: boolean
    selectedId: string | null
    /** Stays that share a night with another guest */
    clashing: ReadonlySet<string>
    /** "Not available" stays on nights the website still sells */
    attention?: ReadonlySet<string>
    cell: (day: string) => CellInfo
    onPickStay: (stay: CalendarStay) => void
    onPickNight: (day: string) => void
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 pb-1.5 border-b border-[#EBEBEB] text-center text-xs sm:text-[13px] text-muted-foreground">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                    <span key={d}>{d}</span>
                ))}
            </div>
            {weeks.map((week) => {
                const { bars, slots } = weekBars({ week, month, stays, lanes, houseOrder })
                const tight = slots > 1
                const height = tight ? Math.max(100, 36 + slots * 28 + 4) : 100
                return (
                    <div key={week[0].day} className="relative" style={{ height }}>
                        <div className="absolute inset-0 grid grid-cols-7 gap-1 sm:gap-1.5">
                            {week.map(({ day, inMonth }) => (
                                <DayCell key={day} day={day} inMonth={inMonth} today={today} info={inMonth ? cell(day) : null} tight={tight} both={both} blockMode={blockMode} onPick={onPickNight} />
                            ))}
                        </div>
                        {bars.map((bar) => (
                            <StayBar
                                key={bar.stay.id}
                                bar={bar}
                                tight={tight}
                                both={both}
                                shortName={shortName}
                                selected={!blockMode && bar.stay.id === selectedId}
                                warn={clashing.has(bar.stay.id)}
                                look={attention?.has(bar.stay.id) ?? false}
                                faded={blockMode}
                                onPick={onPickStay}
                            />
                        ))}
                    </div>
                )
            })}
        </div>
    )
}

function DayCell({
    day,
    inMonth,
    today,
    info,
    tight,
    both,
    blockMode,
    onPick,
}: {
    day: string
    inMonth: boolean
    today: string
    info: CellInfo | null
    tight: boolean
    both: boolean
    blockMode: boolean
    onPick: (day: string) => void
}) {
    if (!inMonth || !info) return <div aria-hidden="true" />
    const past = day < today
    const isToday = day === today
    const manual = info.blockedBy.length > 0
    const pickable = blockMode && info.pickable
    const background = info.clash > 1 ? "#FFF0EE" : manual && !both ? HATCH : past ? "#F7F7F7" : "#FFFFFF"
    const border = info.picked
        ? info.pickedBlocked
            ? "2px solid #C13515"
            : "2px solid #222222"
        : info.clash > 1
          ? "1px solid #F3C4BE"
          : "1px solid #E4E4E4"
    const note = !tight && manual ? (both ? `${info.blockedBy.join(" & ")} blocked` : "Blocked") : ""
    let aria = format(parseISO(day), "EEE MMM d")
    if (isToday) aria += ", today"
    if (manual) aria += ", blocked by hand"
    else if (info.free) aria += both ? ", both free" : ", free"
    if (info.clash > 1) aria += `, ${info.clash} stays`
    if (info.picked) aria += info.pickedBlocked ? ", selected to unblock" : ", selected to block"
    return (
        <button
            type="button"
            onClick={() => onPick(day)}
            disabled={!pickable}
            aria-label={aria}
            aria-pressed={blockMode && info.pickable ? info.picked : undefined}
            className={`relative min-w-0 rounded-xl sm:rounded-[14px] text-left text-foreground ${pickable ? "cursor-pointer hover:brightness-[0.97]" : "cursor-default"}`}
            style={{ background, border }}
        >
            {isToday ? (
                <span className="absolute top-1.5 left-1 sm:left-2 w-7 h-7 rounded-full bg-[#B8473F] text-white text-sm font-bold flex items-center justify-center">
                    {Number(day.slice(8))}
                </span>
            ) : (
                <span className={`absolute top-2.5 left-2 sm:left-3 text-sm sm:text-base font-semibold ${past ? `text-[#6A6A6A] ${info.taken ? "line-through" : ""}` : ""}`}>{Number(day.slice(8))}</span>
            )}
            {manual && <Lock aria-hidden="true" className="absolute top-3 right-2 sm:right-auto sm:left-10 h-3 w-3 text-[#484848]" strokeWidth={2.6} />}
            {info.clash > 1 && (
                <span className="hidden sm:block absolute top-3 right-2.5 text-[11px] font-bold text-[#A1261A]">{info.clash} stays</span>
            )}
            {/* A free night: a green dot in the top corner, the same on phones and desktop.
                The corner is never a lock's or a clash's (a free night has neither), and bars stay below it. */}
            {info.free && <span aria-hidden="true" data-free="" className="absolute top-3.5 right-2.5 sm:right-3 w-2 h-2 rounded-full" style={{ background: FREE }} />}
            {note && <span className="hidden sm:block absolute bottom-2 left-3 right-1 truncate text-xs font-bold text-foreground">{note}</span>}
        </button>
    )
}

function StayBar({
    bar,
    tight,
    both,
    shortName,
    selected,
    warn,
    look,
    faded,
    onPick,
}: {
    bar: WeekBar
    tight: boolean
    both: boolean
    shortName: (house: string) => string
    selected: boolean
    warn: boolean
    look: boolean
    faded: boolean
    onPick: (stay: CalendarStay) => void
}) {
    const { stay } = bar
    const pending = stay.kind === "website" && stay.status === "pending"
    const color = stay.kind === "closed" ? CLOSED : colorOf(stay.house)
    const h = tight ? 24 : 36
    const top = tight ? 36 + bar.slot * 28 : 40
    const r = `${h / 2}px`
    const name = `${both ? `${shortName(stay.house)} · ` : ""}${stayLabel(stay)}${bar.continuesTo ? ` → ${label(bar.continuesTo)}` : ""}`
    const aria = `${shortName(stay.house) ? `House ${shortName(stay.house)}: ` : ""}${stayLabel(stay)}, ${label(stay.checkIn)} to ${label(stay.checkOut)}${stay.linkedEvent ? ", merged with an Airbnb reservation" : ""}${warn ? ", overlaps another stay" : ""}${look ? ", closed on Airbnb but not recorded here" : ""}`
    return (
        <button
            type="button"
            onClick={() => onPick(stay)}
            aria-label={aria}
            aria-pressed={selected}
            tabIndex={faded ? -1 : undefined}
            className="absolute flex items-center gap-1.5 sm:gap-[7px] pl-[3px] pr-2 sm:pr-2.5 overflow-hidden whitespace-nowrap font-semibold transition-opacity"
            style={{
                top,
                height: h,
                left: `${(bar.left / 7) * 100}%`,
                width: `${(bar.width / 7) * 100}%`,
                borderRadius: `${bar.roundLeft ? r : "0"} ${bar.roundRight ? r : "0"} ${bar.roundRight ? r : "0"} ${bar.roundLeft ? r : "0"}`,
                background: pending ? "#FFFFFF" : color,
                color: pending ? color : "#FFFFFF",
                border: `2px ${pending ? "dashed" : "solid"} ${color}`,
                boxShadow: selected ? "0 0 0 3px #FFFFFF, 0 0 0 5px #B8473F" : look ? `0 0 0 2px #FFFFFF, 0 0 0 4px ${LOOK}` : "none",
                opacity: faded ? 0.3 : 1,
                pointerEvents: faded ? "none" : "auto",
                fontSize: tight ? 12 : 13,
            }}
        >
            <span
                className="shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold"
                style={{ width: tight ? 18 : 26, height: tight ? 18 : 26, background: pending ? color : "#FFFFFF", color: pending ? "#FFFFFF" : color }}
            >
                {stay.kind === "website" ? (stay.guestName ?? "?").trim().charAt(0).toUpperCase() : <Home aria-hidden="true" className="h-3 w-3" strokeWidth={2.8} />}
            </span>
            <span className="min-w-0 truncate">{name}</span>
            {stay.linkedEvent && <Home aria-hidden="true" className="shrink-0 h-3 w-3" strokeWidth={2.8} />}
            {warn && (
                <span aria-hidden="true" className="shrink-0 ml-auto w-[18px] h-[18px] rounded-full bg-[#C13515] text-white text-xs font-extrabold flex items-center justify-center">
                    !
                </span>
            )}
        </button>
    )
}
