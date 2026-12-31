"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { AdminModal } from "@/components/admin-modal"
import { AdminSheet, useNarrow } from "@/components/admin-sheet"
import { BANK_FEE_RWF, MOST_RWF, bankDialFor, codeDial, telHref } from "@/lib/money"

// Moving money: MoMo code → phone → bank. The phone dials, and the back office
// can't see MoMo, so nothing is saved before "Yes".

export type MoveStep = "code" | "out" | "came" | "send" | "bank" | "done"
/** One payment being made. Its id goes with every try, so it is saved once. */
export interface Move {
    step: MoveStep
    id: string
    amount: number
}

const francs = (n: number) => Math.round(n).toLocaleString("en-US")
export const newMoveId = () => `MM-${crypto.randomUUID()}`

const WHEELS = [8, 7, 6, -2, 5, 4, 3, -1, 2, 1, 0]
/** A figure whose digits roll to their new place; it takes the size of the text around it. */
export function Reel({ value }: { value: number }) {
    const n = Math.min(999_999_999, Math.abs(Math.round(value)))
    const long = String(n).length
    return (
        <span className="block">
            <span className="sr-only">{`${value < 0 ? "−" : ""}${francs(n)} RWF`}</span>
            <span aria-hidden="true" className="m-reel">
                {value < 0 && "−"}
                {WHEELS.map((p, i) =>
                    p < 0 ? (
                        <span key={p} data-comma="" data-on={long > -p * 3 || undefined}>
                            ,
                        </span>
                    ) : (
                        <span key={p} data-on={long > p || undefined}>
                            <span style={{ transform: `translateY(${-1.3 * (Math.floor(n / 10 ** p) % 10)}em)`, transitionDelay: `${i * 25}ms` }}>
                                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                                    <i key={d}>{d}</i>
                                ))}
                            </span>
                        </span>
                    )
                )}
                <small className="pl-1 text-[0.6em] font-semibold opacity-75 tracking-normal">RWF</small>
            </span>
        </span>
    )
}

// ---------------------------------------------- a payment dialled, not answered yet
//
// The phone may let the page go while MoMo is open: kept on this device, so the
// question is asked again when the page comes back.

const PENDING = "velstays:move"
const PENDING_MS = 12 * 3_600_000
export function rememberMove(move: Move | null) {
    try {
        if (move && (move.step === "came" || move.step === "bank")) localStorage.setItem(PENDING, JSON.stringify({ ...move, at: Date.now() }))
        else localStorage.removeItem(PENDING)
    } catch {
        // private browsing: it is only a convenience
    }
}
/** The payment to ask about again: one from the last 12 hours, not saved yet, that the money there still allows. */
export function recallMove(saved: string | null, now: number, has: (id: string) => boolean, code: number | null, phone: number): Move | null {
    try {
        const m = JSON.parse(saved ?? "null")
        if (!m || typeof m.id !== "string" || !Number.isInteger(m.amount) || !(m.amount > 0) || !(now - m.at < PENDING_MS) || has(m.id)) return null
        const fits = m.step === "came" ? m.amount <= (code ?? 0) : m.step === "bank" ? m.amount + BANK_FEE_RWF <= phone : false
        return fits ? { step: m.step, id: m.id, amount: m.amount } : null
    } catch {
        return null
    }
}
export const savedMove = () => {
    try {
        return localStorage.getItem(PENDING)
    } catch {
        return null
    }
}

const BIG = "w-full min-h-[52px] px-5 rounded-xl bg-foreground text-background text-base font-bold flex items-center justify-center text-center hover:bg-foreground/85 disabled:opacity-35"
const PLAIN = "w-full min-h-[52px] -mt-1 px-5 rounded-xl border border-[#B0B0B0] bg-card text-base font-semibold text-foreground hover:bg-[#F7F7F7] disabled:opacity-45"
const LINK = "min-h-6 font-semibold text-foreground underline underline-offset-[3px]"

const Step = ({ on, children }: { on: boolean; children: ReactNode }) => (
    <div className="m-step" data-on={on || undefined} inert={!on}>
        <div>
            <div className="flex flex-col gap-3.5 px-1 pt-1 pb-6">{children}</div>
        </div>
    </div>
)
const Heading = ({ n, children }: { n: 1 | 2; children: ReactNode }) => (
    <div>
        <span className="text-[13px] font-semibold text-muted-foreground">Step {n} of 2</span>
        <h3 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-foreground">{children}</h3>
    </div>
)

/** Where the money is: the amount glides along the line from the code to the phone to the bank. */
function Rail({ step, amount }: { step: MoveStep; amount: number }) {
    const at = { code: 0, out: 0, came: 25, send: 50, bank: 75, done: 100 }[step]
    const stop = (from: number) => `absolute top-[13px] w-2.5 h-2.5 rounded-full border-2 transition-colors duration-300 delay-300 ${at >= from ? "bg-foreground border-foreground" : "bg-card border-[#B0B0B0]"}`
    const name = (here: number) => (at === here ? "font-bold text-foreground" : "font-medium text-muted-foreground")
    return (
        <div aria-hidden="true" className="mx-1 mt-2 mb-3.5">
            <div className="relative h-9">
                <span className="absolute left-1 right-1 top-[17px] h-0.5 rounded-full bg-[#DEDEDE]" />
                <span className="m-trail absolute left-1 right-1 top-[17px] h-0.5 rounded-full bg-foreground" style={{ transform: `scaleX(${at / 100})` }} />
                <span className={`${stop(0)} left-0`} />
                <span className={`${stop(50)} left-[calc(50%-5px)]`} />
                <span className={`${stop(100)} right-0`} />
                <span
                    className={`m-coin absolute top-0 h-9 px-3.5 rounded-full text-white text-sm font-bold tabular-nums flex items-center whitespace-nowrap ring-4 ring-card ${at === 100 ? "bg-[#0F7A52]" : "bg-foreground"}`}
                    style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}
                >
                    {francs(amount)}
                </span>
            </div>
            <div className="mt-1.5 grid grid-cols-3 text-[13px]">
                <span className={name(0)}>MoMo code</span>
                <span className={`text-center ${name(50)}`}>Your phone</span>
                <span className={`text-right ${name(100)}`}>Bank</span>
            </div>
        </div>
    )
}

export function AmountField({ label, value, max = MOST_RWF, onChange }: { label: string; value: number | null; max?: number; onChange: (value: number | null) => void }) {
    return (
        <label className="rounded-2xl border border-[#B0B0B0] bg-card px-[18px] py-3 flex flex-col gap-0.5 cursor-text focus-within:border-foreground">
            <span className="text-[13px] font-semibold text-muted-foreground">{label}</span>
            <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={value === null ? "" : francs(value)}
                onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, "")
                    onChange(digits ? Math.min(max, Number(digits)) : null)
                }}
                className="w-full bg-transparent text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-foreground tabular-nums outline-none"
            />
        </label>
    )
}

export interface MoveMoneyProps {
    move: Move
    open: boolean
    busy: boolean
    error: string
    /** What is on the code (null: never typed) and on the phone, as saved */
    code: number | null
    phone: number
    bankDial: string | null
    onChange: (move: Move) => void
    onClose: () => void
    /** "Yes, it came" / "Yes, it is in" / the balance typed / put back: saved by the page */
    onYes: () => void
    onPutBack: () => void
}

/** The steps, one at a time. `phoneDials`: this device can dial; otherwise the code is shown to copy. */
export function MoveSteps({ move, phoneDials, busy, error, code, phone, bankDial, onChange, onClose, onYes, onPutBack }: Omit<MoveMoneyProps, "open"> & { phoneDials: boolean }) {
    const { step, amount } = move
    const [typed, setTyped] = useState(true)
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        setTyped(true)
        setCopied(false)
    }, [step])
    const onCode = Math.max(0, code ?? 0)
    const canSend = Math.max(0, phone - BANK_FEE_RWF)
    const rwf = `${francs(amount)} RWF`
    const set = (value: number | null) => {
        setTyped(value !== null)
        onChange({ ...move, amount: value ?? 0 })
    }
    // Dialled again, it is another payment
    const go = (to: MoveStep) => onChange({ ...move, step: to, ...(to === "out" || to === "send" ? { id: newMoveId() } : {}) })
    const toBank = bankDialFor(bankDial, amount)
    const half = Math.round(onCode / 2)

    const oops = (on: boolean) => on && error && <p role="alert" className="text-sm font-semibold text-[#C13515]">{error}</p>
    const dials = (dial: string) =>
        phoneDials && (
            <div className="rounded-[14px] bg-[#F7F7F7] px-4 py-3.5 flex items-center justify-between gap-3 text-[13px] font-semibold">
                <span className="shrink-0 text-muted-foreground">Your phone dials</span>
                <span className="text-right text-foreground [overflow-wrap:anywhere]">{dial}</span>
            </div>
        )
    const toCopy = (dial: string) =>
        !phoneDials && (
            <div className="rounded-2xl bg-[#F7F7F7] py-3.5 pl-[18px] pr-3.5 flex items-center justify-between gap-3">
                <span className="text-[17px] font-bold tracking-[-0.01em] text-foreground [overflow-wrap:anywhere]">{dial}</span>
                <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(dial).then(() => setCopied(true), () => {})}
                    className="shrink-0 min-h-11 px-4 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold hover:bg-[#F7F7F7]"
                >
                    {copied ? "Copied" : "Copy"}
                </button>
            </div>
        )
    // On a phone it opens the dialler; on a laptop the next step shows the code
    const dialler = (label: string, dial: string | null, ok: boolean, next: MoveStep) =>
        phoneDials && dial && ok ? (
            <a href={telHref(dial)} onClick={() => go(next)} className={BIG}>
                {label}
            </a>
        ) : (
            <button type="button" disabled={!ok} onClick={() => go(next)} className={BIG}>
                {label}
            </button>
        )
    const question = (words: string) => (
        <div className="pt-2.5 pb-1.5 flex flex-col gap-1.5 text-center">
            <span className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-foreground text-balance">{words}</span>
            <span className="text-[15px] text-muted-foreground">Check the MoMo message first.</span>
        </div>
    )

    return (
        <div>
            {step !== "code" && <Rail step={step} amount={amount} />}
            <Step on={step === "code"}>
                <AmountField label="On the MoMo code now, in RWF" value={typed ? amount : null} onChange={set} />
                {oops(step === "code")}
                <button type="button" disabled={busy || !typed} onClick={onYes} className={BIG}>
                    Save the balance
                </button>
            </Step>
            <Step on={step === "out"}>
                <Heading n={1}>Take it out of the code</Heading>
                <AmountField label="How much, in RWF" value={typed ? amount : null} max={onCode} onChange={set} />
                <div role="group" aria-label="How much" className="relative grid grid-cols-2 p-1 rounded-full bg-[#F7F7F7]">
                    <span
                        aria-hidden="true"
                        className="absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/2)] rounded-full bg-foreground transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.3,1.25,0.4,1)]"
                        style={{ opacity: amount > 0 && (amount === half || amount === onCode) ? 1 : 0, transform: amount === onCode ? "translateX(100%)" : "none" }}
                    />
                    {[
                        { label: "Half", value: half, on: amount === half && amount !== onCode },
                        { label: "All of it", value: onCode, on: amount === onCode },
                    ].map((choice) => (
                        <button
                            key={choice.label}
                            type="button"
                            aria-pressed={choice.on && amount > 0}
                            onClick={() => set(choice.value)}
                            className={`relative min-h-11 rounded-full text-sm font-semibold ${choice.on && amount > 0 ? "text-background" : "text-foreground"}`}
                        >
                            {choice.label}
                        </button>
                    ))}
                </div>
                {dials(codeDial(amount))}
                <p className="text-[13px] text-muted-foreground">
                    {francs(onCode - amount)} RWF stays on the code.{" "}
                    <button type="button" onClick={() => onChange({ step: "code", id: newMoveId(), amount: onCode })} className={LINK}>
                        Balance not right?
                    </button>
                </p>
                {dialler(`Take out ${rwf}`, codeDial(amount), amount > 0, "came")}
            </Step>
            <Step on={step === "came"}>
                {toCopy(codeDial(amount))}
                {question(`Did ${rwf} reach your phone?`)}
                {oops(step === "came")}
                <button type="button" disabled={busy} onClick={onYes} className={BIG}>
                    Yes, it came
                </button>
                <button type="button" disabled={busy} onClick={() => go("out")} className={PLAIN}>
                    No, dial again
                </button>
            </Step>
            <Step on={step === "send"}>
                <Heading n={2}>Send it to the bank</Heading>
                <AmountField label="How much, in RWF" value={typed ? amount : null} max={canSend} onChange={set} />
                {toBank ? dials(toBank) : <p className="text-sm text-muted-foreground">The bank’s code is not saved. Send it on MoMo yourself, then come back here.</p>}
                <p className="text-[13px] text-muted-foreground">
                    {BANK_FEE_RWF} RWF fee. {francs(Math.max(0, canSend - amount))} RWF stays on your phone.{" "}
                    <button type="button" disabled={busy} onClick={onPutBack} className={LINK}>
                        Put it back on the code
                    </button>
                </p>
                {oops(step === "send")}
                {dialler(`Send ${rwf}`, toBank, amount > 0 && !busy, "bank")}
                <button type="button" onClick={onClose} className={PLAIN}>
                    Later
                </button>
            </Step>
            <Step on={step === "bank"}>
                {toBank && toCopy(toBank)}
                {question(`Did ${rwf} reach the bank?`)}
                {oops(step === "bank")}
                <button type="button" disabled={busy} onClick={onYes} className={BIG}>
                    Yes, it is in
                </button>
                <button type="button" disabled={busy} onClick={() => go("send")} className={PLAIN}>
                    No, dial again
                </button>
            </Step>
            <Step on={step === "done"}>
                {step === "done" && (
                    <div role="status" className="pt-4 pb-3 flex flex-col items-center gap-3.5 text-center">
                        <span className="m-check w-[72px] h-[72px] rounded-full bg-[#0F7A52] text-white flex items-center justify-center">
                            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
                            </svg>
                        </span>
                        <span className="text-[22px] font-bold tracking-[-0.02em] text-foreground">{rwf} is in the bank</span>
                    </div>
                )}
            </Step>
        </div>
    )
}

/** Up from the bottom on a phone, a dialog on a laptop. */
export function MoveMoney({ open, ...steps }: MoveMoneyProps) {
    const narrow = useNarrow()
    const title = steps.move.step === "code" ? "Your balance" : "Move to the bank"
    return narrow ? (
        <AdminSheet open={open} onClose={steps.onClose} label={title} title={title}>
            <MoveSteps {...steps} phoneDials />
        </AdminSheet>
    ) : (
        <AdminModal open={open} onClose={steps.onClose} labelledBy="move-money" title={title} width="max-w-[440px]" animated>
            <div className="px-4 pt-3">
                <MoveSteps {...steps} phoneDials={false} />
            </div>
        </AdminModal>
    )
}

/** The amount on a white pill, across the page from one card to another. */
export function useFly() {
    const el = useRef<HTMLSpanElement>(null)
    const [text, setText] = useState("")
    const run = useRef<{ from: Element; to: Element } | null>(null)
    useEffect(() => {
        const at = run.current
        const pill = el.current
        run.current = null
        if (!at || !pill?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
        const [a, b, w, h] = [at.from.getBoundingClientRect(), at.to.getBoundingClientRect(), pill.offsetWidth, pill.offsetHeight]
        const spot = (r: DOMRect, up: number, scale: number) =>
            `translate(${r.left + Math.min(r.width, 190) / 2 - w / 2}px, ${r.top + Math.min(r.height, 100) / 2 - h / 2 - up}px) scale(${scale})`
        pill.animate(
            [
                { opacity: 0, transform: spot(a, 0, 0.8) },
                { opacity: 1, transform: spot(a, 6, 1), offset: 0.17 },
                { opacity: 1, transform: spot(b, 6, 1), offset: 0.76 },
                { opacity: 0, transform: spot(b, 0, 0.65) },
            ],
            { duration: 900, easing: "cubic-bezier(0.32, 0.72, 0, 1)" }
        )
    }, [text])
    const fly = (amount: number, from: Element | null, to: Element | null) => {
        if (!from || !to) return
        run.current = { from, to }
        // A trailing space on every other flight: the same amount twice still flies
        setText((t) => (t === francs(amount) ? `${francs(amount)} ` : francs(amount)))
    }
    const pill = (
        <span ref={el} aria-hidden="true" className="fixed left-0 top-0 z-30 px-3.5 py-1.5 rounded-full bg-card text-sm font-bold text-foreground shadow-[0_8px_22px_rgba(0,0,0,0.24)] pointer-events-none opacity-0">
            {text}
        </span>
    )
    return { fly, pill }
}
