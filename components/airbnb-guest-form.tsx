"use client"

// "Add guest details" for an Airbnb "Reserved" stay, inside the Calendar's
// stay card: the host records the guest's name, party size, payout and,
// if wanted, a phone and a note. Airbnb's dates stay as they are. Saving
// sends no email (see POST /api/airbnb-links {action: "details"}).

import { useEffect, useState } from "react"
import { ChevronDown, Loader2, Minus, Plus } from "lucide-react"
import { USD_TO_RWF } from "@/lib/currency"
import { NOTE_MAX } from "@/lib/booking-note"
import { Collapse } from "@/components/admin-motion"
import { amountOf, detailsRequest, formatAmount, GUESTS_MAX, payoutHint, setPriceRwf, type GuestDraft } from "@/lib/airbnb-guest"
import type { DetailsRequest } from "@/lib/airbnb-merge"

// A border that turns black on focus: no ring or shadow around the box
const BOX = "min-w-0 rounded-xl border border-[#B0B0B0] bg-card px-3 py-2 transition-colors duration-200 focus-within:border-foreground"
const LABEL = "text-xs font-semibold text-muted-foreground"
const VALUE = "text-[15px] leading-6 text-foreground"
const ROUND =
    "h-9 w-9 rounded-full border border-[#B0B0B0] flex items-center justify-center text-foreground transition-transform active:scale-95 hover:bg-[#F7F7F7] disabled:opacity-40 disabled:hover:bg-transparent motion-reduce:transition-none motion-reduce:active:scale-100"
const PRESS = "transition-[transform,background-color] duration-150 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"

export function AirbnbGuestForm({
    stay,
    nights,
    initial,
    onDraft,
    onSave,
    onCancel,
}: {
    /** The Airbnb reservation: its house and dates */
    stay: { house: string; start: string; end: string }
    nights: number
    initial: GuestDraft
    /** The name and party size as typed, for the card's heading */
    onDraft: (draft: { name: string; guests: number }) => void
    /** Rejects with the reason it was refused */
    onSave: (body: DetailsRequest) => Promise<void>
    onCancel: () => void
}) {
    const [draft, setDraft] = useState<GuestDraft>(initial)
    const [phoneOpen, setPhoneOpen] = useState(false)
    const [noteOpen, setNoteOpen] = useState(false)
    const [problem, setProblem] = useState<{ field: "name" | "payout" | null; error: string } | null>(null)
    const [saving, setSaving] = useState(false)

    useEffect(() => onDraft({ name: draft.name, guests: draft.guests }), [draft.name, draft.guests]) // eslint-disable-line react-hooks/exhaustive-deps

    const set = (patch: Partial<GuestDraft>) => {
        setDraft((d) => ({ ...d, ...patch }))
        setProblem(null)
    }
    const setPrice = formatAmount(String(setPriceRwf(nights)))
    const changedFromSetPrice = amountOf(draft.payout) !== setPriceRwf(nights)

    const save = async (e: React.FormEvent) => {
        e.preventDefault()
        if (saving) return
        const request = detailsRequest(draft, stay)
        if (!request.ok) {
            setProblem({ field: request.field, error: request.error })
            return
        }
        setSaving(true)
        try {
            await onSave(request.body)
        } catch (err) {
            setProblem({ field: null, error: err instanceof Error ? err.message : "Couldn't save. Try again." })
            setSaving(false)
        }
    }

    const preview = (text: string, empty: string) => text.trim().split("\n")[0] || empty

    return (
        <form onSubmit={save} noValidate className="m-stagger flex flex-col gap-3">
            <label className={`${BOX} flex flex-col ${problem?.field === "name" ? "border-[#C13515]" : ""}`}>
                <span className={LABEL}>Guest name</span>
                <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => set({ name: e.target.value })}
                    placeholder="As on the Airbnb reservation"
                    autoComplete="off"
                    maxLength={120}
                    aria-invalid={problem?.field === "name"}
                    className={`${VALUE} w-full min-w-0 bg-transparent placeholder:text-[#8A8A8A] outline-none`}
                />
            </label>

            <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-sm font-semibold text-foreground">Guests</span>
                <div className="flex items-center gap-3">
                    <button type="button" aria-label="One guest fewer" onClick={() => set({ guests: Math.max(1, draft.guests - 1) })} disabled={draft.guests <= 1} className={ROUND}>
                        <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span aria-live="polite" className="min-w-5 text-center text-[15px] font-semibold text-foreground">
                        {draft.guests}
                    </span>
                    <button type="button" aria-label="One guest more" onClick={() => set({ guests: Math.min(GUESTS_MAX, draft.guests + 1) })} disabled={draft.guests >= GUESTS_MAX} className={ROUND}>
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                </div>
            </div>

            <div className="flex flex-col gap-1">
                <label className={`${BOX} flex flex-col ${problem?.field === "payout" ? "border-[#C13515]" : ""}`}>
                    <span className={LABEL}>Payout</span>
                    <span className="flex items-baseline gap-1">
                        <input
                            type="text"
                            inputMode="numeric"
                            value={draft.payout}
                            onChange={(e) => set({ payout: formatAmount(e.target.value) })}
                            placeholder="0"
                            aria-invalid={problem?.field === "payout"}
                            className={`${VALUE} w-full min-w-0 bg-transparent font-semibold placeholder:text-[#8A8A8A] outline-none`}
                        />
                        <span className="shrink-0 text-xs font-semibold text-muted-foreground">RWF</span>
                    </span>
                </label>
                <div className="flex items-center justify-between gap-2 min-h-8 px-1">
                    <span className="text-xs text-muted-foreground">{payoutHint(draft.payout, nights, USD_TO_RWF)}</span>
                    {changedFromSetPrice && (
                        <button type="button" onClick={() => set({ payout: setPrice })} className={`m-rise shrink-0 min-h-8 px-2.5 rounded-full bg-[#F2F2F2] text-xs font-semibold text-foreground hover:bg-[#EBEBEB] ${PRESS}`}>
                            Use the set price
                        </button>
                    )}
                </div>
            </div>

            <div className="border-y border-[#EBEBEB] flex flex-col">
                <button
                    type="button"
                    aria-expanded={phoneOpen}
                    aria-controls="airbnb-guest-phone"
                    onClick={() => setPhoneOpen((o) => !o)}
                    className="min-h-12 px-1 flex items-center justify-between gap-3 text-sm text-foreground rounded-lg hover:bg-[#F7F7F7] transition-colors"
                >
                    <span className="min-w-0 flex items-baseline gap-2">
                        <span className="font-semibold">Phone</span>
                        {!phoneOpen && <span className="truncate text-muted-foreground">{preview(draft.phone, "Optional")}</span>}
                    </span>
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-300 motion-reduce:transition-none ${phoneOpen ? "rotate-180" : ""}`} />
                </button>
                <Collapse open={phoneOpen} id="airbnb-guest-phone">
                    <div className="pb-3">
                        <label className={`${BOX} flex flex-col`}>
                            <span className="sr-only">Phone</span>
                            <input
                                type="tel"
                                value={draft.phone}
                                onChange={(e) => set({ phone: e.target.value })}
                                placeholder="+250 7XX XXX XXX"
                                autoComplete="off"
                                maxLength={40}
                                className={`${VALUE} w-full min-w-0 bg-transparent placeholder:text-[#8A8A8A] outline-none`}
                            />
                        </label>
                    </div>
                </Collapse>
                <button
                    type="button"
                    aria-expanded={noteOpen}
                    aria-controls="airbnb-guest-note"
                    onClick={() => setNoteOpen((o) => !o)}
                    className="min-h-12 px-1 flex items-center justify-between gap-3 text-sm text-foreground border-t border-[#EBEBEB] rounded-lg hover:bg-[#F7F7F7] transition-colors"
                >
                    <span className="min-w-0 flex items-baseline gap-2">
                        <span className="font-semibold">Note</span>
                        {!noteOpen && <span className="truncate text-muted-foreground">{preview(draft.note, "Only you see it")}</span>}
                    </span>
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-300 motion-reduce:transition-none ${noteOpen ? "rotate-180" : ""}`} />
                </button>
                <Collapse open={noteOpen} id="airbnb-guest-note">
                    <div className="pb-3">
                        <label className={`${BOX} flex flex-col`}>
                            <span className="sr-only">Note, only you see it</span>
                            <textarea
                                value={draft.note}
                                onChange={(e) => set({ note: e.target.value })}
                                maxLength={NOTE_MAX}
                                rows={3}
                                placeholder="Only you see it"
                                className={`${VALUE} w-full resize-y bg-transparent placeholder:text-[#8A8A8A] outline-none`}
                            />
                        </label>
                    </div>
                </Collapse>
            </div>

            {problem && (
                <p role="alert" className="m-rise px-1 text-[13px] font-semibold text-[#C13515]">
                    {problem.error}
                </p>
            )}

            <div className="flex gap-2">
                <button type="button" onClick={onCancel} disabled={saving} className={`flex-1 min-h-11 rounded-full border border-[#B0B0B0] bg-card text-sm font-semibold text-foreground hover:bg-[#F7F7F7] disabled:opacity-45 ${PRESS}`}>
                    Cancel
                </button>
                <button type="submit" disabled={saving} className={`flex-[2] min-h-11 rounded-full bg-foreground text-background text-sm font-bold flex items-center justify-center gap-2 hover:bg-foreground/85 disabled:opacity-60 ${PRESS}`}>
                    {saving && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                    {saving ? "Saving…" : "Save details"}
                </button>
            </div>
            <p className="text-center text-xs text-muted-foreground">Saving sends no email to the guest.</p>
        </form>
    )
}
