"use client"

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { X } from "lucide-react"
import { nextFocusIndex } from "@/components/admin-modal"

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The backdrop behind the sheet: clear while it comes and goes, black at 40% once open. */
export const BACKDROP_CLEAR = "rgba(0, 0, 0, 0)"
export const BACKDROP_DIM = "rgba(0, 0, 0, 0.4)"

/** True on phone-width screens (below Tailwind's md), where a side panel becomes a bottom sheet. */
export const NARROW_QUERY = "(max-width: 767px)"
export function useNarrow(): boolean {
    return useSyncExternalStore(
        (change) => {
            const mq = window.matchMedia(NARROW_QUERY)
            mq.addEventListener("change", change)
            return () => mq.removeEventListener("change", change)
        },
        () => window.matchMedia(NARROW_QUERY).matches,
        () => false
    )
}

/**
 * A panel that slides up from the bottom of a phone screen. Like AdminModal:
 * Escape and a tap outside close it, Tab stays inside, the page behind
 * doesn't scroll, and focus goes back where it was on close.
 */
export function AdminSheet({
    open,
    onClose,
    label,
    title,
    children,
}: {
    open: boolean
    onClose: () => void
    label: string
    /** A heading under the handle, beside the close button, that stays put while the sheet scrolls */
    title?: ReactNode
    children: ReactNode
}) {
    const sheet = useRef<HTMLDivElement>(null)
    const closeRef = useRef(onClose)
    closeRef.current = onClose
    const still = useReducedMotion()

    useEffect(() => {
        if (!open) return
        const opener = document.activeElement as HTMLElement | null
        const { overflow } = document.body.style
        document.body.style.overflow = "hidden"
        sheet.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault()
                closeRef.current()
                return
            }
            if (e.key !== "Tab" || !sheet.current) return
            const items = Array.from(sheet.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
            const at = items.indexOf(document.activeElement as HTMLElement)
            const next = nextFocusIndex(items.length, at, e.shiftKey)
            if (next < 0) return
            e.preventDefault()
            items[next].focus()
        }
        document.addEventListener("keydown", onKey)
        return () => {
            document.removeEventListener("keydown", onKey)
            document.body.style.overflow = overflow
            opener?.focus?.()
        }
    }, [open])

    return (
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-50 flex flex-col justify-end">
                    <motion.button
                        type="button"
                        tabIndex={-1}
                        aria-hidden="true"
                        onClick={onClose}
                        className="absolute inset-0 cursor-default"
                        // Fade the colour, not opacity: Motion hands opacity to the browser's
                        // own animation engine, and on iPhone Safari the hand-back at the end
                        // of the fade shows one wrong frame (the dim winks off, or back on).
                        // A colour fade runs frame by frame in script, like the sheet's slide.
                        initial={{ backgroundColor: BACKDROP_CLEAR }}
                        animate={{ backgroundColor: BACKDROP_DIM }}
                        exit={{ backgroundColor: BACKDROP_CLEAR }}
                        transition={{ duration: still ? 0 : 0.2 }}
                    />
                    <motion.div
                        ref={sheet}
                        role="dialog"
                        aria-modal="true"
                        aria-label={label}
                        className="relative rounded-t-[28px] bg-card shadow-[0_-12px_40px_rgba(0,0,0,0.2)] max-h-[88dvh] overflow-y-auto overscroll-contain px-4 pb-[max(20px,env(safe-area-inset-bottom))]"
                        initial={{ y: still ? 0 : "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: still ? 0 : "100%" }}
                        transition={still ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 40 }}
                    >
                        <div className="sticky top-0 z-10 -mx-4 px-4 pt-2.5 pb-1 bg-card flex flex-col items-center">
                            <span aria-hidden="true" className="w-10 h-[5px] rounded-full bg-[#D6D6D4]" />
                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="Close"
                                className="absolute right-3 top-2 w-11 h-11 rounded-full bg-[#F7F7F7] flex items-center justify-center text-foreground hover:bg-[#EBEBEB]"
                            >
                                <X className="h-4 w-4" />
                            </button>
                            {title && <h2 className="w-full px-12 pt-3 pb-2.5 text-base font-bold text-foreground text-center truncate">{title}</h2>}
                        </div>
                        {children}
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    )
}
