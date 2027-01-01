// Which look each page gets. The theme's name is the class put on <html>
// (palettes in app/globals.css).
//
// "light" belongs to the back office: globals.css gives html.light its own
// palette. So the website's light theme is called "day", and its choice is
// stored under its own key: the old "theme" key can still hold "light" or
// "dark" from before August 2026.
export const THEMES = ["day", "dark", "light", "noir"] as const
export const DEFAULT_THEME = "day"
export const THEME_STORAGE_KEY = "site-theme"

export type ThemeArea = { area: "website" | "back-office" | "sign-in"; forcedTheme?: "light" | "noir" }

export function themeFor(pathname: string): ThemeArea {
    if (pathname === "/admin" || pathname.startsWith("/admin/")) return { area: "back-office", forcedTheme: "light" }
    if (pathname === "/admin-login") return { area: "sign-in", forcedTheme: "noir" }
    return { area: "website" }
}
