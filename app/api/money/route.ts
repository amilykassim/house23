import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { transaction, type Db } from "@/lib/db"
import {
    deleteMoneyMove,
    getAppSetting,
    insertMoneyMove,
    listExpenses,
    listMomoPayments,
    listMoneyMoves,
    listPersonalExpenses,
    lockMoney,
    updateMoneyMove,
} from "@/lib/store"
import { expenseGroupId } from "@/lib/expenses"
import { spanLines } from "@/lib/expense-report"
import { kigaliDay } from "@/lib/notifications"
import { BANK_FEE_RWF, MOST_RWF, isDay, isMoveId, ledger, readBankLine, readName, readNewMove, type MoneyData } from "@/lib/money"

export const dynamic = "force-dynamic"

// The MoMo code, the phone and the bank. Back-office data: every method needs
// the admin session. Every answer is the whole picture (MoneyData), so the page
// never shows figures of its own.
//
// The code that sends to the bank holds the account number, so it lives in the
// database (app_settings 'bank-dial': { dial: "...{amount}#" }), never in this
// public repository.

const ALL_TIME = { kind: "year" as const, start: "0000-01-01", end: "9999-12-31" }
const francs = (n: number) => `${n.toLocaleString("en-US")} RWF`

class Refused extends Error {
    constructor(public status: number, message: string) {
        super(message)
    }
}

async function unauthorized(request: NextRequest) {
    return (await isAdminRequest(request)) ? null : NextResponse.json({ error: "Unauthorized" }, { status: 401 })
}

async function read(tx: Db): Promise<MoneyData> {
    // One after another: a transaction has a single connection
    const moves = await listMoneyMoves(tx)
    const expenses = spanLines(await listExpenses(tx), ALL_TIME)
    const personal = (await listPersonalExpenses(tx)).map(({ id, amountRwf, date, note }) => ({ id, amountRwf, date, note }))
    const momo = await listMomoPayments(tx)
    const setting = await getAppSetting<{ dial?: string }>("bank-dial", tx)
    return { today: kigaliDay(Date.now()), moves, expenses, personal, momo, bankDial: setting?.dial ?? null }
}

/** Runs `change` alone, then answers with everything as it stands after it. */
async function changing(change: (tx: Db, now: MoneyData) => Promise<void>): Promise<NextResponse> {
    try {
        const data = await transaction(async (tx) => {
            await lockMoney(tx)
            await change(tx, await read(tx))
            return read(tx)
        })
        return NextResponse.json(data)
    } catch (error) {
        if (error instanceof Refused) return NextResponse.json({ error: error.message }, { status: error.status })
        throw error
    }
}

async function readJson(request: NextRequest): Promise<any> {
    try {
        return await request.json()
    } catch {
        return undefined
    }
}

export async function GET(request: NextRequest) {
    const denied = await unauthorized(request)
    if (denied) return denied
    return NextResponse.json(await transaction(read))
}

/** Records one move: { id, kind, amountRwf, … }. The same id again changes nothing. */
export async function POST(request: NextRequest) {
    const denied = await unauthorized(request)
    if (denied) return denied

    const body = await readJson(request)
    if (!isMoveId(body?.id)) return NextResponse.json({ error: "Missing or invalid id" }, { status: 400 })
    const move = readNewMove(body)
    if (typeof move === "string") return NextResponse.json({ error: move }, { status: 400 })

    return changing(async (tx, now) => {
        if (now.moves.some((m) => m.id === body.id)) return
        const { code, phone } = ledger(now)
        let { amountRwf } = move
        let feeRwf = 0
        let counted: string[] = []
        if (move.kind === "take") {
            if (code === null) throw new Refused(409, "Type the balance on the MoMo code first.")
            if (amountRwf > code) throw new Refused(409, `Only ${francs(Math.max(0, code))} is on the MoMo code.`)
        }
        if (move.kind === "send") {
            feeRwf = BANK_FEE_RWF
            if (amountRwf + feeRwf > phone) throw new Refused(409, `Only ${francs(Math.max(0, phone - feeRwf))} can be sent, after the ${feeRwf} RWF fee.`)
        }
        if (move.kind === "back") {
            if (phone <= 0) throw new Refused(409, "There is nothing on the phone.")
            amountRwf = phone
        }
        if (move.kind === "code") counted = now.momo.map((b) => b.id)
        if (move.kind === "set") {
            const business = now.expenses.filter((e) => e.date === now.today).flatMap((e) => e.ids.map(expenseGroupId))
            counted = [...new Set([...business, ...now.personal.filter((p) => p.date === now.today).map((p) => p.id)])]
        }
        await insertMoneyMove({ id: body.id, kind: move.kind, amountRwf, feeRwf, date: move.date ?? now.today, name: move.name, category: move.category, counted }, tx)
    })
}

/** Changes a line of the bank list: money in or out (all of it), a send's name and day, or a balance that was typed. */
export async function PATCH(request: NextRequest) {
    const denied = await unauthorized(request)
    if (denied) return denied

    const body = await readJson(request)
    if (!isMoveId(body?.id)) return NextResponse.json({ error: "Missing or invalid id" }, { status: 400 })

    return changing(async (tx, now) => {
        const move = now.moves.find((m) => m.id === body.id)
        if (!move) throw new Refused(404, "Not found")
        if (move.kind === "in" || move.kind === "out") {
            const line = readBankLine(move.kind, body)
            if (typeof line === "string") throw new Refused(400, line)
            return updateMoneyMove({ ...move, amountRwf: line.amountRwf, date: line.date ?? move.date, name: line.name, category: line.category }, tx)
        }
        if (move.kind === "send") {
            // What was sent stays as it was dialled
            if (!isDay(body.date)) throw new Refused(400, "The date is not a day")
            if (body.date > now.today) throw new Refused(400, "It was already sent, so its day can't be ahead.")
            return updateMoneyMove({ ...move, date: body.date, name: readName(body.name) || move.name }, tx)
        }
        if (move.kind === "set") {
            const amountRwf = body?.amountRwf
            if (!Number.isInteger(amountRwf) || amountRwf < 0 || amountRwf > MOST_RWF) throw new Refused(400, "The amount must be a whole number of RWF")
            return updateMoneyMove({ ...move, amountRwf }, tx)
        }
        throw new Refused(400, "That can't be changed")
    })
}

/** Removes a line of the bank list. A send that goes puts its money, fee included, back on the phone. */
export async function DELETE(request: NextRequest) {
    const denied = await unauthorized(request)
    if (denied) return denied

    const id = new URL(request.url).searchParams.get("id")
    if (!isMoveId(id)) return NextResponse.json({ error: "Missing or invalid id" }, { status: 400 })
    return changing(async (tx, now) => {
        const move = now.moves.find((m) => m.id === id)
        if (!move) throw new Refused(404, "Not found")
        if (move.kind === "take" || move.kind === "back" || move.kind === "code") throw new Refused(400, "That can't be deleted")
        await deleteMoneyMove(id, tx)
    })
}
