// The website's look (black and amber until January 2027, now the earlier
// light/dark design again) and, above all, that the back office keeps its own.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8")
const css = () => read("app/globals.css")
// The colours set by the first rule that starts a line with this selector
function palette(selector) {
    const block = css().split(`\n${selector} {\n`)[1]
    assert.ok(block, `${selector} is in globals.css`)
    return Object.fromEntries([...block.split("\n}")[0].matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]))
}
const site = () => require("../lib/site-theme.ts")

// Guards: true before the website changed and after
test("guard: the back office palette is unchanged", () => {
    assert.deepEqual(palette("html.light"), {
        "--background": "#ffffff", "--foreground": "#222222", "--card": "#ffffff", "--card-foreground": "#222222",
        "--popover": "#ffffff", "--popover-foreground": "#222222", "--primary": "#b8473f", "--primary-foreground": "#ffffff",
        "--secondary": "#f7f7f7", "--secondary-foreground": "#222222", "--muted": "#f2f2f2", "--muted-foreground": "#6a6a6a",
        "--border": "#dddddd", "--input": "#f2f2f2", "--ring": "#222222",
    })
})

test("guard: the back office keeps its own font", () => {
    const src = read("app/admin/layout.tsx")
    assert.ok(src.includes("PlusJakartaSans-VF.woff2"))
    assert.ok(src.includes('variable: "--font-sans"'))
})

// The website and the back office no longer share a theme
test("every back office page is forced to its own light theme, as before", () => {
    for (const p of ["/admin", "/admin/calendar", "/admin/insights/bank", "/admin/listing"])
        assert.deepEqual(site().themeFor(p), { area: "back-office", forcedTheme: "light" }, p)
})

test("the sign-in page keeps the black and amber look", () => {
    assert.deepEqual(site().themeFor("/admin-login"), { area: "sign-in", forcedTheme: "noir" })
    const noir = palette(".noir")
    assert.equal(noir["--background"], "oklch(0.146 0.004 285)")
    assert.equal(noir["--primary"], "oklch(0.76 0.125 82)")
})

test("website pages leave the choice to the visitor; similar paths are not the back office", () => {
    for (const p of ["/", "/house/house-23", "/book/house-22", "/faq", "/administration"])
        assert.deepEqual(site().themeFor(p), { area: "website" }, p)
})

test("the website never lands on the back office's theme", () => {
    assert.notEqual(site().DEFAULT_THEME, "light")
    assert.notEqual(site().THEME_STORAGE_KEY, "theme", 'the old key can still hold "light"')
    assert.ok(read("components/theme-toggle.tsx").includes("setTheme(isDark ? 'day' : 'dark')"))
    for (const t of ["day", "dark", "light", "noir"]) assert.ok(site().THEMES.includes(t), `${t} is cleared when the page changes`)
})

test("the landing page is the two-homes design, with no amber left in the website's palettes", () => {
    assert.ok(read("app/page.tsx").includes("<LandingHero />"))
    assert.equal(palette(".dark")["--primary"], "oklch(0.65 0.15 25)")
    assert.equal(palette(":root")["--primary"], "oklch(0.55 0.15 25)")
})

test("the landing page's top bar holds the city, once, and no dark mode button", () => {
    const src = read("components/landing-hero.tsx")
    assert.ok(!src.includes("ThemeToggle"))
    assert.equal(src.split("Kigali, Rwanda").length, 2)
    const bar = src.split("{/* Top bar */}")[1].split("{/* Hero content */}")[0]
    assert.ok(bar.includes("Kigali, Rwanda"))
})

test("guard: the other pages' header keeps the dark mode button, on desktop and phone", () => {
    assert.equal(read("components/header.tsx").split("<ThemeToggle />").length, 3)
})

test("the back office's heading fonts do not follow the website's", () => {
    assert.match(css(), /html\.light \.admin-motion \{\s*--font-serif: var\(--font-sans\);/)
})
