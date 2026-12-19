// The host's own note on a booking: kept in the back office, never shown to
// the guest and never put in an email (unlike the guest's special requests).

export const NOTE_MAX = 2000

/** A note as it is saved: trimmed. Null when it is not text or is longer than NOTE_MAX. */
export function cleanNote(value: unknown): string | null {
    if (typeof value !== "string") return null
    const note = value.trim()
    return note.length > NOTE_MAX ? null : note
}
