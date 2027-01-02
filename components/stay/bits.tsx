"use client"

// Small pieces the house page and its booking sheet share.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { Check, ChevronLeft, ChevronRight, CircleAlert, Minus, Plus, X } from "lucide-react"
import { checkoutOnlyDay } from "@/lib/date-ranges"
import { longDay, monthOf, stayClashes, type StayDates } from "@/lib/guest-stay"
import { calm } from "./fly"
import s from "./stay.module.css"

const DIGITS = "0123456789"

/** A figure whose digits roll to the new ones, each in its own column. */
export function Roll({ children, className = "" }: { children: string; className?: string }) {
    return (
        <span className={`${s.odo} ${className}`}>
            <span className="sr-only">{children}</span>
            {[...children].map((c, i) =>
                DIGITS.includes(c) ? (
                    <span key={children.length - i} className={s.wheel} aria-hidden="true">
                        <i style={{ transform: `translateY(${-Number(c) * 1.3}em)` }}>
                            {[...DIGITS].map((d) => (
                                <span key={d}>{d}</span>
                            ))}
                        </i>
                    </span>
                ) : (
                    <span key={children.length - i} aria-hidden="true">
                        {c}
                    </span>
                )
            )}
        </span>
    )
}

/** A button's words: the old ones roll up and away, the new ones in from below. */
export function Words({ children }: { children: string }) {
    return (
        <MotionConfig reducedMotion="user">
            <span className={s.words}>
                <AnimatePresence initial={false} mode="popLayout">
                    <motion.span
                        key={children}
                        initial={{ y: "110%", opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: "-110%", opacity: 0 }}
                        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                    >
                        {children}
                    </motion.span>
                </AnimatePresence>
            </span>
        </MotionConfig>
    )
}

export interface Said {
    text: string
    good?: boolean
}
/** One short message at a time, gone by itself. */
export function useSaid(): [Said | null, (text: string, good?: boolean) => void] {
    const [said, setSaid] = useState<Said | null>(null)
    useEffect(() => {
        if (!said) return
        const t = setTimeout(() => setSaid(null), 2800)
        return () => clearTimeout(t)
    }, [said])
    return [said, (text, good) => setSaid({ text, good })]
}
export function Toast({ said }: { said: Said | null }) {
    return (
        <div role="status">
            {said && (
                <div className={s.toast}>
                    <span className={said.good ? s.good : s.bad}>{said.good ? <Check size={16} /> : <CircleAlert size={18} />}</span>
                    {said.text}
                </div>
            )}
        </div>
    )
}

export function GuestStepper({ guests, max, onChange }: { guests: number; max: number; onChange: (n: number) => void }) {
    return (
        <div className={s.guestRow}>
            <div>
                <b>Guests</b>
                <p>Up to {max}</p>
            </div>
            <div className={s.stepper}>
                <button type="button" onClick={() => onChange(guests - 1)} disabled={guests <= 1} aria-label="One guest fewer">
                    <Minus size={18} />
                </button>
                <b aria-live="polite">
                    <Roll>{String(guests)}</Roll>
                </b>
                <button type="button" onClick={() => onChange(guests + 1)} disabled={guests >= max} aria-label="One guest more">
                    <Plus size={18} />
                </button>
            </div>
        </div>
    )
}

/** One month at a time. Every day from today on can be tapped; `onDay` decides what the tap does (lib/guest-stay.ts). */
export function StayCalendar({ dates, taken, today, onDay }: { dates: StayDates; taken: ReadonlySet<string>; today: string; onDay: (day: string) => void }) {
    const [y, m] = today.split("-").map(Number)
    const [at, setAt] = useState(() => {
        if (!dates.from) return 0
        const [fy, fm] = dates.from.split("-").map(Number)
        return Math.max(0, (fy - y) * 12 + fm - m)
    })
    const [dir, setDir] = useState(0)
    const go = (by: number) => {
        setDir(by)
        setAt((n) => Math.max(0, n + by))
    }
    const month = monthOf(y, m - 1 + at)
    const { from, to } = dates
    const clash = stayClashes(dates, taken)
    // while the checkout is being picked, the first taken night is a morning to leave on
    const leaveOn = from && !to ? checkoutOnlyDay(from, taken) : null

    return (
        <div className={s.cal}>
            <div className={s.calNav}>
                <button type="button" onClick={() => go(-1)} disabled={at === 0} aria-label="Month before">
                    <ChevronLeft size={20} />
                </button>
                <button type="button" onClick={() => go(1)} aria-label="Next month">
                    <ChevronRight size={20} />
                </button>
            </div>
            <div key={at} className={dir > 0 ? s.fromRight : dir < 0 ? s.fromLeft : undefined}>
                <h4 aria-live="polite">{month.title}</h4>
                <div className={s.week} aria-hidden="true">
                    {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
                        <span key={d}>{d}</span>
                    ))}
                </div>
                <div className={s.grid}>
                    {Array.from({ length: month.lead }, (_, i) => (
                        <i key={i} />
                    ))}
                    {month.days.map((day) => {
                        const past = day < today
                        const booked = !past && taken.has(day) && day !== leaveOn
                        const on = day === from || day === to
                        const names = [
                            on && s.on,
                            booked && s.booked,
                            to && day === from && s.first,
                            day === to && s.last,
                            from && to && day > from && day < to && s.inside,
                            clash && from && to && day >= from && day <= to && s.clash,
                        ]
                        return (
                            <button
                                key={day}
                                type="button"
                                data-day={day}
                                disabled={past}
                                aria-pressed={on}
                                aria-label={`${longDay(day)}${booked ? ", booked" : day === from ? ", check-in" : day === to ? ", checkout" : ""}`}
                                className={names.filter(Boolean).join(" ")}
                                onClick={() => onDay(day)}
                            >
                                <span>{Number(day.slice(8))}</span>
                            </button>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}

const EASE = "cubic-bezier(.22,1,.36,1)"

/**
 * A sheet from the foot of the screen (on a laptop, a window in its middle).
 * It can be pulled down by its head. A real <dialog>, so what is behind it
 * can't be reached and Escape closes it.
 */
export function Sheet({
    label,
    head,
    foot,
    tall,
    className = "",
    closeRef,
    onAskClose,
    onClosed,
    children,
}: {
    label: string
    /** stands in place of the plain title */
    head?: React.ReactNode
    foot?: React.ReactNode
    tall?: boolean
    className?: string
    /** filled in with what sends the sheet away */
    closeRef?: React.RefObject<(() => void) | null>
    /** asked to close by the guest; without it, it just closes */
    onAskClose?: () => void
    onClosed: () => void
    children: React.ReactNode
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    const panel = useRef<HTMLDivElement>(null)
    const scrim = useRef<HTMLDivElement>(null)
    const gone = useRef(false)
    const pull = useRef<{ y: number; at: number; by: number } | null>(null)

    // before the parent's layout effects: they measure what is in it
    useLayoutEffect(() => {
        const d = dialog.current!
        if (!d.open) d.showModal()
        panel.current!.focus({ preventScroll: true })
        return () => d.close()
    }, [])

    const close = () => {
        if (gone.current) return
        gone.current = true
        const up = panel.current!
        const y = new DOMMatrix(getComputedStyle(up).transform).m42
        if (calm()) return onClosed()
        scrim.current!.animate([{ opacity: scrim.current!.style.opacity || 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" })
        up.animate([{ transform: `translateY(${y}px)` }, { transform: "translateY(105dvh)" }], { duration: 380, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" }).onfinish = onClosed
    }
    useEffect(() => {
        if (closeRef) closeRef.current = close
    })
    const ask = () => (onAskClose ?? close)()

    const grip = {
        onPointerDown: (e: React.PointerEvent) => {
            if ((e.target as Element).closest("button")) return
            pull.current = { y: e.clientY, at: e.timeStamp, by: 0 }
            e.currentTarget.setPointerCapture(e.pointerId)
        },
        onPointerMove: (e: React.PointerEvent) => {
            const p = pull.current
            if (!p) return
            p.by = Math.max(0, e.clientY - p.y)
            panel.current!.style.transform = `translateY(${p.by}px)`
            scrim.current!.style.opacity = String(1 - p.by / panel.current!.offsetHeight)
        },
        onPointerUp: (e: React.PointerEvent) => letGo(e.timeStamp),
        onPointerCancel: () => letGo(null),
    }
    const letGo = (at: number | null) => {
        const p = pull.current
        pull.current = null
        if (!p?.by) return
        if (at !== null && (p.by > 110 || (p.by > 20 && p.by / (at - p.at) > 0.6))) return ask()
        const up = panel.current!
        up.style.transform = scrim.current!.style.opacity = ""
        if (!calm()) up.animate([{ transform: `translateY(${p.by}px)` }, { transform: "none" }], { duration: 420, easing: EASE })
    }

    return (
        <dialog
            ref={dialog}
            className={`${s.layer} ${className}`}
            aria-label={label}
            onCancel={(e) => {
                e.preventDefault()
                e.stopPropagation()
                ask()
            }}
        >
            <div ref={scrim} className={s.scrim} onClick={ask} />
            <div ref={panel} tabIndex={-1} className={tall ? `${s.up} ${s.tall}` : s.up}>
                <div className={s.grab} {...grip}>
                    <i />
                </div>
                <header {...grip}>
                    {head ?? <h2>{label}</h2>}
                    <button type="button" className={s.icon} onClick={ask} aria-label="Close">
                        <X size={22} />
                    </button>
                </header>
                <div className={s.upBody}>{children}</div>
                {foot && <footer>{foot}</footer>}
            </div>
        </dialog>
    )
}
