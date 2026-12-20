// The Calendar's "Add guest details" form for an Airbnb "Reserved" stay:
// what it starts with, and what it sends. Kept apart from the component so
// the rules can be tested alone. Saving goes to POST /api/airbnb-links
// {action: "details"} (see postDetails); no email goes out.

import { ADMIN_NIGHTLY_PRICE_RWF } from "./currency"
import type { DetailsRequest } from "./airbnb-merge"

export const GUESTS_MAX = 20

export interface GuestDraft {
    name: string
    guests: number
    phone: string
    /** As typed, with thousands separators: "225,000" */
    payout: string
    note: string
}

/** What Add booking calls the set price, for these nights. */
export const setPriceRwf = (nights: number) => ADMIN_NIGHTLY_PRICE_RWF * Math.max(nights, 1)

/** Digits only, grouped: "225000" and "225 000 RWF" both read "225,000"; nothing typed reads "". */
export function formatAmount(text: string): string {
    const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 10)
    return digits ? Number(digits).toLocaleString("en-US") : ""
}

export const amountOf = (text: string) => Number(text.replace(/\D/g, "")) || 0

/**
 * The form's first values. A stay recorded before starts with what was saved;
 * a new one with no name, 1 guest and the set price for its nights.
 */
export function initialDraft(
    saved: { guestName: string; guests: number; guestPhone: string; totalRwf: number; note?: string } | null,
    nights: number
): GuestDraft {
    if (saved) {
        return {
            name: saved.guestName,
            guests: saved.guests,
            phone: saved.guestPhone,
            payout: formatAmount(String(Math.round(saved.totalRwf))),
            note: saved.note ?? "",
        }
    }
    return { name: "", guests: 1, phone: "", payout: formatAmount(String(setPriceRwf(nights))), note: "" }
}

/** The line under the payout: the set price while it is used, otherwise what was typed in dollars. */
export function payoutHint(payout: string, nights: number, usdRate: number): string {
    const n = amountOf(payout)
    if (n === setPriceRwf(nights)) return `Set price · ${nights} × ${ADMIN_NIGHTLY_PRICE_RWF.toLocaleString("en-US")} RWF`
    if (n > 0) return `≈ $${Math.round(n / usdRate).toLocaleString("en-US")} · what Airbnb paid you`
    return "What Airbnb paid you"
}

/** The request to send, or why it can't be sent yet. */
export function detailsRequest(
    draft: GuestDraft,
    stay: { house: string; start: string; end: string }
): { ok: true; body: DetailsRequest } | { ok: false; field: "name" | "payout"; error: string } {
    const name = draft.name.trim()
    if (!name) return { ok: false, field: "name", error: "Add the guest's name to save." }
    const totalRwf = amountOf(draft.payout)
    if (!(totalRwf > 0)) return { ok: false, field: "payout", error: "Add the payout to save." }
    return {
        ok: true,
        body: {
            house: stay.house,
            start: stay.start,
            end: stay.end,
            guestName: name,
            guests: Math.min(Math.max(Math.round(draft.guests) || 1, 1), GUESTS_MAX),
            guestPhone: draft.phone.trim(),
            totalRwf,
            note: draft.note.trim(),
        },
    }
}
