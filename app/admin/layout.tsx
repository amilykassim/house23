"use client"

import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import localFont from "next/font/local"
import { motion } from "motion/react"
import { preventIOSAutoZoom } from "@/lib/ios-zoom"
import { SyncOnAirbnbSheet } from "@/components/airbnb-sync"
import { NotificationBell } from "@/components/admin-notifications"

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
const navItems = [
    { href: "/admin/calendar", label: "Calendar", exact: false },
    { href: "/admin/insights", label: "Insights", exact: false },
    { href: "/admin/expenses", label: "Expenses", exact: false },
    { href: "/admin", label: "Dashboard", exact: true },
    { href: "/admin/bookings", label: "Bookings", exact: false },
    { href: "/admin/listing", label: "Listing", exact: false },
    { href: "/admin/emails", label: "Emails", exact: false },
]

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname()
    const [scrolled, setScrolled] = useState(false)
    // Phones: the row of page pills, scrolled so the open page is in view
    const phoneNav = useRef<HTMLElement>(null)

    // iPhone: no zooming in when a field is tapped (lib/ios-zoom.ts)
    useEffect(() => preventIOSAutoZoom(document, navigator), [])

    useEffect(() => {
        const row = phoneNav.current
        const active = row?.querySelector<HTMLElement>('[aria-current="page"]')
        if (!row || !active) return
        // Centre it, without scrolling the page itself
        row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2
    }, [pathname])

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
                        {/* Phones: the pages as a row of pills that scrolls sideways, in place of a menu */}
                        <nav
                            ref={phoneNav}
                            aria-label="Back office"
                            className="md:hidden -mx-4 px-4 flex-1 min-w-0 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                        >
                            {navItems.map((item) => {
                                const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href)
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        aria-current={isActive ? "page" : undefined}
                                        className={`relative shrink-0 px-4 py-2.5 rounded-full text-[15px] whitespace-nowrap transition-colors ${isActive ? "font-semibold text-foreground" : "font-medium text-muted-foreground"}`}
                                    >
                                        {isActive && (
                                            <motion.span
                                                layoutId="admin-phone-nav-pill"
                                                className="absolute inset-0 rounded-full bg-muted"
                                                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                                            />
                                        )}
                                        <span className="relative">{item.label}</span>
                                    </Link>
                                )
                            })}
                            <Link href="/" className="shrink-0 px-4 py-2.5 rounded-full text-[15px] font-medium whitespace-nowrap text-muted-foreground">
                                Website
                            </Link>
                        </nav>

                        {/* Logo */}
                        <Link href="/admin/calendar" className="hidden md:flex items-center gap-2">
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

                        {/* Right actions: the bell on every screen (on a phone it covers the end of the
                            pill row's padding, so it gets the header's own white); the website link on wide screens (between md and lg the bell takes its room) */}
                        <div className="relative z-10 shrink-0 flex items-center gap-4 pl-2 md:pl-0 bg-background md:bg-transparent">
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

            {/* Page content — offset for fixed header */}
            <main className="flex-1 pt-16">{children}</main>
            {/* Pops up after a booking is added, moved or deleted */}
            <SyncOnAirbnbSheet />
        </div>
    )
}
