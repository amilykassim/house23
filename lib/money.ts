import { isValid, parseISO } from "date-fns"
import { expenseGroupId } from "@/lib/expenses"
import type { ExpenseLine } from "@/lib/expense-report"
import type { PersonalExpense } from "@/lib/personal"

// The money on the MoMo code, on the phone and in the bank. Pure: the page and
// the API both work the figures out here, from the same rows, so they agree.
//
// The bank's own balance is only ever what was typed ("Set balance") plus what
// was recorded after it: money in and out, sends from the phone, and expenses,
// business and personal.

export type MoveKind = "in" | "out" | "set" | "code" | "take" | "back" | "send"

export interface MoneyMove {
    id: string
    /** Order they were saved in */
    seq: number
    kind: MoveKind
    amountRwf: number
    feeRwf: number
    date: string // yyyy-MM-dd
    name: string
    category: string
    counted: string[]
}

export interface MoneyData {
    today: string // yyyy-MM-dd in Kigali
    moves: MoneyMove[]
    expenses: ExpenseLine[]
    personal: Pick<PersonalExpense, "id" | "amountRwf" | "date" | "note">[]
    /** Confirmed bookings a guest paid to the MoMo code */
    momo: { id: string; totalRwf: number }[]
    /** What the phone dials to send to the bank, "{amount}" where it goes; null until it is saved */
    bankDial: string | null
}

export interface BankRow {
    id: string
    kind: "in" | "out" | "set" | "send" | "expense" | "personal"
    date: string
    name: string
    category: string
    /** Signed: what it did to the balance */
    amount: number
    fee: number
    /** The bank's balance after it; null when not known, or not there yet */
    after: number | null
    /** Dated after today: not in the balance yet */
    soon: boolean
    expense?: ExpenseLine
    /** For an expense: the note as written, "" when there is none */
    note?: string
    /** For 'set': the balance that was typed */
    balance?: number
}

/** What MoMo takes for each transfer to the bank */
export const BANK_FEE_RWF = 20
/** The most one move can be */
export const MOST_RWF = 99_999_999
export const IN_CATEGORIES = ["Payout", "Guest payment", "Other money in"] as const
// Business and personal expenses are not here: they are recorded on Expenses and come off by themselves
export const OUT_CATEGORIES = ["Bank charges", "Cash withdrawal", "Stipend", "Other money out"] as const

/** Takes money from the MoMo code to the phone. */
export const codeDial = (amount: number) => `*182*8*2*2*${amount}#`
/** Sends money from the phone to the bank. */
export const bankDialFor = (template: string | null, amount: number) => (template ? template.replace("{amount}", String(amount)) : null)
/** The link that opens the phone's dialler; "#" has to be escaped in it. */
export const telHref = (dial: string) => `tel:${encodeURIComponent(dial)}`

export function ledger({ today, moves, expenses, personal, momo }: Omit<MoneyData, "bankDial">): {
    /** null until a balance was typed */
    code: number | null
    phone: number
    bank: number | null
    /** Newest first */
    rows: BankRow[]
} {
    const ordered = [...moves].sort((a, b) => a.seq - b.seq)
    const typedCode = ordered.filter((m) => m.kind === "code").at(-1)
    let code: number | null = null
    if (typedCode) {
        code = typedCode.amountRwf + momo.reduce((sum, b) => sum + (typedCode.counted.includes(b.id) ? 0 : Math.round(b.totalRwf)), 0)
        for (const m of ordered) {
            if (m.seq < typedCode.seq) continue
            if (m.kind === "take") code -= m.amountRwf
            if (m.kind === "back") code += m.amountRwf
        }
    }
    let phone = 0
    for (const m of ordered) {
        if (m.kind === "take") phone += m.amountRwf
        if (m.kind === "back") phone -= m.amountRwf
        if (m.kind === "send") phone -= m.amountRwf + m.feeRwf
    }

    // By day; on a day the balance was typed, what it already included goes before it
    const sets = ordered.filter((m) => m.kind === "set")
    const spot = (date: string, included: (set: MoneyMove) => boolean) => {
        const at = sets.findIndex((s) => s.date === date && included(s))
        return at < 0 ? sets.length : at
    }
    type Line = { row: BankRow; spot: number; seq: number }
    const lines: Line[] = []
    for (const m of ordered) {
        if (m.kind !== "in" && m.kind !== "out" && m.kind !== "send" && m.kind !== "set") continue
        const at = m.kind === "set" ? sets.indexOf(m) + 0.5 : spot(m.date, (s) => m.seq < s.seq)
        lines.push({
            spot: at,
            seq: m.seq,
            row: {
                id: m.id,
                kind: m.kind,
                date: m.date,
                name: m.name,
                category: m.category,
                amount: m.kind === "out" ? -m.amountRwf : m.amountRwf,
                fee: m.feeRwf,
                after: null,
                soon: m.date > today,
                ...(m.kind === "set" ? { balance: m.amountRwf } : {}),
            },
        })
    }
    const first = sets.reduce<string | null>((day, s) => (day === null || s.date < day ? s.date : day), null)
    for (const e of expenses) {
        const at = spot(e.date, (s) => e.ids.some((id) => s.counted.includes(expenseGroupId(id))))
        lines.push({
            spot: at,
            seq: 0,
            row: {
                id: e.key,
                kind: "expense",
                date: e.date,
                name: e.note || e.category,
                category: e.category,
                amount: -e.amountRwf,
                fee: 0,
                after: null,
                soon: e.date > today,
                expense: e,
                note: e.note,
            },
        })
    }
    for (const p of personal) {
        lines.push({
            spot: spot(p.date, (s) => s.counted.includes(p.id)),
            seq: 0,
            row: {
                id: p.id,
                kind: "personal",
                date: p.date,
                name: p.note || "Personal",
                category: "Personal",
                amount: -p.amountRwf,
                fee: 0,
                after: null,
                soon: p.date > today,
                note: p.note,
            },
        })
    }
    lines.sort((a, b) => a.row.date.localeCompare(b.row.date) || a.spot - b.spot || a.seq - b.seq || a.row.id.localeCompare(b.row.id))

    let bank: number | null = null
    const rows: BankRow[] = []
    for (const { row } of lines) {
        if (row.kind === "set") {
            row.name = bank === null ? "Starting balance" : "Balance corrected"
            row.amount = (row.balance ?? 0) - (bank ?? 0)
            bank = row.balance ?? 0
        } else if ((row.kind === "expense" || row.kind === "personal") && (first === null || bank === null)) {
            // Spent before the first balance was typed: that balance already has it
            continue
        } else if (bank !== null && !row.soon) {
            bank += row.amount
        }
        row.after = row.soon ? null : bank
        rows.push(row)
    }
    return { code, phone, bank, rows: rows.reverse() }
}

// ------------------------------------------------------------ what is sent in

export const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && isValid(parseISO(d))
export const isMoveId = (id: unknown): id is string => typeof id === "string" && /^MM-[A-Za-z0-9-]{8,60}$/.test(id)

function readAmount(value: unknown, least: number): number | null {
    return typeof value === "number" && Number.isInteger(value) && value >= least && value <= MOST_RWF ? value : null
}
export const readName = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "")

export type NewMove = { kind: MoveKind; amountRwf: number; date?: string; name: string; category: string }

/** Money in or out of the bank as typed, or the reason it can't be saved. */
export function readBankLine(kind: "in" | "out", body: any): NewMove | string {
    const amountRwf = readAmount(body?.amountRwf, 1)
    if (amountRwf === null) return "The amount must be a whole number of RWF"
    if (!isDay(body?.date)) return "The date is not a day"
    const categories: readonly string[] = kind === "in" ? IN_CATEGORIES : OUT_CATEGORIES
    if (!categories.includes(body?.category)) return "Pick a category"
    return { kind, amountRwf, date: body.date, name: readName(body?.name) || body.category, category: body.category }
}

/** A new move as sent by the page, or the reason it can't be saved. */
export function readNewMove(body: any): NewMove | string {
    const kind = body?.kind
    if (kind === "in" || kind === "out") return readBankLine(kind, body)
    if (kind === "back") return { kind, amountRwf: 0, name: "", category: "" }
    if (kind === "set" || kind === "code" || kind === "take" || kind === "send") {
        const amountRwf = readAmount(body?.amountRwf, kind === "set" || kind === "code" ? 0 : 1)
        if (amountRwf === null) return "The amount must be a whole number of RWF"
        if (kind === "send") return { kind, amountRwf, name: "From the MoMo code", category: "MoMo" }
        return { kind, amountRwf, name: "", category: kind === "set" ? "Balance" : "" }
    }
    return "Missing or invalid fields"
}
