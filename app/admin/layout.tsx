"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import localFont from "next/font/local"
import { motion } from "motion/react"
import { preventIOSAutoZoom } from "@/lib/ios-zoom"
import { SyncOnAirbnbSheet } from "@/components/airbnb-sync"
import { NotificationBell } from "@/components/admin-notifications"
import { AdminSheet } from "@/components/admin-sheet"

// The back office uses its own face; overriding --font-sans re-points every
// font utility inside the admin shell. The file is self-hosted so the build
// never depends on reaching Google Fonts.
const jakarta = localFont({
    src: "../fonts/PlusJakartaSans-VF.woff2",
    weight: "400 700",
    variable: "--font-sans",
    display: "swap",
})

// The Calendar is the back office's home: first here, and where the logo and login go.
// Bookings are added on it (Add booking was folded in).
// icon: one stroke path on a 24px grid, so the phone bar can draw it in (see NavIcon)
const navItems: { href: string; label: string; exact: boolean; icon: string }[] = [
    { href: "/admin/calendar", label: "Calendar", exact: false, icon: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" },
    { href: "/admin/insights", label: "Insights", exact: false, icon: "M4 20h16M7 16v-5M12 16V6M17 16V9" },
    { href: "/admin/expenses", label: "Expenses", exact: false, icon: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" },
    { href: "/admin", label: "Dashboard", exact: true, icon: "M5.5 19a8.5 8.5 0 1 1 13 0M12 13.5l3-3.5M8 19h8" }, // a gauge
    { href: "/admin/bookings", label: "Bookings", exact: false, icon: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" },
    { href: "/admin/listing", label: "Listing", exact: false, icon: "M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-6h4v6" },
    { href: "/admin/emails", label: "Emails", exact: false, icon: "M4 6h16v12H4zM4 7l8 6 8-6" },
]
const MORE_ICON = "M5 12h.01M12 12h.01M19 12h.01"
const WEBSITE_ICON = "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"

// The phone bar's open page is red (#E31C25, as the bell's badge), and its icon draws itself in (m-draw in globals.css)
function NavIcon({ d, size = 24, strokeWidth, draw = false }: { d: string; size?: number; strokeWidth: number; draw?: boolean }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={draw ? "m-draw" : undefined}
        >
            {/* pathLength 1: the draw-in runs the same speed whatever the icon's length */}
            <path d={d} pathLength={1} />
        </svg>
    )
}

// Phones: the first four pages sit in the bottom bar; the rest, and the website, open from More
const phoneTabs = navItems.slice(0, 4)
const phoneMore = navItems.slice(4)

const isOpen = (item: { href: string; exact: boolean }, pathname: string) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href)

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname()
    const [scrolled, setScrolled] = useState(false)
    // Phones: the More sheet of the bottom bar
    const [moreOpen, setMoreOpen] = useState(false)
    const onMorePage = phoneMore.some((item) => isOpen(item, pathname))
    const moreActive = moreOpen || onMorePage

    // iPhone: no zooming in when a field is tapped (lib/ios-zoom.ts)
    useEffect(() => preventIOSAutoZoom(document, navigator), [])

    // Opening another page closes the More sheet
    useEffect(() => setMoreOpen(false), [pathname])

    useEffect(() => {
        const handleScroll = () => {
            setScrolled(window.scrollY > 50)
        }
        window.addEventListener("scroll", handleScroll, { passive: true })
        return () => window.removeEventListener("scroll", handleScroll)
    }, [])

    return (
        <div className={`${jakarta.variable} admin-motion font-sans min-h-screen bg-background text-foreground flex flex-col`}>
            {/* The back office as a Home Screen app, which iPhones need for push alerts (React puts these in <head>) */}
            <link rel="manifest" href="/manifest-admin.webmanifest" />
            <meta name="apple-mobile-web-app-capable" content="yes" />
            <meta name="mobile-web-app-capable" content="yes" />
            <meta name="apple-mobile-web-app-title" content="Velstays" />
            {/* Header — matches website header design */}
            <header
                className={`fixed top-0 left-0 right-0 z-50 border-b border-[#EBEBEB] bg-background/90 transition-all duration-300 ${scrolled ? "backdrop-blur-lg" : "backdrop-blur-md"}`}
            >
                <div className="px-4 sm:px-6">
                    <div className="flex h-16 items-center justify-between">
                        {/* Logo */}
                        <Link href="/admin/calendar" className="flex items-center gap-2">
                            <span className="text-[22px] font-bold tracking-[-0.02em] text-foreground">
                                Velstays
                            </span>
                        </Link>

                        {/* Desktop Navigation */}
                        <nav className="hidden md:flex items-center gap-1">
                            {navItems.map((item) => {
                                const isActive = item.exact
                                    ? pathname === item.href
                                    : pathname.startsWith(item.href)
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        aria-current={isActive ? "page" : undefined}
                                        className={`relative px-2.5 lg:px-3.5 py-2.5 rounded-full text-sm whitespace-nowrap transition-colors ${isActive
                                            ? "font-semibold text-foreground"
                                            : "font-medium text-muted-foreground hover:text-foreground"
                                            }`}
                                    >
                                        {/* The grey pill glides to the page you open */}
                                        {isActive && (
                                            <motion.span
                                                layoutId="admin-nav-pill"
                                                className="absolute inset-0 rounded-full bg-muted"
                                                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                                            />
                                        )}
                                        <span className="relative">{item.label}</span>
                                    </Link>
                                )
                            })}
                        </nav>

                        {/* Right actions: the bell on every screen; the website link on wide screens (between md and lg the bell takes its room) */}
                        <div className="relative z-10 shrink-0 flex items-center gap-4">
                            <NotificationBell />
                            <Link
                                href="/"
                                className="hidden lg:inline text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                            >
                                Website
                            </Link>
                        </div>

                    </div>
                </div>
            </header>

            {/* Page content — offset for fixed header, and on phones for the bottom bar */}
            <main className="flex-1 pt-16 pb-[calc(104px+env(safe-area-inset-bottom))] md:pb-0">{children}</main>

            {/* Phones: a floating bottom bar; the open page turns red and its icon draws itself in */}
            <nav
                aria-label="Back office"
                className="md:hidden fixed z-40 left-3.5 right-3.5 bottom-[max(16px,env(safe-area-inset-bottom))] h-[66px] p-1.5 grid grid-cols-5 rounded-full border border-[#EBEBEB] bg-background shadow-[0_10px_30px_rgba(0,0,0,0.10)]"
            >
                {phoneTabs.map((item) => {
                    const active = !moreOpen && isOpen(item, pathname)
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            className={`flex flex-col items-center justify-center gap-[3px] rounded-full ${active ? "text-[#E31C25]" : "text-[#717171]"}`}
                        >
                            <NavIcon d={item.icon} strokeWidth={active ? 2.1 : 1.7} draw={active} />
                            <span className={`text-[10.5px] ${active ? "font-bold" : "font-medium"}`}>{item.label}</span>
                        </Link>
                    )
                })}
                <button
                    type="button"
                    onClick={() => setMoreOpen((open) => !open)}
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    className={`flex flex-col items-center justify-center gap-[3px] rounded-full ${moreActive ? "text-[#E31C25]" : "text-[#717171]"}`}
                >
                    <NavIcon d={MORE_ICON} strokeWidth={3} draw={moreActive} />
                    <span className={`text-[10.5px] ${moreActive ? "font-bold" : "font-medium"}`}>More</span>
                </button>
            </nav>

            {/* The rest of the pages, from More */}
            <AdminSheet open={moreOpen} onClose={() => setMoreOpen(false)} label="More pages" title="More">
                <div className="flex flex-col gap-1 pb-2">
                    {phoneMore.map((item) => {
                        const active = isOpen(item, pathname)
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                aria-current={active ? "page" : undefined}
                                onClick={() => setMoreOpen(false)}
                                className={`flex items-center gap-3.5 h-14 px-3.5 rounded-2xl text-base text-foreground ${active ? "font-bold bg-[#F2F2F2]" : "font-medium"}`}
                            >
                                <NavIcon d={item.icon} size={22} strokeWidth={1.8} />
                                {item.label}
                            </Link>
                        )
                    })}
                    <Link href="/" className="flex items-center gap-3.5 h-14 px-3.5 rounded-2xl text-base font-medium text-foreground">
                        <NavIcon d={WEBSITE_ICON} size={22} strokeWidth={1.8} />
                        Website
                    </Link>
                </div>
            </AdminSheet>
            {/* Pops up after a booking is added, moved or deleted */}
            <SyncOnAirbnbSheet />
        </div>
    )
}
