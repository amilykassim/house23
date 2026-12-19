"use client"

import { useEffect, useRef, type ReactNode } from "react"
import { X } from "lucide-react"

// A back-office modal: dims the page, closes with the X at top left, Escape,
// or a click outside it, keeps Tab inside, and gives focus back to whatever
// opened it.

/** Where Tab (or Shift+Tab) goes from `current` among `count` focusable things, wrapping round. -1 = none focused yet. */
export function nextFocusIndex(count: number, current: number, back: boolean): number {
    if (count <= 0) return -1
    if (current < 0) return back ? count - 1 : 0
    return back ? (current - 1 + count) % count : (current + 1) % count
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function AdminModal({
    open,
    onClose,
    labelledBy,
    title,
    children,
    footer,
    width = "max-w-[560px]",
}: {
    open: boolean
    onClose: () => void
    /** Id for the title element */
    labelledBy: string
    title: ReactNode
    children: ReactNode
    footer?: ReactNode
    width?: string
}) {
    const dialog = useRef<HTMLDivElement>(null)
    const closeRef = useRef(onClose)
    closeRef.current = onClose

    useEffect(() => {
        if (!open) return
        const opener = document.activeElement as HTMLElement | null
        const { overflow } = document.body.style
        document.body.style.overflow = "hidden"
        dialog.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault()
                closeRef.current()
                return
            }
            if (e.key !== "Tab" || !dialog.current) return
            const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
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

    if (!open) return null
    return (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-6 bg-black/50 overflow-y-auto">
            {/* A click outside the dialog closes it; keyboard users have Escape and the X */}
            <button type="button" tabIndex={-1} aria-hidden="true" onClick={onClose} className="fixed inset-0 cursor-default" />
            <div
                ref={dialog}
                role="dialog"
                aria-modal="true"
                aria-labelledby={labelledBy}
                className={`relative w-full ${width} my-auto rounded-3xl bg-card shadow-[0_24px_64px_rgba(0,0,0,0.28)] flex flex-col max-h-[calc(100dvh-24px)] sm:max-h-[calc(100dvh-48px)]`}
            >
                <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-[#EBEBEB]">
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close"
                        className="shrink-0 w-11 h-11 rounded-full bg-[#F7F7F7] flex items-center justify-center text-foreground hover:bg-[#EBEBEB]"
                    >
                        <X className="h-4 w-4" />
                    </button>
                    <h2 id={labelledBy} className="min-w-0 flex-1 text-base font-bold text-foreground text-center pr-11 truncate">
                        {title}
                    </h2>
                </div>
                <div className="overflow-y-auto">{children}</div>
                {footer && <div className="px-5 sm:px-6 pt-3.5 pb-5 border-t border-[#EBEBEB] flex justify-end gap-2">{footer}</div>}
            </div>
        </div>
    )
}
