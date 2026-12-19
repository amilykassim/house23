import { addMonths, differenceInCalendarDays, format, parseISO, startOfMonth } from "date-fns"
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

/**
 * Profit over everything recorded: every confirmed booking (as Insights
 * counts them: a stay of at least one night) minus every expense. Personal
 * money is not taken off: the stipend has no start date to count from.
 */
export function allTimeProfit(
    bookings: Pick<EarningsBooking, "status" | "checkIn" | "checkOut" | "totalRwf">[],
    expenses: { amountRwf: number }[]
): { revenue: number; expenses: number; profit: number } {
    const revenue = bookings
        .filter((b) => b.status === "confirmed" && differenceInCalendarDays(parseISO(b.checkOut), parseISO(b.checkIn)) > 0)
        .reduce((sum, b) => sum + b.totalRwf, 0)
    const spent = expenses.reduce((sum, e) => sum + e.amountRwf, 0)
    return { revenue, expenses: spent, profit: revenue - spent }
}
