"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { format, parseISO } from "date-fns"
import { toast } from "sonner"
import { ArrowDown, ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Loader2, Pencil, Search, Trash2 } from "lucide-react"
import { Collapse, Skeleton, rise, undoable, useCountUp, useTween } from "@/components/admin-motion"
import { MoveMoney, Reel, newMoveId, recallMove, rememberMove, savedMove, useFly, type Move } from "@/components/move-money"
import { PillMenu } from "@/components/pill-menu"
import { SegmentedControl } from "@/components/segmented-control"
import { forgetExpenses, forgetPersonal, loadMoney } from "@/lib/admin-data"
import { NO_FILTER, bankList, bankTotals, isFiltered, type BankFilter, type BankSort, type BankType } from "@/lib/bank-list"
import { EXPENSE_CATEGORIES } from "@/lib/expenses"
import { BANK_FEE_RWF, IN_CATEGORIES, MOST_RWF, OUT_CATEGORIES, ledger, type BankRow, type MoneyData } from "@/lib/money"

const francs = (n: number) => Math.round(n).toLocaleString("en-US")
const signed = (n: number) => `${n < 0 ? "−" : "+"}${francs(Math.abs(n))}`
const rwf = (n: number) => `${n < 0 ? "−" : ""}${francs(Math.abs(n))} RWF`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const dayLabel = (day: string) => format(parseISO(day), "d MMM yyyy")

const TYPES: { id: BankType; label: string }[] = [
    { id: "all", label: "All" },
    { id: "in", label: "Money in" },
    { id: "out", label: "Money out" },
]
const SORTS: { id: BankSort; label: string }[] = [
    { id: "date-desc", label: "Newest first" },
    { id: "date-asc", label: "Oldest first" },
    { id: "amount-desc", label: "Largest amount" },
    { id: "amount-asc", label: "Smallest amount" },
    { id: "name-asc", label: "Name, A to Z" },
    { id: "name-desc", label: "Name, Z to A" },
    { id: "category-asc", label: "Category, A to Z" },
    { id: "category-desc", label: "Category, Z to A" },
]
const PAGE_SIZES = [10, 25, 50]
const COLUMNS = "md:grid md:grid-cols-[116px_minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_88px] md:gap-x-4 md:items-center"
const TILE = "min-w-0 rounded-[20px] bg-[#F7F7F7] p-4 sm:p-5 flex flex-col gap-0.5"
const TILE_LABEL = "text-[13px] font-semibold text-muted-foreground"
const FIELD = "min-w-0 rounded-xl border border-[#B0B0B0] bg-card px-3.5 py-2 flex flex-col gap-0.5 focus-within:border-foreground"
const FIELD_INPUT = "w-full min-w-0 bg-transparent text-[16px] text-foreground outline-none"
const PILL = "min-h-11 px-[18px] rounded-full text-sm font-semibold whitespace-nowrap flex items-center justify-center gap-1.5 disabled:opacity-40"
const ROUND = "w-11 h-11 rounded-full border border-[#B0B0B0] bg-card flex items-center justify-center text-foreground hover:bg-[#F7F7F7] disabled:opacity-40 disabled:hover:bg-card"
// A menu as wide as its place in the row, its choice at one end and the arrow at the other
const WIDE_MENU = "min-w-0 [&>button]:w-full [&>button]:justify-between"
const LONG_LIST = "max-h-[320px] overflow-y-auto"

/** What the form above the list is for: a new line, the balance, or a line being changed. */
interface Draft {
    mode: "in" | "out" | "set" | "edit"
    row?: BankRow
    amount: string
    name: string
    date: string
    category: string
}

const amountOf = (text: string) => Number(text.replace(/[^0-9]/g, "")) || 0
const categoriesFor = (draft: Draft): readonly string[] => {
    if (draft.mode === "in" || draft.row?.kind === "in") return IN_CATEGORIES
    if (draft.mode === "out" || draft.row?.kind === "out") return OUT_CATEGORIES
    return draft.row?.kind === "expense" ? EXPENSE_CATEGORIES : []
}

function BankTransactions() {
    const back = useSearchParams().get("back")
    const [data, setData] = useState<MoneyData | null>(null)
    const [failed, setFailed] = useState(false)
    // Deleted here and waiting for Undo to run out: gone from the list and the figures
    const [gone, setGone] = useState<string[]>([])
    const [leaving, setLeaving] = useState<string | null>(null)
    const [fresh, setFresh] = useState<string | null>(null)
    const [filter, setFilter] = useState<BankFilter>(NO_FILTER)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    // Which way rows come in, and a count so the same way plays again
    const [turn, setTurn] = useState({ way: "", n: 0 })
    const [draft, setDraft] = useState<Draft | null>(null)
    // What the form shows: the last draft, while it folds shut
    const lastDraft = useRef<Draft | null>(null)
    if (draft) lastDraft.current = draft
    const editing = draft ?? lastDraft.current
    // Once open, its menu may hang below it; until then the form is cut off as it unfolds
    const formOpen = draft !== null
    const [unfolded, setUnfolded] = useState(false)
    useEffect(() => {
        if (!formOpen) return setUnfolded(false)
        const timer = setTimeout(() => setUnfolded(true), 340)
        return () => clearTimeout(timer)
    }, [formOpen])
    const [saving, setSaving] = useState(false)
    const [move, setMove] = useState<Move>({ step: "out", id: "", amount: 0 })
    const [moveOpen, setMoveOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const { fly, pill } = useFly()
    const codeCard = useRef<HTMLButtonElement>(null)
    const phoneCard = useRef<HTMLButtonElement>(null)
    const bankCard = useRef<HTMLDivElement>(null)
    const form = useRef<HTMLDivElement>(null)
    // A move being saved or shown: a read that comes back meanwhile is let go
    const held = useRef(false)
    const reads = useRef(0)
    const timers = useRef<ReturnType<typeof setTimeout>[]>([])
    useEffect(() => () => timers.current.forEach(clearTimeout), [])
    const after = (ms: number, run: () => void) => void timers.current.push(setTimeout(run, ms))

    const load = useCallback(async () => {
        const mine = ++reads.current
        try {
            const now = await loadMoney<MoneyData>()
            if (mine !== reads.current || held.current) return
            setFailed(false)
            setData(now)
        } catch {
            if (mine === reads.current) setFailed(true)
        }
    }, [])
    useEffect(() => {
        load()
        // Back from the dialler or another page: a booking may have been paid meanwhile
        const onShow = () => document.visibilityState === "visible" && load()
        document.addEventListener("visibilitychange", onShow)
        return () => document.removeEventListener("visibilitychange", onShow)
    }, [load])

    const { code, phone, bank, rows } = useMemo(
        () =>
            data
                ? ledger({ ...data, moves: data.moves.filter((m) => !gone.includes(m.id)), expenses: data.expenses.filter((e) => !gone.includes(e.key)), personal: data.personal.filter((e) => !gone.includes(e.id)) })
                : { code: null, phone: 0, bank: null, rows: [] as BankRow[] },
        [data, gone]
    )
    // The figures roll up from nothing once the page has them
    const [rolled, setRolled] = useState(false)
    useEffect(() => {
        if (!data || rolled) return
        const timer = setTimeout(() => setRolled(true), 80)
        return () => clearTimeout(timer)
    }, [data, rolled])

    // A payment dialled before the page was let go: ask about it again
    const asked = useRef(false)
    useEffect(() => {
        if (!data || asked.current) return
        asked.current = true
        const pending = recallMove(savedMove(), Date.now(), (id) => data.moves.some((m) => m.id === id), code, phone)
        if (!pending) return rememberMove(null)
        setMove(pending)
        setMoveOpen(true)
    }, [data, code, phone])

    // ---- the list

    const list = useMemo(() => bankList(rows, filter), [rows, filter])
    const totals = bankTotals(list, filter)
    const pages = Math.max(1, Math.ceil(list.length / pageSize))
    const current = Math.min(page, pages)
    const visible = list.slice((current - 1) * pageSize, current * pageSize)
    const filtered = isFiltered(filter)
    const months = useMemo(() => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort().reverse(), [rows])
    const periods = [
        { id: "all", label: "All time" },
        ...(rows.some((r) => r.soon) ? [{ id: "soon", label: "Upcoming" }] : []),
        ...months.map((m) => ({ id: m, label: format(parseISO(`${m}-01`), "MMMM yyyy") })),
    ]
    const categories = [{ id: "all", label: "All categories" }, ...[...new Set(rows.map((r) => r.category))].sort().map((c) => ({ id: c, label: c }))]

    // Totals run to their new figure on a filter; any other change shows at once
    const trigger = `${filter.type}|${filter.period}|${filter.category}`
    const arrive = useCountUp(1, data !== null)
    const totalIn = useTween(totals.in, trigger) * arrive
    const totalOut = useTween(totals.out, trigger) * arrive

    const play = (way: "next" | "prev" | "rise") => setTurn((t) => ({ way, n: t.n + 1 }))
    const change = (next: Partial<BankFilter>, way: "next" | "prev" | "rise" | null = "rise") => {
        setFilter((f) => ({ ...f, ...next }))
        setPage(1)
        if (way) play(way)
    }
    const pickType = (type: BankType) => {
        const at = (t: BankType) => TYPES.findIndex((x) => x.id === t)
        if (type !== filter.type) change({ type }, at(type) > at(filter.type) ? "next" : "prev")
    }
    const goToPage = (next: number) => {
        play(next > current ? "next" : "prev")
        setPage(next)
    }
    const clear = () => change({ query: "", type: "all", period: "all", category: "all" }, "prev")
    const [sortKey, sortDir] = filter.sort.split("-")
    const column = (key: string, label: string, className = "") => (
        <button
            type="button"
            onClick={() => change({ sort: `${key}-${sortKey === key ? (sortDir === "asc" ? "desc" : "asc") : key === "date" || key === "amount" ? "desc" : "asc"}` as BankSort })}
            aria-label={`Sort by ${label.toLowerCase()}`}
            className={`flex items-center gap-1 min-h-11 text-[13px] font-semibold hover:text-foreground ${sortKey === key ? "text-foreground" : "text-muted-foreground"} ${className}`}
        >
            {label}
            {sortKey === key && <ArrowDown className={`h-3.5 w-3.5 transition-transform ${sortDir === "asc" ? "rotate-180" : ""}`} />}
        </button>
    )

    // ---- saving

    const send = async (init: RequestInit, url = "/api/money"): Promise<MoneyData | string> => {
        try {
            const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init })
            const body = await res.json().catch(() => null)
            if (res.ok && body) return body
            return typeof body?.error === "string" && res.status < 500 ? body.error : "Could not save it. Try again."
        } catch {
            return "No connection. Try again."
        }
    }

    // The id goes with every try of the same form, so a second tap saves once
    const draftId = useRef("")
    const openDraft = (next: Draft) => {
        draftId.current = newMoveId()
        setDraft(next)
        after(340, () => form.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }))
    }
    const openNew = (mode: "in" | "out" | "set") => {
        if (!data) return
        if (draft?.mode === mode) return setDraft(null)
        openDraft({ mode, amount: "", name: "", date: data.today, category: mode === "in" ? IN_CATEGORIES[0] : mode === "out" ? OUT_CATEGORIES[0] : "" })
    }
    const openEdit = (row: BankRow) => {
        if (draft?.row?.id === row.id) return setDraft(null)
        openDraft({
            mode: "edit",
            row,
            amount: francs(row.kind === "set" ? row.balance ?? 0 : Math.abs(row.amount)),
            name: row.note ?? row.name,
            date: row.date,
            category: row.category,
        })
    }
    const isBalance = editing?.mode === "set" || editing?.row?.kind === "set"
    const canSave = draft !== null && !saving && /[0-9]/.test(draft.amount) && (isBalance || (amountOf(draft.amount) > 0 && draft.date !== ""))

    const saveDraft = async () => {
        if (!draft || !canSave) return
        setSaving(true)
        const amountRwf = amountOf(draft.amount)
        const { row } = draft
        const line = { name: draft.name, date: draft.date, category: draft.category }
        let failure = ""
        if (row?.kind === "expense" && row.expense) {
            // The same edit as on Expenses: every house's share changes together
            const got = await send({ method: "PATCH", body: JSON.stringify({ ids: row.expense.ids, note: draft.name, date: draft.date, category: draft.category, amountRwf }) }, "/api/expenses")
            forgetExpenses()
            if (typeof got === "string") failure = got
            else await load()
        } else if (row?.kind === "personal") {
            const got = await send({ method: "PATCH", body: JSON.stringify({ id: row.id, note: draft.name, date: draft.date, amountRwf }) }, "/api/personal-expenses")
            forgetPersonal()
            if (typeof got === "string") failure = got
            else await load()
        } else {
            const got = row
                ? await send({ method: "PATCH", body: JSON.stringify({ id: row.id, amountRwf, ...line }) })
                : await send({ method: "POST", body: JSON.stringify({ id: draftId.current, kind: draft.mode, amountRwf, ...line }) })
            if (typeof got === "string") failure = got
            else {
                reads.current++
                setData(got)
            }
        }
        setSaving(false)
        if (failure) return void toast.error("Couldn't save it", { description: failure })
        const id = row?.id ?? draftId.current
        setDraft(null)
        setFresh(id)
        if (!row) {
            setFilter(NO_FILTER)
            setPage(1)
        }
    }

    // Folds away at once; the delete goes out when the Undo toast runs out
    const remove = (row: BankRow) => {
        if (leaving) return
        setLeaving(row.id)
        setDraft(null)
        after(300, () => {
            setGone((ids) => [...ids, row.id])
            setLeaving(null)
            const putBack = () => setGone((ids) => ids.filter((id) => id !== row.id))
            undoable({
                title: row.note !== undefined ? "Expense deleted" : "Transaction deleted",
                description: `${row.name} · ${signed(row.amount)} RWF`,
                undo: putBack,
                send: async () => {
                    let failure = ""
                    if (row.kind === "expense" && row.expense) {
                        for (const id of row.expense.ids) {
                            const got = await send({ method: "DELETE", keepalive: true }, `/api/expenses?id=${encodeURIComponent(id)}`)
                            if (typeof got === "string") {
                                failure = got
                                break
                            }
                        }
                        forgetExpenses()
                    } else {
                        const from = row.kind === "personal" ? "/api/personal-expenses" : "/api/money"
                        const got = await send({ method: "DELETE", keepalive: true }, `${from}?id=${encodeURIComponent(row.id)}`)
                        if (row.kind === "personal") forgetPersonal()
                        if (typeof got === "string") failure = got
                    }
                    await load()
                    putBack()
                    if (failure) toast.error("Couldn't delete it", { description: "Check the list and try again." })
                },
            })
        })
    }

    // ---- moving money

    const start = (step: Move["step"], amount: number) => {
        if (held.current) return
        setError("")
        setMove({ step, id: newMoveId(), amount })
        setMoveOpen(true)
    }
    const openCode = () => (code !== null && code > 0 ? start("out", code) : start("code", 0))
    const openPhone = () => start("send", Math.max(0, phone - BANK_FEE_RWF))
    const changeMove = (next: Move) => {
        setMove(next)
        setError("")
        rememberMove(next)
    }
    const closeMove = () => {
        setMoveOpen(false)
        rememberMove(null)
    }
    const record = async (body: object, then: (now: MoneyData) => void) => {
        if (held.current) return
        held.current = true
        reads.current++
        setBusy(true)
        setError("")
        const got = await send({ method: "POST", body: JSON.stringify(body) })
        held.current = false
        setBusy(false)
        if (typeof got === "string") {
            setError(got)
            return void load()
        }
        rememberMove(null)
        then(got)
    }
    const sayYes = () => {
        const { step, id, amount } = move
        if (step === "code") {
            return record({ id, kind: "code", amountRwf: amount }, (now) => {
                setData(now)
                const left = ledger(now).code ?? 0
                if (left > 0) setMove({ step: "out", id: newMoveId(), amount: left })
                else setMoveOpen(false)
            })
        }
        if (step === "came") {
            return record({ id, kind: "take", amountRwf: amount }, (now) => {
                setData(now)
                setMove({ step: "send", id: newMoveId(), amount: Math.max(0, ledger(now).phone - BANK_FEE_RWF) })
            })
        }
        if (step === "bank") {
            return record({ id, kind: "send", amountRwf: amount }, (now) => {
                // The check draws, the sheet goes, the money crosses from the phone and lands in the bank
                held.current = true
                setMove({ step: "done", id, amount })
                after(1500, () => setMoveOpen(false))
                after(1950, () => fly(amount, phoneCard.current, bankCard.current))
                after(2650, () => {
                    held.current = false
                    setData(now)
                    setFresh(id)
                    setFilter(NO_FILTER)
                    setPage(1)
                    // Whatever else changed while this was on screen
                    load()
                })
            })
        }
    }
    const putBack = () =>
        record({ id: newMoveId(), kind: "back" }, (now) => {
            setData(now)
            setMoveOpen(false)
            toast.success("Back on the MoMo code")
        })

    // ---- the page

    const header = (
        <Link
            href={`/admin/insights${back ? `?${back}` : ""}`}
            className="self-start -mb-3 inline-flex items-center gap-1.5 min-h-11 text-sm font-semibold text-foreground hover:underline"
        >
            <ArrowLeft className="h-4 w-4" />
            Earnings
        </Link>
    )
    const PAGE = "[zoom:0.88] px-4 pt-7 sm:pt-10 pb-14 max-w-[1120px] mx-auto flex flex-col gap-5"
    if (!data) {
        return (
            <div className={PAGE}>
                {header}
                <h1 className="text-[28px] sm:text-[34px] leading-tight font-bold tracking-[-0.02em] text-foreground">Bank transactions</h1>
                {failed ? (
                    <div className="rounded-[20px] border border-border bg-card px-6 py-12 flex flex-col items-center gap-3 text-center">
                        <span className="text-base font-bold text-foreground">The transactions could not open</span>
                        <button type="button" onClick={load} className={`${PILL} border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                            Try again
                        </button>
                    </div>
                ) : (
                    <div aria-label="Loading the transactions" className="flex flex-col gap-5">
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
                            <Skeleton className="h-[110px] rounded-[20px]" />
                            <Skeleton className="h-[110px] rounded-[20px]" />
                            <Skeleton className="col-span-2 md:col-span-1 h-[110px] rounded-[20px]" />
                        </div>
                        <Skeleton className="h-[420px] rounded-[20px]" />
                    </div>
                )}
            </div>
        )
    }

    const count = filtered ? `${list.length} of ${rows.length} match` : `${plural(rows.length, "transaction")}, ${SORTS.find((s) => s.id === filter.sort)?.label.toLowerCase()}`
    const scope = filtered ? "in this list" : "all time"
    const choices = editing ? categoriesFor(editing) : []
    const typedBalance = editing?.mode === "set" && bank !== null && /[0-9]/.test(editing.amount) ? amountOf(editing.amount) - bank : 0

    return (
        <>
            {/* zoom scales the whole page down a notch on every screen size */}
            <div className={`m-stagger ${PAGE}`}>
                {header}
                <div className="flex flex-wrap items-center justify-between gap-3.5">
                    <h1 className="text-[28px] sm:text-[34px] leading-tight font-bold tracking-[-0.02em] text-foreground">Bank transactions</h1>
                    <div className="flex w-full md:w-auto gap-2">
                        <button type="button" aria-expanded={draft?.mode === "in"} onClick={() => openNew("in")} className={`${PILL} flex-1 md:flex-none px-2.5 md:px-[18px] bg-foreground text-background hover:bg-foreground/85`}>
                            Money in
                        </button>
                        <button type="button" aria-expanded={draft?.mode === "out"} onClick={() => openNew("out")} className={`${PILL} flex-1 md:flex-none px-2.5 md:px-[18px] border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                            Money out
                        </button>
                        <button type="button" aria-expanded={draft?.mode === "set"} onClick={() => openNew("set")} className={`${PILL} flex-1 md:flex-none px-2.5 md:px-[18px] border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                            Set balance
                        </button>
                    </div>
                </div>

                {/* The code, the phone, the bank; then what the list below adds up to */}
                <section aria-label="Where the money is" className="grid grid-cols-2 md:grid-cols-6 gap-3 sm:gap-4">
                    <button ref={codeCard} type="button" onClick={openCode} aria-haspopup="dialog" className={`${TILE} md:col-span-2 bg-foreground text-background text-left`}>
                        <span className="text-[13px] font-semibold text-background/75">On the MoMo code</span>
                        <span className="text-[21px] sm:text-[24px] font-bold tracking-[-0.02em]">{code === null ? <span className="leading-[1.3]">Not typed yet</span> : <Reel value={rolled ? code : 0} />}</span>
                        <span className="text-[13px] font-semibold flex items-center gap-1.5">
                            {code === null ? "Type your balance" : code > 0 ? "Move to the bank" : "Set balance"}
                            <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                    </button>
                    <button ref={phoneCard} type="button" disabled={phone <= 0} onClick={openPhone} aria-haspopup="dialog" className={`${TILE} md:col-span-2 text-left disabled:cursor-default`}>
                        <span className={TILE_LABEL}>On your phone</span>
                        <span className="text-[21px] sm:text-[24px] font-bold tracking-[-0.02em] text-foreground"><Reel value={rolled ? phone : 0} /></span>
                        {phone > 0 ? (
                            <span className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                                Send to the bank
                                <ArrowRight className="h-3.5 w-3.5" />
                            </span>
                        ) : (
                            <span className="text-[13px] text-muted-foreground">Nothing waiting</span>
                        )}
                    </button>
                    <div ref={bankCard} className={`${TILE} col-span-2`}>
                        <span className={TILE_LABEL}>In the bank</span>
                        <span className="text-[21px] sm:text-[24px] font-bold tracking-[-0.02em] text-foreground">{bank === null ? <span className="leading-[1.3]">Not set yet</span> : <Reel value={rolled ? bank : 0} />}</span>
                        {bank === null ? (
                            <button type="button" onClick={() => draft?.mode !== "set" && openNew("set")} className="self-start text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                                Type what your bank shows
                                <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                        ) : (
                            <span className="text-[13px] text-muted-foreground">on {dayLabel(data.today)}, from your records</span>
                        )}
                    </div>
                    {[
                        { label: "Money in", value: totalIn, color: "text-[#0F7A52]", n: totals.countIn },
                        { label: "Money out", value: totalOut, color: "text-foreground", n: totals.countOut },
                    ].map((tile) => (
                        <div key={tile.label} className={`${TILE} md:col-span-3`}>
                            <span className={TILE_LABEL}>{tile.label}</span>
                            <span className={`text-[19px] sm:text-[24px] leading-[1.3] font-bold tracking-[-0.02em] tabular-nums ${tile.color}`}>{rwf(tile.value)}</span>
                            <span className="text-[13px] text-muted-foreground">{plural(tile.n, "payment")}, {scope}</span>
                        </div>
                    ))}
                </section>

                <div ref={form} className={`relative z-20 transition-[margin] duration-300 ${formOpen ? "" : "-mt-5"}`}>
                    <Collapse open={formOpen} className={formOpen && unfolded ? "[&>div]:!overflow-visible" : ""}>
                        {editing && (
                            <form
                                aria-label="Transaction"
                                onSubmit={(e) => {
                                    e.preventDefault()
                                    saveDraft()
                                }}
                                className="p-[18px] rounded-[20px] bg-[#F7F7F7] flex flex-col gap-3"
                            >
                                <h2 className="text-base font-bold text-foreground">
                                    {editing.mode === "in" ? "Add money in" : editing.mode === "out" ? "Add money out" : editing.mode === "set" ? "Set balance" : editing.row?.note !== undefined ? "Edit expense" : "Edit transaction"}
                                </h2>
                                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                    <label className={FIELD}>
                                        <span className="text-[13px] font-semibold text-muted-foreground">{isBalance ? "What the bank shows, RWF" : "Amount, RWF"}</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            autoComplete="off"
                                            readOnly={editing.row?.kind === "send"}
                                            value={editing.amount}
                                            onChange={(e) => {
                                                const digits = e.target.value.replace(/[^0-9]/g, "")
                                                setDraft({ ...editing, amount: digits ? francs(Math.min(MOST_RWF, Number(digits))) : "" })
                                            }}
                                            className={`${FIELD_INPUT} tabular-nums read-only:text-muted-foreground`}
                                        />
                                    </label>
                                    {!isBalance && (
                                        <>
                                            <label className={FIELD}>
                                                <span className="text-[13px] font-semibold text-muted-foreground">What it was for</span>
                                                <input type="text" autoComplete="off" maxLength={200} value={editing.name} onChange={(e) => setDraft({ ...editing, name: e.target.value })} className={FIELD_INPUT} />
                                            </label>
                                            <label className={FIELD}>
                                                <span className="text-[13px] font-semibold text-muted-foreground">Date</span>
                                                <input type="date" value={editing.date} onChange={(e) => setDraft({ ...editing, date: e.target.value })} className={FIELD_INPUT} />
                                            </label>
                                            {choices.length > 0 && (
                                                <PillMenu
                                                    options={choices.map((c) => ({ id: c, label: c }))}
                                                    value={editing.category}
                                                    onChange={(category) => setDraft({ ...editing, category })}
                                                    label="Category"
                                                    heading="Category"
                                                    className={`${WIDE_MENU} self-center`}
                                                    listClassName={LONG_LIST}
                                                />
                                            )}
                                        </>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center justify-end gap-2">
                                    <span className="flex-[1_1_160px] text-[13px] text-muted-foreground">
                                        {typedBalance !== 0
                                            ? `Adds a correction of ${signed(typedBalance)} RWF`
                                            : editing.row?.kind === "send"
                                                ? `${editing.row.fee} RWF fee. Delete it to put the money back on your phone.`
                                                : editing.row?.note !== undefined
                                                    ? "Changes on Expenses too"
                                                    : ""}
                                    </span>
                                    {editing.row && (
                                        <button type="button" onClick={() => editing.row && remove(editing.row)} className={`${PILL} md:hidden border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                                            Delete
                                        </button>
                                    )}
                                    <button type="button" onClick={() => setDraft(null)} className={`${PILL} border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                                        Cancel
                                    </button>
                                    <button type="submit" disabled={!canSave} className={`${PILL} bg-foreground text-background font-bold hover:bg-foreground/85`}>
                                        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                                        Save
                                    </button>
                                </div>
                            </form>
                        )}
                    </Collapse>
                </div>

                <section aria-label="Transactions" className="rounded-[20px] border border-border bg-card">
                    <div className="relative z-10 p-4 md:px-6 md:py-[18px] flex flex-col gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <label className="flex-[3_1_260px] min-h-11 rounded-full border border-[#B0B0B0] bg-card px-4 flex items-center gap-2.5 focus-within:border-foreground">
                                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                                <input
                                    type="search"
                                    value={filter.query}
                                    onChange={(e) => change({ query: e.target.value }, null)}
                                    placeholder="Name, category or amount"
                                    aria-label="Search transactions"
                                    autoComplete="off"
                                    className="w-full min-w-0 bg-transparent text-[15px] text-foreground placeholder:text-muted-foreground outline-none"
                                />
                            </label>
                            <SegmentedControl options={TYPES} value={filter.type} onChange={pickType} className="w-full md:w-auto" itemClassName="flex-1 md:flex-none px-2 md:px-5 whitespace-nowrap" />
                        </div>
                        <div className="grid grid-cols-2 md:flex md:flex-wrap items-center gap-2.5">
                            <PillMenu options={periods} value={filter.period} onChange={(period) => period !== filter.period && change({ period })} label="Period" heading="Period" className={`${WIDE_MENU} md:w-[190px]`} listClassName={LONG_LIST} />
                            <PillMenu options={categories} value={filter.category} onChange={(category) => category !== filter.category && change({ category })} label="Category" heading="Category" alignEnd className={`${WIDE_MENU} md:w-[190px]`} listClassName={LONG_LIST} />
                            <PillMenu options={SORTS} value={filter.sort} onChange={(sort) => sort !== filter.sort && change({ sort })} label="Sort by" heading="Sort by" className={`${WIDE_MENU} col-span-2 md:hidden`} />
                            <div className="col-span-2 md:flex-1 min-h-11 flex items-center justify-end gap-3">
                                <span role="status" className="text-[13px] font-semibold text-muted-foreground">
                                    <span key={`${trigger}|${filter.sort}`} className="m-pop">{count}</span>
                                </span>
                                {filtered && (
                                    <button type="button" onClick={clear} className="m-pop min-h-11 text-sm font-bold text-foreground underline underline-offset-[3px]">
                                        Clear filters
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className={`hidden ${COLUMNS} px-6 bg-[#FAFAFA] border-y border-[#EBEBEB]`}>
                        {column("date", "Date")}
                        {column("name", "Description")}
                        {column("category", "Category")}
                        {column("amount", "Amount, RWF", "justify-self-end")}
                        <span className="justify-self-end text-[13px] font-semibold text-muted-foreground">Balance after</span>
                        <span className="sr-only">Actions</span>
                    </div>

                    {visible.length === 0 && (
                        <div className="m-rise px-6 py-12 border-t md:border-t-0 border-[#EBEBEB] flex flex-col items-center gap-2.5 text-center">
                            <span className="text-base font-bold text-foreground">{filtered ? "No transactions match" : "No transactions yet"}</span>
                            {filtered && (
                                <button type="button" onClick={clear} className={`${PILL} border border-[#B0B0B0] bg-card hover:bg-[#F7F7F7]`}>
                                    Clear filters
                                </button>
                            )}
                        </div>
                    )}

                    <ul className="overflow-x-clip">
                        {visible.map((row, i) => {
                            const color = row.soon ? "text-muted-foreground" : row.amount > 0 ? "text-[#0F7A52]" : "text-foreground"
                            const coming = turn.way === "next" ? "m-in-next" : turn.way === "prev" ? "m-in-prev" : turn.way === "rise" ? "m-rise" : ""
                            const what = `${row.name}, ${dayLabel(row.date)}`
                            const tags = (
                                <>
                                    <span className="inline-block px-2.5 py-px rounded-full border border-[#B0B0B0] text-xs font-semibold text-foreground whitespace-nowrap">{row.category}</span>
                                    {row.soon && <span className="inline-block px-2 py-px rounded-full bg-[#F2F2F2] text-xs font-semibold text-muted-foreground">Upcoming</span>}
                                </>
                            )
                            return (
                                <li
                                    // The turn is in the key so rows come in again on a filter, sort or page
                                    key={`${row.id}:${turn.n}`}
                                    className={`m-row relative border-t border-[#EBEBEB] md:border-t-0 md:border-b md:last:border-b-0 ${leaving === row.id ? "m-fold-away" : row.id === fresh ? "m-fresh" : coming}`}
                                    style={{ animationDelay: leaving === row.id || row.id === fresh || !coming ? undefined : rise(i, 25).style.animationDelay }}
                                >
                                    {/* Phone: tap the line to change it */}
                                    <div className="md:hidden px-4 py-2.5 min-h-[68px] flex items-center gap-3">
                                        <span aria-hidden="true" className="shrink-0 w-[46px] rounded-xl bg-[#F7F7F7] pt-[7px] pb-1.5 flex flex-col items-center leading-[1.1]">
                                            <span className="text-[17px] font-bold text-foreground">{Number(row.date.slice(8))}</span>
                                            <span className="text-[11px] font-semibold text-muted-foreground">{format(parseISO(row.date), "MMM")}</span>
                                        </span>
                                        <span className="min-w-0 flex-1 flex flex-col items-start gap-1">
                                            <span className="text-[15px] leading-snug font-semibold text-foreground [overflow-wrap:anywhere]">{row.name}</span>
                                            <span className="flex flex-wrap gap-1">{tags}</span>
                                        </span>
                                        <span className="shrink-0 flex flex-col items-end gap-0.5 whitespace-nowrap tabular-nums">
                                            <span className={`text-[15px] font-bold ${color}`}>{signed(row.amount)}</span>
                                            <span className="text-xs text-muted-foreground">{row.soon ? "not yet" : row.after === null ? "" : `after: ${row.after < 0 ? "−" : ""}${francs(Math.abs(row.after))}`}</span>
                                        </span>
                                        <button type="button" onClick={() => openEdit(row)} aria-label={`Edit ${what}`} className="absolute inset-0 active:!scale-100 active:bg-black/5" />
                                    </div>
                                    <div className={`hidden ${COLUMNS} px-6 py-2 min-h-[60px] text-sm`}>
                                        <span className="text-muted-foreground whitespace-nowrap">{dayLabel(row.date)}</span>
                                        <span className="min-w-0 flex flex-col">
                                            <span className="font-semibold text-foreground [overflow-wrap:anywhere]">{row.name}</span>
                                            {row.fee > 0 && <span className="text-[13px] text-muted-foreground">{row.fee} RWF fee</span>}
                                        </span>
                                        <span className="flex flex-wrap gap-1">{tags}</span>
                                        <span className={`justify-self-end font-bold tabular-nums whitespace-nowrap ${color}`}>{signed(row.amount)}</span>
                                        <span className="justify-self-end text-muted-foreground tabular-nums whitespace-nowrap">{row.after === null ? "" : `${row.after < 0 ? "−" : ""}${francs(Math.abs(row.after))}`}</span>
                                        <span className="flex justify-end">
                                            <button type="button" onClick={() => openEdit(row)} aria-label={`Edit ${what}`} className="w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground hover:bg-[#F2F2F2] hover:text-foreground">
                                                <Pencil className="h-4 w-4" />
                                            </button>
                                            <button type="button" onClick={() => remove(row)} disabled={leaving !== null} aria-label={`Delete ${what}`} className="w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground hover:bg-[#F2F2F2] hover:text-foreground">
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                        </span>
                                    </div>
                                </li>
                            )
                        })}
                    </ul>

                    {list.length > 0 && (
                        <div className="relative z-10 px-4 md:px-6 py-3.5 border-t border-[#EBEBEB] flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                            <span>
                                {(current - 1) * pageSize + 1} to {Math.min(current * pageSize, list.length)} of {list.length}
                            </span>
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2">
                                    Rows
                                    <PillMenu
                                        options={PAGE_SIZES.map((n) => ({ id: n, label: String(n) }))}
                                        value={pageSize}
                                        onChange={(n) => {
                                            setPageSize(n)
                                            setPage(1)
                                            play("rise")
                                        }}
                                        label="Rows per page"
                                        above
                                    />
                                </div>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => goToPage(current - 1)} disabled={current === 1} aria-label="Previous page" className={ROUND}>
                                        <ChevronLeft className="h-4 w-4" />
                                    </button>
                                    <span className="font-semibold text-foreground">
                                        Page {current} of {pages}
                                    </span>
                                    <button type="button" onClick={() => goToPage(current + 1)} disabled={current === pages} aria-label="Next page" className={ROUND}>
                                        <ChevronRight className="h-4 w-4" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </section>
            </div>
            <MoveMoney
                move={move}
                open={moveOpen}
                busy={busy}
                error={error}
                code={code}
                phone={phone}
                bankDial={data.bankDial}
                onChange={changeMove}
                onClose={closeMove}
                onYes={sayYes}
                onPutBack={putBack}
            />
            {pill}
        </>
    )
}

export default function BankTransactionsPage() {
    return (
        // The page reads the Earnings view to go back to from the URL
        <Suspense>
            <BankTransactions />
        </Suspense>
    )
}
