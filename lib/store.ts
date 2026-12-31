import { db, type Db } from "@/lib/db"
import type { Booking } from "@/app/api/bookings/route"
import type { GuideAccessEntry } from "@/app/api/guide-access/route"
import type { Expense } from "@/lib/expenses"
import type { PersonalExpense, StipendMonth } from "@/lib/personal"
import type { MoneyMove } from "@/lib/money"
import type { AdminNotification, NotificationDraft } from "@/lib/notifications"

// All reads and writes of app data. Every function takes an optional `tx` so
// it can join a transaction (see `transaction` in lib/db.ts).

// ── Bookings ──────────────────────────────────────────────────

const BOOKING_COLUMNS = `
    id, house, house_name AS "houseName", guest_name AS "guestName",
    guest_email AS "guestEmail", guest_phone AS "guestPhone",
    check_in AS "checkIn", check_out AS "checkOut", nights, free_nights AS "freeNights", guests,
    price_per_night AS "pricePerNight", cleaning_fee AS "cleaningFee",
    service_fee AS "serviceFee", total, total_rwf AS "totalRwf",
    momo_transaction_id AS "momoTransactionId", special_requests AS "specialRequests",
    note, status, source, created_at AS "createdAt"`

function toBooking(row: any): Booking {
    const { source, createdAt, ...rest } = row
    return {
        ...rest,
        createdAt: createdAt.toISOString(),
        // absent on website bookings
        ...(source ? { source } : {}),
    }
}

/** Bookings, newest first. */
export async function listBookings(
    filter: { house?: string | null; status?: string | null } = {},
    tx: Db = db
): Promise<Booking[]> {
    const { rows } = await tx.query(
        `SELECT ${BOOKING_COLUMNS} FROM bookings
         WHERE ($1::text IS NULL OR house = $1) AND ($2::text IS NULL OR status = $2)
         ORDER BY created_at DESC`,
        [filter.house || null, filter.status || null]
    )
    return rows.map(toBooking)
}

/** Insert a booking; its id ("BK-023") and createdAt are assigned here. */
export async function insertBooking(data: Omit<Booking, "id" | "createdAt">, tx: Db = db): Promise<Booking> {
    const seq = await tx.query(`SELECT nextval('booking_number_seq') AS n`)
    const id = `BK-${String(seq.rows[0].n).padStart(3, "0")}`
    const { rows } = await tx.query(
        `INSERT INTO bookings (
            id, house, house_name, guest_name, guest_email, guest_phone, check_in, check_out,
            nights, guests, price_per_night, cleaning_fee, service_fee, total, total_rwf,
            momo_transaction_id, special_requests, status, source, free_nights, note
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
        RETURNING ${BOOKING_COLUMNS}`,
        [
            id, data.house, data.houseName, data.guestName, data.guestEmail, data.guestPhone,
            data.checkIn, data.checkOut, data.nights, data.guests, data.pricePerNight,
            data.cleaningFee, data.serviceFee, data.total, data.totalRwf,
            data.momoTransactionId, data.specialRequests, data.status, data.source ?? null, data.freeNights ?? 0,
            data.note ?? "",
        ]
    )
    return toBooking(rows[0])
}

/** Change a booking's status. Returns null when the booking does not exist. */
export async function setBookingStatus(
    id: string,
    status: Booking["status"],
    tx: Db = db
): Promise<{ booking: Booking; previousStatus: Booking["status"] } | null> {
    const current = await tx.query(`SELECT status FROM bookings WHERE id = $1 FOR UPDATE`, [id])
    if (current.rows.length === 0) return null
    const { rows } = await tx.query(
        `UPDATE bookings SET status = $2 WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`,
        [id, status]
    )
    return { booking: toBooking(rows[0]), previousStatus: current.rows[0].status }
}

/** One booking, locked until the transaction ends. Null when it does not exist. */
export async function getBookingForUpdate(id: string, tx: Db): Promise<Booking | null> {
    const { rows } = await tx.query(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1 FOR UPDATE`, [id])
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/** Move a booking to other dates; its nights, free nights and amounts are set with them. Null when it does not exist. */
export async function setBookingStay(
    id: string,
    stay: Pick<Booking, "checkIn" | "checkOut" | "nights" | "total" | "totalRwf"> & { freeNights: number },
    tx: Db = db
): Promise<Booking | null> {
    const { rows } = await tx.query(
        `UPDATE bookings SET check_in = $2, check_out = $3, nights = $4, free_nights = $5, total = $6, total_rwf = $7
         WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`,
        [id, stay.checkIn, stay.checkOut, stay.nights, stay.freeNights, stay.total, stay.totalRwf]
    )
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/** Set the guest's name and party size. Null when the booking does not exist. */
export async function setBookingGuest(id: string, guest: Pick<Booking, "guestName" | "guests">, tx: Db = db): Promise<Booking | null> {
    const { rows } = await tx.query(
        `UPDATE bookings SET guest_name = $2, guests = $3 WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`,
        [id, guest.guestName, guest.guests]
    )
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/** Set the guest's name, phone and email. Null when the booking does not exist. */
export async function setBookingContact(
    id: string,
    contact: Pick<Booking, "guestName" | "guestPhone" | "guestEmail">,
    tx: Db = db
): Promise<Booking | null> {
    const { rows } = await tx.query(
        `UPDATE bookings SET guest_name = $2, guest_phone = $3, guest_email = $4 WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`,
        [id, contact.guestName, contact.guestPhone, contact.guestEmail]
    )
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/**
 * Set what the host records for a guest booked on Airbnb: name, party size,
 * phone, note and payout (with its nightly price). Dates stay. Null when the
 * booking does not exist.
 */
export async function setBookingDetails(
    id: string,
    details: Pick<Booking, "guestName" | "guests" | "guestPhone" | "note" | "pricePerNight" | "total" | "totalRwf">,
    tx: Db = db
): Promise<Booking | null> {
    const { rows } = await tx.query(
        `UPDATE bookings SET guest_name = $2, guests = $3, guest_phone = $4, note = $5, price_per_night = $6, total = $7, total_rwf = $8
         WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`,
        [id, details.guestName, details.guests, details.guestPhone, details.note, details.pricePerNight, details.total, details.totalRwf]
    )
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/** Set the host's note on a booking. Null when the booking does not exist. */
export async function setBookingNote(id: string, note: string, tx: Db = db): Promise<Booking | null> {
    const { rows } = await tx.query(`UPDATE bookings SET note = $2 WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`, [id, note])
    return rows.length > 0 ? toBooking(rows[0]) : null
}

/** Remove a booking. Returns it, or null when it does not exist. */
export async function deleteBooking(id: string, tx: Db = db): Promise<Booking | null> {
    const { rows } = await tx.query(`DELETE FROM bookings WHERE id = $1 RETURNING ${BOOKING_COLUMNS}`, [id])
    return rows.length > 0 ? toBooking(rows[0]) : null
}

// ── Blocked dates ─────────────────────────────────────────────

const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)

/** Blocked "yyyy-MM-dd" dates of one house, sorted. */
export async function getBlockedDates(house: string, tx: Db = db): Promise<string[]> {
    const { rows } = await tx.query(`SELECT date FROM blocked_dates WHERE house = $1 ORDER BY date`, [house])
    return rows.map((r) => r.date)
}

/** Blocked dates of every house: { "house-23": ["2026-10-05", ...] } */
export async function getAllBlockedDates(tx: Db = db): Promise<Record<string, string[]>> {
    const { rows } = await tx.query(`SELECT house, date FROM blocked_dates ORDER BY house, date`)
    const result: Record<string, string[]> = {}
    for (const row of rows) {
        (result[row.house] ||= []).push(row.date)
    }
    return result
}

export async function blockDates(house: string, dates: string[], tx: Db = db): Promise<void> {
    await tx.query(
        `INSERT INTO blocked_dates (house, date) SELECT $1, unnest($2::date[]) ON CONFLICT DO NOTHING`,
        [house, dates.filter(isDate)]
    )
}

export async function unblockDates(house: string, dates: string[], tx: Db = db): Promise<void> {
    await tx.query(`DELETE FROM blocked_dates WHERE house = $1 AND date = ANY($2::date[])`, [
        house,
        dates.filter(isDate),
    ])
}

// ── House guide access ────────────────────────────────────────

const GUIDE_COLUMNS = `code, label, source, booking_id AS "bookingId", created_at AS "createdAt"`

function toGuideAccess(row: any): GuideAccessEntry {
    return {
        code: row.code,
        label: row.label,
        source: row.source,
        ...(row.bookingId ? { bookingId: row.bookingId } : {}),
        createdAt: row.createdAt.toISOString(),
    }
}

/** Access codes, oldest first. */
export async function listGuideAccess(tx: Db = db): Promise<GuideAccessEntry[]> {
    const { rows } = await tx.query(`SELECT ${GUIDE_COLUMNS} FROM guide_access ORDER BY created_at, code`)
    return rows.map(toGuideAccess)
}

export async function findGuideAccess(code: string, tx: Db = db): Promise<GuideAccessEntry | null> {
    const { rows } = await tx.query(`SELECT ${GUIDE_COLUMNS} FROM guide_access WHERE code = $1`, [code])
    return rows.length > 0 ? toGuideAccess(rows[0]) : null
}

/** Add an access code. Returns null when the code already exists. */
export async function addGuideAccess(
    entry: Omit<GuideAccessEntry, "createdAt">,
    tx: Db = db
): Promise<GuideAccessEntry | null> {
    const { rows } = await tx.query(
        `INSERT INTO guide_access (code, label, source, booking_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO NOTHING RETURNING ${GUIDE_COLUMNS}`,
        [entry.code, entry.label, entry.source, entry.bookingId ?? null]
    )
    return rows.length > 0 ? toGuideAccess(rows[0]) : null
}

/** Rename an access code. Returns null when the code does not exist. */
export async function setGuideAccessLabel(code: string, label: string, tx: Db = db): Promise<GuideAccessEntry | null> {
    const { rows } = await tx.query(
        `UPDATE guide_access SET label = $2 WHERE code = $1 RETURNING ${GUIDE_COLUMNS}`,
        [code, label]
    )
    return rows.length > 0 ? toGuideAccess(rows[0]) : null
}

/** Delete the given codes, or every code when `codes` is "all". Returns how many were deleted. */
export async function deleteGuideAccess(codes: string[] | "all", tx: Db = db): Promise<number> {
    const result =
        codes === "all"
            ? await tx.query(`DELETE FROM guide_access`)
            : await tx.query(`DELETE FROM guide_access WHERE code = ANY($1::text[])`, [codes])
    return result.rowCount ?? 0
}

/** Remove a code only if it was added by this booking. */
export async function deleteGuideAccessOfBooking(code: string, bookingId: string, tx: Db = db): Promise<void> {
    await tx.query(`DELETE FROM guide_access WHERE code = $1 AND source = 'booking' AND booking_id = $2`, [
        code,
        bookingId,
    ])
}

// ── Expenses ──────────────────────────────────────────────────

const EXPENSE_COLUMNS = `id, house, category, amount_rwf AS "amountRwf", date, note, created_at AS "createdAt"`

function toExpense(row: any): Expense {
    return { ...row, createdAt: row.createdAt.toISOString() }
}

/** Expenses, newest first: by expense date, then by when it was recorded. */
export async function listExpenses(tx: Db = db): Promise<Expense[]> {
    const { rows } = await tx.query(`SELECT ${EXPENSE_COLUMNS} FROM expenses ORDER BY date DESC, created_at DESC`)
    return rows.map(toExpense)
}

export async function insertExpense(expense: Omit<Expense, "createdAt">, tx: Db = db): Promise<Expense> {
    const { rows } = await tx.query(
        `INSERT INTO expenses (id, house, category, amount_rwf, date, note) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${EXPENSE_COLUMNS}`,
        [expense.id, expense.house, expense.category, expense.amountRwf, expense.date, expense.note]
    )
    return toExpense(rows[0])
}

/** The expenses with these ids, locked until the transaction ends. */
export async function getExpensesForUpdate(ids: string[], tx: Db): Promise<Expense[]> {
    const { rows } = await tx.query(`SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE id = ANY($1::text[]) FOR UPDATE`, [ids])
    return rows.map(toExpense)
}

/** Sets an expense's category, note, amount and date; its house and id stay. */
export async function updateExpense(
    expense: Pick<Expense, "id" | "category" | "note" | "amountRwf" | "date">,
    tx: Db = db
): Promise<Expense | null> {
    const { rows } = await tx.query(
        `UPDATE expenses SET category = $2, note = $3, amount_rwf = $4, date = $5 WHERE id = $1 RETURNING ${EXPENSE_COLUMNS}`,
        [expense.id, expense.category, expense.note, expense.amountRwf, expense.date]
    )
    return rows[0] ? toExpense(rows[0]) : null
}

/** Returns false when the expense does not exist. */
export async function deleteExpense(id: string, tx: Db = db): Promise<boolean> {
    const result = await tx.query(`DELETE FROM expenses WHERE id = $1`, [id])
    return (result.rowCount ?? 0) > 0
}

/**
 * Deletes an expense and every per-house share of it: the rows whose id is
 * `id` or starts with `id-`. Returns how many rows went.
 */
export async function deleteExpensesByPrefix(id: string, tx: Db = db): Promise<number> {
    const result = await tx.query(`DELETE FROM expenses WHERE id = $1 OR id LIKE $1 || '-%'`, [id])
    return result.rowCount ?? 0
}

/** Total spent, every house together, on the days from `from` up to but not including `until`. */
export async function sumExpenses(from: string, until: string, tx: Db = db): Promise<number> {
    const { rows } = await tx.query(
        `SELECT COALESCE(SUM(amount_rwf), 0)::bigint AS total FROM expenses WHERE date >= $1 AND date < $2`,
        [from, until]
    )
    return Number(rows[0].total)
}

// ── Personal money (kept apart from business expenses) ────────

const PERSONAL_COLUMNS = `id, amount_rwf AS "amountRwf", date, note, created_at AS "createdAt"`

function toPersonalExpense(row: any): PersonalExpense {
    return { ...row, createdAt: row.createdAt.toISOString() }
}

/** Personal expenses, newest first: by date, then by when they were recorded. */
export async function listPersonalExpenses(tx: Db = db): Promise<PersonalExpense[]> {
    const { rows } = await tx.query(`SELECT ${PERSONAL_COLUMNS} FROM personal_expenses ORDER BY date DESC, created_at DESC`)
    return rows.map(toPersonalExpense)
}

export async function insertPersonalExpense(expense: Omit<PersonalExpense, "createdAt">, tx: Db = db): Promise<PersonalExpense> {
    const { rows } = await tx.query(
        `INSERT INTO personal_expenses (id, amount_rwf, date, note) VALUES ($1, $2, $3, $4) RETURNING ${PERSONAL_COLUMNS}`,
        [expense.id, expense.amountRwf, expense.date, expense.note]
    )
    return toPersonalExpense(rows[0])
}

/** Sets a personal expense's amount, date and note; its id stays. Null when it does not exist. */
export async function updatePersonalExpense(
    expense: Pick<PersonalExpense, "id" | "amountRwf" | "date" | "note">,
    tx: Db = db
): Promise<PersonalExpense | null> {
    const { rows } = await tx.query(
        `UPDATE personal_expenses SET amount_rwf = $2, date = $3, note = $4 WHERE id = $1 RETURNING ${PERSONAL_COLUMNS}`,
        [expense.id, expense.amountRwf, expense.date, expense.note]
    )
    return rows[0] ? toPersonalExpense(rows[0]) : null
}

/** Returns false when the personal expense does not exist. */
export async function deletePersonalExpense(id: string, tx: Db = db): Promise<boolean> {
    const result = await tx.query(`DELETE FROM personal_expenses WHERE id = $1`, [id])
    return (result.rowCount ?? 0) > 0
}

/** The months whose stipend was changed, oldest first. */
export async function listStipendMonths(tx: Db = db): Promise<StipendMonth[]> {
    const { rows } = await tx.query(`SELECT month, amount_rwf AS "amountRwf" FROM stipend_months ORDER BY month`)
    return rows
}

/** Sets one month's stipend; null goes back to the standard amount. */
export async function setStipendMonth(month: string, amountRwf: number | null, tx: Db = db): Promise<void> {
    if (amountRwf === null) {
        await tx.query(`DELETE FROM stipend_months WHERE month = $1`, [month])
    } else {
        await tx.query(
            `INSERT INTO stipend_months (month, amount_rwf) VALUES ($1, $2)
             ON CONFLICT (month) DO UPDATE SET amount_rwf = EXCLUDED.amount_rwf`,
            [month, amountRwf]
        )
    }
}

// ── MoMo code, phone and bank ─────────────────────────────────

const MOVE_COLUMNS = `id, seq, kind, amount_rwf AS "amountRwf", fee_rwf AS "feeRwf", date, name, category, counted`
const toMove = (row: any): MoneyMove => ({ ...row, seq: Number(row.seq) })

/** One money change at a time, until the transaction ends: each is checked against what is there. */
export async function lockMoney(tx: Db): Promise<void> {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('money_moves'))`)
}

/** Every move, in the order they were saved. */
export async function listMoneyMoves(tx: Db = db): Promise<MoneyMove[]> {
    const { rows } = await tx.query(`SELECT ${MOVE_COLUMNS} FROM money_moves ORDER BY seq`)
    return rows.map(toMove)
}

export async function insertMoneyMove(move: Omit<MoneyMove, "seq">, tx: Db = db): Promise<void> {
    await tx.query(
        `INSERT INTO money_moves (id, kind, amount_rwf, fee_rwf, date, name, category, counted) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[])`,
        [move.id, move.kind, move.amountRwf, move.feeRwf, move.date, move.name, move.category, move.counted]
    )
}

export async function updateMoneyMove(move: Pick<MoneyMove, "id" | "amountRwf" | "date" | "name" | "category">, tx: Db = db): Promise<void> {
    await tx.query(`UPDATE money_moves SET amount_rwf = $2, date = $3, name = $4, category = $5 WHERE id = $1`, [
        move.id, move.amountRwf, move.date, move.name, move.category,
    ])
}

export async function deleteMoneyMove(id: string, tx: Db = db): Promise<void> {
    await tx.query(`DELETE FROM money_moves WHERE id = $1`, [id])
}

/** Confirmed bookings whose guest paid to the MoMo code. */
export async function listMomoPayments(tx: Db = db): Promise<{ id: string; totalRwf: number }[]> {
    const { rows } = await tx.query(
        `SELECT id, total_rwf AS "totalRwf" FROM bookings WHERE status = 'confirmed' AND momo_transaction_id <> '' ORDER BY id`
    )
    return rows
}

// ── Per-house settings ────────────────────────────────────────

export type HouseSettingKey = "prices" | "photo-order" | "photo-categories" | "calendar-config" | "feed-reads" | "airbnb-links"

/** One setting for every house that has it: { "house-23": value, ... } */
export async function getHouseSettings<T>(key: HouseSettingKey, tx: Db = db): Promise<Record<string, T>> {
    const { rows } = await tx.query(`SELECT house, value FROM house_settings WHERE key = $1`, [key])
    return Object.fromEntries(rows.map((r) => [r.house, r.value]))
}

export async function getHouseSetting<T>(key: HouseSettingKey, house: string, tx: Db = db): Promise<T | undefined> {
    const { rows } = await tx.query(`SELECT value FROM house_settings WHERE key = $1 AND house = $2`, [key, house])
    return rows[0]?.value
}

/**
 * Read, change and save one house setting with its row locked, so two
 * changes at once don't overwrite each other. Use inside a transaction.
 */
export async function updateHouseSetting<T>(key: HouseSettingKey, house: string, change: (value: T | undefined) => T, tx: Db): Promise<T> {
    await tx.query(`INSERT INTO house_settings (key, house, value) VALUES ($1, $2, 'null'::jsonb) ON CONFLICT (key, house) DO NOTHING`, [key, house])
    const { rows } = await tx.query(`SELECT value FROM house_settings WHERE key = $1 AND house = $2 FOR UPDATE`, [key, house])
    const next = change(rows[0]?.value ?? undefined)
    await setHouseSetting(key, house, next, tx)
    return next
}

export async function setHouseSetting(key: HouseSettingKey, house: string, value: unknown, tx: Db = db): Promise<void> {
    await tx.query(
        `INSERT INTO house_settings (key, house, value) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (key, house) DO UPDATE SET value = EXCLUDED.value`,
        [key, house, JSON.stringify(value)]
    )
}

// ── Notifications ─────────────────────────────────────────────

/**
 * Save notifications. One whose key is already saved is left as it is (read
 * or not), so telling the same event twice saves it once. Returns the ones
 * that were new.
 */
export async function addNotifications(drafts: NotificationDraft[], tx: Db = db): Promise<NotificationDraft[]> {
    const added: NotificationDraft[] = []
    for (const n of drafts) {
        const { rowCount } = await tx.query(
            `INSERT INTO notifications (key, kind, title, body, href, day) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (key) DO NOTHING`,
            [n.key, n.kind, n.title, n.body, n.href, n.day ?? null]
        )
        if (rowCount) added.push(n)
    }
    return added
}

/** The newest notifications, and how many of all are unread. */
export async function listNotifications(limit = 30, tx: Db = db): Promise<{ notifications: AdminNotification[]; unread: number }> {
    const { rows } = await tx.query(
        `SELECT id, kind, title, body, href, day, created_at AS "createdAt", read_at IS NOT NULL AS read
         FROM notifications ORDER BY created_at DESC, id DESC LIMIT $1`,
        [limit]
    )
    const count = await tx.query(`SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL`)
    return {
        notifications: rows.map((r) => ({ ...r, id: Number(r.id), createdAt: r.createdAt.toISOString() })),
        unread: count.rows[0].n,
    }
}

/** Mark these notifications read, or all of them. Ones already read keep their time. Returns how many changed. */
export async function markNotificationsRead(ids: number[] | "all", tx: Db = db): Promise<number> {
    const { rowCount } =
        ids === "all"
            ? await tx.query(`UPDATE notifications SET read_at = now() WHERE read_at IS NULL`)
            : await tx.query(`UPDATE notifications SET read_at = now() WHERE read_at IS NULL AND id = ANY($1::bigint[])`, [ids])
    return rowCount ?? 0
}

/** Forget notifications older than `days`. */
export async function pruneNotifications(days: number, tx: Db = db): Promise<number> {
    const { rowCount } = await tx.query(`DELETE FROM notifications WHERE created_at < now() - make_interval(days => $1::int)`, [days])
    return rowCount ?? 0
}

// ── Push alerts ───────────────────────────────────────────────

export interface PushSubscriptionRow {
    endpoint: string
    p256dh: string
    auth: string
}

/** Save a device's push subscription; the same endpoint again replaces its keys. */
export async function savePushSubscription(sub: PushSubscriptionRow & { userAgent: string }, tx: Db = db): Promise<void> {
    await tx.query(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent) VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent`,
        [sub.endpoint, sub.p256dh, sub.auth, sub.userAgent]
    )
}

export async function listPushSubscriptions(tx: Db = db): Promise<PushSubscriptionRow[]> {
    const { rows } = await tx.query(`SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY created_at`)
    return rows
}

/** Forget a device; fine when it isn't saved. Returns whether one was removed. */
export async function deletePushSubscription(endpoint: string, tx: Db = db): Promise<boolean> {
    const { rowCount } = await tx.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint])
    return (rowCount ?? 0) > 0
}

// ── App settings ──────────────────────────────────────────────

/**
 * The value saved under `key`, saving `make()` first when there is none. Two
 * callers at once both get the one value that was saved first.
 */
export async function getOrCreateAppSetting<T>(key: string, make: () => T, tx: Db = db): Promise<T> {
    const found = await tx.query(`SELECT value FROM app_settings WHERE key = $1`, [key])
    if (found.rows[0]) return found.rows[0].value
    await tx.query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`, [key, JSON.stringify(make())])
    const saved = await tx.query(`SELECT value FROM app_settings WHERE key = $1`, [key])
    return saved.rows[0].value
}

/** The value saved under `key`, or null. */
export async function getAppSetting<T>(key: string, tx: Db = db): Promise<T | null> {
    const { rows } = await tx.query(`SELECT value FROM app_settings WHERE key = $1`, [key])
    return rows[0]?.value ?? null
}
