import type { BankRow } from "@/lib/money"

// The Bank transactions list: what is shown, in which order.

export type BankType = "all" | "in" | "out"
export type BankSort = "date-desc" | "date-asc" | "amount-desc" | "amount-asc" | "name-asc" | "name-desc" | "category-asc" | "category-desc"
export interface BankFilter {
    query: string
    type: BankType
    /** "all", "soon", or a month as "yyyy-MM" */
    period: string
    category: string
    sort: BankSort
}

export const NO_FILTER: BankFilter = { query: "", type: "all", period: "all", category: "all", sort: "date-desc" }
export const isFiltered = (f: BankFilter) => f.query.trim() !== "" || f.type !== "all" || f.period !== "all" || f.category !== "all"

/** The rows that match, sorted. `rows` come newest first (lib/money.ts); ties keep that order. */
export function bankList(rows: BankRow[], filter: BankFilter): BankRow[] {
    const words = filter.query.trim().toLowerCase()
    const digits = words.replace(/[^0-9]/g, "")
    // "35,000" looks for an amount; "2 nights" is words
    const number = digits.length >= 3 && /^[\d\s,.+−-]+$/.test(words)
    const shown = rows.filter(
        (r) =>
            (filter.type === "all" || (filter.type === "in" ? r.amount > 0 : r.amount < 0)) &&
            (filter.category === "all" || r.category === filter.category) &&
            (filter.period === "all" || (filter.period === "soon" ? r.soon : r.date.slice(0, 7) === filter.period)) &&
            (!words ||
                r.name.toLowerCase().includes(words) ||
                r.category.toLowerCase().includes(words) ||
                (number && String(Math.abs(r.amount)).includes(digits)))
    )
    const [key, dir] = filter.sort.split("-")
    if (key === "date") return dir === "desc" ? shown : shown.reverse()
    const way = dir === "asc" ? 1 : -1
    return shown.sort((a, b) =>
        key === "amount" ? (Math.abs(a.amount) - Math.abs(b.amount)) * way : key === "name" ? a.name.localeCompare(b.name) * way : a.category.localeCompare(b.category) * way
    )
}

/** Money in and out of the rows shown: not typed balances, nor what is still ahead (unless only that is shown). */
export function bankTotals(rows: BankRow[], filter: Pick<BankFilter, "period">) {
    const real = rows.filter((r) => r.kind !== "set" && (filter.period === "soon" || !r.soon))
    const into = real.filter((r) => r.amount > 0)
    const out = real.filter((r) => r.amount < 0)
    return {
        in: into.reduce((sum, r) => sum + r.amount, 0),
        out: out.reduce((sum, r) => sum - r.amount, 0),
        countIn: into.length,
        countOut: out.length,
    }
}
