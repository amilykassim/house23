"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { usePathname, useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Bell, CalendarPlus, CloudOff, LogIn, LogOut, Receipt, TriangleAlert } from "lucide-react"
import { AdminSheet, useNarrow } from "@/components/admin-sheet"
import { ago, CALENDAR_TARGET_EVENT, type AdminNotification, type NotificationKind } from "@/lib/notifications"

// The bell in the back office header: a dropdown on a computer, a bottom sheet
// on a phone. It reads /api/notifications when a page opens, when the tab comes
// back into view and when the bell is opened. No timer: an open admin tab must
// not keep the database awake.

const ICONS: Record<NotificationKind, typeof Bell> = {
    "booking-request": CalendarPlus,
    "airbnb-clash": TriangleAlert,
    "feed-silent": CloudOff,
    "check-in": LogIn,
    "check-out": LogOut,
    expense: Receipt,
}

/** "3", or "9+" past nine */
export const badgeText = (unread: number) => (unread > 9 ? "9+" : String(unread))

export function NotificationBell() {
    const pathname = usePathname()
    const router = useRouter()
    const narrow = useNarrow()
    const still = useReducedMotion()
    const [items, setItems] = useState<AdminNotification[]>([])
    const [unread, setUnread] = useState(0)
    const [loaded, setLoaded] = useState(false)
    const [open, setOpen] = useState(false)
    const wrap = useRef<HTMLDivElement>(null)
    const button = useRef<HTMLButtonElement>(null)
    const [mounted, setMounted] = useState(false)
    useEffect(() => setMounted(true), [])

    const load = useCallback(async () => {
        try {
            const res = await fetch("/api/notifications", { cache: "no-store" })
            if (!res.ok) return
            const data = await res.json()
            setItems(Array.isArray(data.notifications) ? data.notifications : [])
            setUnread(Number(data.unread) || 0)
            setLoaded(true)
        } catch {
            // Offline or signed out: keep what is shown
        }
    }, [])

    // Each page opened, and the tab coming back into view
    useEffect(() => {
        void load()
    }, [pathname, load])
    useEffect(() => {
        const onVisible = () => document.visibilityState === "visible" && void load()
        document.addEventListener("visibilitychange", onVisible)
        return () => document.removeEventListener("visibilitychange", onVisible)
    }, [load])

    // Computer: a click outside or Escape closes the dropdown (the phone sheet does its own)
    useEffect(() => {
        if (!open || narrow) return
        const onDown = (e: MouseEvent) => {
            if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return
            setOpen(false)
            button.current?.focus()
        }
        document.addEventListener("mousedown", onDown)
        document.addEventListener("keydown", onKey)
        return () => {
            document.removeEventListener("mousedown", onDown)
            document.removeEventListener("keydown", onKey)
        }
    }, [open, narrow])

    const markRead = (ids: number[] | "all") => {
        const hit = (n: AdminNotification) => ids === "all" || ids.includes(n.id)
        // "all" also covers unread ones past the newest few that are listed
        setUnread((u) => (ids === "all" ? 0 : Math.max(0, u - items.filter((n) => !n.read && hit(n)).length)))
        setItems((prev) => prev.map((n) => (hit(n) ? { ...n, read: true } : n)))
        void fetch("/api/notifications", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(ids === "all" ? { all: true } : { ids }),
            keepalive: true,
        }).catch(() => {})
    }

    const openItem = (n: AdminNotification) => {
        if (!n.read) markRead([n.id])
        setOpen(false)
        if (!n.href) return
        router.push(n.href)
        // Already on that page: Next keeps it mounted, so tell it where to go
        const url = new URL(n.href, window.location.origin)
        if (url.pathname === pathname) window.dispatchEvent(new CustomEvent(CALENDAR_TARGET_EVENT, { detail: url.search }))
    }

    const toggle = () => {
        if (!open) void load()
        setOpen((o) => !o)
    }

    const list = <NotificationList items={items} loaded={loaded} unread={unread} big={narrow} onOpen={openItem} onReadAll={() => markRead("all")} />

    return (
        <div ref={wrap} className="relative shrink-0">
            <button
                ref={button}
                type="button"
                onClick={toggle}
                aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
                aria-expanded={open}
                aria-haspopup="dialog"
                className={`relative w-11 h-11 rounded-full flex items-center justify-center text-foreground transition-colors ${open ? "bg-[#EBEBEB]" : "hover:bg-[#F7F7F7]"}`}
            >
                <Bell className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                {unread > 0 && (
                    <span
                        aria-hidden="true"
                        className="absolute top-1 right-0.5 min-w-[18px] h-[18px] px-[5px] box-border rounded-full bg-[#E31C25] text-white text-[11px] font-bold leading-none flex items-center justify-center border-2 border-background"
                    >
                        {badgeText(unread)}
                    </span>
                )}
            </button>

            {narrow ? (
                // To the page itself: the header's blur would hold a fixed sheet inside the header
                mounted &&
                createPortal(
                    <AdminSheet open={open} onClose={() => setOpen(false)} label="Notifications" title="Notifications">
                        {list}
                    </AdminSheet>,
                    document.body
                )
            ) : (
                <AnimatePresence>
                    {open && (
                        <motion.div
                            role="dialog"
                            aria-label="Notifications"
                            initial={still ? false : { opacity: 0, y: -6, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6, scale: 0.98 }}
                            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
                            style={{ transformOrigin: "top right" }}
                            className="absolute right-0 top-[calc(100%+10px)] w-[400px] max-h-[min(600px,calc(100dvh-96px))] overflow-y-auto overscroll-contain rounded-[20px] border border-[#EBEBEB] bg-card shadow-[0_16px_48px_rgba(0,0,0,0.14)] z-50"
                        >
                            <div className="flex items-center justify-between px-5 pt-4 pb-2">
                                <h2 className="text-lg font-bold">Notifications</h2>
                            </div>
                            {list}
                        </motion.div>
                    )}
                </AnimatePresence>
            )}
        </div>
    )
}

function NotificationList({
    items,
    loaded,
    unread,
    big,
    onOpen,
    onReadAll,
}: {
    items: AdminNotification[]
    loaded: boolean
    unread: number
    /** Phones: larger type and rows, full width in the sheet */
    big: boolean
    onOpen: (n: AdminNotification) => void
    onReadAll: () => void
}) {
    const now = Date.now()
    const fresh = items.filter((n) => !n.read)
    const earlier = items.filter((n) => n.read)
    const pad = big ? "px-1" : "px-5"

    if (!loaded) return <p className={`${pad} py-6 text-sm text-muted-foreground`}>Loading…</p>
    if (items.length === 0) return <p className={`${pad} pt-2 pb-8 text-[15px] text-muted-foreground`}>You&apos;re all caught up.</p>

    const row = (n: AdminNotification) => {
        const Icon = ICONS[n.kind] ?? Bell
        const warn = n.kind === "airbnb-clash"
        return (
            <li key={n.id}>
                <button
                    type="button"
                    onClick={() => onOpen(n)}
                    className={`w-full text-left flex gap-3 ${big ? "px-3 py-3.5 rounded-2xl" : "px-5 py-3"} transition-colors ${n.read ? "hover:bg-[#F7F7F7]" : "bg-[#FAFAFA] hover:bg-[#F2F2F2]"}`}
                >
                    <span className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${warn ? "bg-[#FDECEA] text-[#C13515]" : "bg-[#F2F2F2] text-foreground"}`}>
                        <Icon className="w-[18px] h-[18px]" strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                        <span className={`${big ? "text-[15px]" : "text-sm"} ${n.read ? "font-semibold" : "font-bold"} text-foreground leading-snug`}>{n.title}</span>
                        {n.body && <span className={`${big ? "text-sm" : "text-[13px]"} text-muted-foreground leading-snug`}>{n.body}</span>}
                        {n.kind === "booking-request" && !n.read && (
                            <span className="mt-2 self-start h-9 px-4 rounded-[10px] bg-[#222222] text-white text-[13px] font-semibold flex items-center">Review booking</span>
                        )}
                    </span>
                    <span className="shrink-0 flex flex-col items-end gap-2 pt-0.5">
                        <span className="text-xs text-muted-foreground whitespace-nowrap">{ago(n.createdAt, now)}</span>
                        {!n.read && <span className="w-2 h-2 rounded-full bg-[#222222]" aria-label="Unread" />}
                    </span>
                </button>
            </li>
        )
    }

    return (
        <div className={big ? "pb-2" : "pb-3"}>
            {fresh.length > 0 && (
                <>
                    <div className={`${pad} flex items-center justify-between pt-1 pb-1.5`}>
                        <span className="text-xs font-semibold text-muted-foreground">New · {unread}</span>
                        <button type="button" onClick={onReadAll} className="min-h-11 -my-3 text-[13px] font-semibold text-foreground underline underline-offset-4">
                            Mark all read
                        </button>
                    </div>
                    <ul className="flex flex-col gap-px">{fresh.map(row)}</ul>
                </>
            )}
            {earlier.length > 0 && (
                <>
                    <div className={`${pad} pt-4 pb-1.5 text-xs font-semibold text-muted-foreground ${fresh.length > 0 ? "border-t border-[#EBEBEB] mt-2" : ""}`}>Earlier</div>
                    <ul className="flex flex-col gap-px">{earlier.map(row)}</ul>
                </>
            )}
        </div>
    )
}
