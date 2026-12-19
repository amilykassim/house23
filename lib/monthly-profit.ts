import { addMonths, format, startOfMonth } from "date-fns"
import { periodFor, summarizeEarnings, type EarningsBooking } from "@/lib/earnings"
import { personalForPeriod, type PersonalExpense, type StipendMonth } from "@/lib/personal"

// Profit or loss month by month, for the Dashboard chart. Each month is worked
// out exactly as Insights does it for that month and "All houses": revenue is
// the confirmed bookings' money for the nights stayed in the month (a stay
// across months is split), minus the expenses dated in the month, minus the
// personal money (stipend + personal expenses) when that is taken off.

export interface MonthProfit {
    key: string // yyyy-MM
    label: string // "Dec"
    revenue: number
    expenses: number
    personal: number // 0 unless taken off
    profit: number // revenue − expenses − personal; below 0 is a loss
}

export function monthlyProfit({
    bookings,
    expenses,
    personal,
    afterPersonal,
    today,
    houseSlugs,
    months = 6,
}: {
    bookings: EarningsBooking[]
    expenses: { amountRwf: number; date: string }[]
    personal: { expenses: Pick<PersonalExpense, "amountRwf" | "date">[]; stipends: StipendMonth[] }
    afterPersonal: boolean
    today: Date
    houseSlugs: string[]
    months?: number
}): MonthProfit[] {
    const thisMonth = startOfMonth(today)
    const result: MonthProfit[] = []
    for (let i = months - 1; i >= 0; i--) {
        const period = periodFor("month", addMonths(thisMonth, -i))
        const start = format(period.start, "yyyy-MM-dd")
        const end = format(period.end, "yyyy-MM-dd")
        const revenue = summarizeEarnings(bookings, period, houseSlugs).total
        const spent = expenses.filter((e) => e.date >= start && e.date <= end).reduce((sum, e) => sum + e.amountRwf, 0)
        const taken = afterPersonal ? personalForPeriod(start, end, personal.expenses, personal.stipends).total : 0
        result.push({
            key: format(period.start, "yyyy-MM"),
            label: format(period.start, "MMM"),
            revenue,
            expenses: spent,
            personal: taken,
            profit: revenue - spent - taken,
        })
    }
    return result
}
