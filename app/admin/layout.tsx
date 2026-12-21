"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import localFont from "next/font/local"
import { motion } from "motion/react"
import { CalendarDays, ChartColumn, Ellipsis, Globe, House, LayoutGrid, List, Mail, Receipt, type LucideIcon } from "lucide-react"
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
const navItems: { href: string; label: string; exact: boolean; icon: LucideIcon }[] = [
    { href: "/admin/calendar", label: "Calendar", exact: false, icon: CalendarDays },
    { href: "/admin/insights", label: "Insights", exact: false, icon: ChartColumn },
    { href: "/admin/expenses", label: "Expenses", exact: false, icon: Receipt },
    { href: "/admin", label: "Dashboard", exact: true, icon: LayoutGrid },
    { href: "/admin/bookings", label: "Bookings", exact: false, icon: List },
    { href: "/admin/listing", label: "Listing", exact: false, icon: House },
    { href: "/admin/emails", label: "Emails", exact: false, icon: Mail },
]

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

            {/* Phones: a floating bottom bar; a grey pill glides to the open page, as on the desktop nav */}
            <nav
                aria-label="Back office"
                className="md:hidden fixed z-40 left-3.5 right-3.5 bottom-[max(16px,env(safe-area-inset-bottom))] h-[66px] p-1.5 grid grid-cols-5 rounded-full border border-[#EBEBEB] bg-background shadow-[0_10px_30px_rgba(0,0,0,0.10)]"
            >
                {phoneTabs.map((item) => {
                    const active = !moreOpen && isOpen(item, pathname)
                    const Icon = item.icon
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-full ${active ? "text-foreground" : "text-[#717171]"}`}
                        >
                            {active && (
                                <motion.span
                                    layoutId="admin-bottom-nav-pill"
                                    className="absolute inset-0 rounded-full bg-[#F0F0F0]"
                                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                                />
                            )}
                            <Icon aria-hidden="true" className="relative h-6 w-6" strokeWidth={active ? 2.1 : 1.7} />
                            <span className={`relative text-[10.5px] ${active ? "font-bold" : "font-medium"}`}>{item.label}</span>
                        </Link>
                    )
                })}
                <button
                    type="button"
                    onClick={() => setMoreOpen((open) => !open)}
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    className={`relative flex flex-col items-center justify-center gap-0.5 rounded-full ${moreActive ? "text-foreground" : "text-[#717171]"}`}
                >
                    {moreActive && (
                        <motion.span
                            layoutId="admin-bottom-nav-pill"
                            className="absolute inset-0 rounded-full bg-[#F0F0F0]"
                            transition={{ type: "spring", stiffness: 420, damping: 36 }}
                        />
                    )}
                    <Ellipsis aria-hidden="true" className="relative h-6 w-6" strokeWidth={moreActive ? 2.4 : 2} />
                    <span className={`relative text-[10.5px] ${moreActive ? "font-bold" : "font-medium"}`}>More</span>
                </button>
            </nav>

            {/* The rest of the pages, from More */}
            <AdminSheet open={moreOpen} onClose={() => setMoreOpen(false)} label="More pages" title="More">
                <div className="flex flex-col gap-1 pb-2">
                    {phoneMore.map((item) => {
                        const active = isOpen(item, pathname)
                        const Icon = item.icon
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                aria-current={active ? "page" : undefined}
                                onClick={() => setMoreOpen(false)}
                                className={`flex items-center gap-3.5 h-14 px-3.5 rounded-2xl text-base text-foreground ${active ? "font-bold bg-[#F2F2F2]" : "font-medium"}`}
                            >
                                <Icon aria-hidden="true" className="h-[22px] w-[22px]" strokeWidth={1.8} />
                                {item.label}
                            </Link>
                        )
                    })}
                    <Link href="/" className="flex items-center gap-3.5 h-14 px-3.5 rounded-2xl text-base font-medium text-foreground">
                        <Globe aria-hidden="true" className="h-[22px] w-[22px]" strokeWidth={1.8} />
                        Website
                    </Link>
                </div>
            </AdminSheet>
            {/* Pops up after a booking is added, moved or deleted */}
            <SyncOnAirbnbSheet />
        </div>
    )
}
