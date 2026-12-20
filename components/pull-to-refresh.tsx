"use client"

import { useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

// Pull down at the top of a page on a touch screen to read its data again.
// The page stays put; a round badge follows the finger, turns as it is pulled,
// and spins while the page reloads its data. Nothing happens with a modal or
// sheet open (they lock the page's scroll), or when the page isn't at the top.

/** How far the finger must pull (after damping) for a release to refresh, in px */
export const PULL_TRIGGER = 64
/** The furthest the badge travels, in px */
export const PULL_MAX = 110
/** Where the badge waits while the refresh runs, in px */
export const PULL_HOLD = 56

/** The badge's travel for a finger moved `dy` px down: half the finger's distance, eased off near the end */
export function pullDistance(dy: number): number {
    if (dy <= 0) return 0
    const half = dy * 0.5
    return half <= PULL_TRIGGER ? half : Math.min(PULL_MAX, PULL_TRIGGER + (half - PULL_TRIGGER) * 0.35)
}

/** Does letting go at this distance refresh? */
export const releaseRefreshes = (pull: number) => pull >= PULL_TRIGGER

/** Can a pull start now? Only at the very top, with nothing locking the page */
export function canStartPull(scrollY: number, bodyOverflow: string, refreshing: boolean): boolean {
    return !refreshing && scrollY <= 0 && bodyOverflow !== "hidden"
}

export function usePullToRefresh(onRefresh: () => Promise<unknown>) {
    const [pull, setPull] = useState(0)
    const [refreshing, setRefreshing] = useState(false)
    const refreshRef = useRef(onRefresh)
    refreshRef.current = onRefresh
    const busy = useRef(false)

    useEffect(() => {
        let startY: number | null = null
        let startX = 0
        let current = 0
        const set = (n: number) => {
            current = n
            setPull(n)
        }
        const onStart = (e: TouchEvent) => {
            startY = e.touches.length === 1 && canStartPull(window.scrollY, document.body.style.overflow, busy.current) ? e.touches[0].clientY : null
            startX = e.touches[0]?.clientX ?? 0
        }
        const onMove = (e: TouchEvent) => {
            if (startY === null) return
            const dy = e.touches[0].clientY - startY
            const dx = e.touches[0].clientX - startX
            // Scrolling up, a sideways swipe, or the page moved off the top: this isn't a pull
            if (dy <= 0 || window.scrollY > 0 || (current === 0 && Math.abs(dx) > dy)) {
                startY = null
                set(0)
                return
            }
            // Keep the browser's own overscroll (and its pull-to-reload) out of it
            if (e.cancelable) e.preventDefault()
            set(pullDistance(dy))
        }
        const onEnd = () => {
            if (startY === null) return
            startY = null
            if (!releaseRefreshes(current)) {
                set(0)
                return
            }
            busy.current = true
            setRefreshing(true)
            set(PULL_HOLD)
            Promise.resolve()
                .then(() => refreshRef.current())
                .catch(() => {})
                .finally(() => {
                    busy.current = false
                    setRefreshing(false)
                    set(0)
                })
        }
        window.addEventListener("touchstart", onStart, { passive: true })
        window.addEventListener("touchmove", onMove, { passive: false })
        window.addEventListener("touchend", onEnd)
        window.addEventListener("touchcancel", onEnd)
        return () => {
            window.removeEventListener("touchstart", onStart)
            window.removeEventListener("touchmove", onMove)
            window.removeEventListener("touchend", onEnd)
            window.removeEventListener("touchcancel", onEnd)
        }
    }, [])

    return { pull, refreshing }
}

/** The badge under the top bar that follows the pull */
export function PullIndicator({ pull, refreshing }: { pull: number; refreshing: boolean }) {
    const ready = releaseRefreshes(pull)
    const shown = pull > 0 || refreshing
    return (
        <div
            aria-hidden={!refreshing}
            role={refreshing ? "status" : undefined}
            className="fixed left-1/2 top-[64px] z-40 pointer-events-none"
            style={{
                transform: `translate(-50%, ${pull - 44}px)`,
                opacity: shown ? Math.min(1, pull / 40) : 0,
                // Following the finger: no easing. Letting go: glide back
                transition: pull === 0 || pull === PULL_HOLD ? "transform 220ms ease-out, opacity 220ms ease-out" : "none",
            }}
        >
            <span className="w-10 h-10 rounded-full bg-card shadow-[0_4px_14px_rgba(0,0,0,0.18)] flex items-center justify-center">
                <RefreshCw
                    className={`h-[18px] w-[18px] ${ready || refreshing ? "text-foreground" : "text-muted-foreground"} ${refreshing ? "animate-spin" : ""}`}
                    style={refreshing ? undefined : { transform: `rotate(${(pull / PULL_TRIGGER) * 270}deg)` }}
                    strokeWidth={2.4}
                />
            </span>
            {refreshing && <span className="sr-only">Refreshing</span>}
        </div>
    )
}
