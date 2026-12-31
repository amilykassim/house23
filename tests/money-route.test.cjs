// /api/money on a real database: see personal.test.cjs for how to run it.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
const SCHEMA = "money_test"
const DB_URL = TEST_DB && `${TEST_DB}${TEST_DB.includes("?") ? "&" : "?"}options=-c%20search_path%3D${SCHEMA}`
process.env.DATABASE_URL = DB_URL || "postgresql://no-database-for-tests@localhost:1/none"
process.env.PENNYWISE_HOOK_SECRET = "test-hook-secret"
require("./helpers/ts-loader.cjs")
const { test, before, after, beforeEach } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const { ledger } = require("../lib/money.ts")
const { kigaliDay } = require("../lib/notifications.ts")

const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)
const TODAY = kigaliDay(Date.now())
const dayFrom = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

let pgClient
async function sql(text, params) {
    if (!pgClient) {
        const { Client } = require("pg")
        pgClient = new Client({ connectionString: DB_URL })
        await pgClient.connect()
    }
    return (await pgClient.query(text, params)).rows
}
before(async () => {
    if (!TEST_DB) return
    const schema = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf-8")
    await sql(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
    await sql(`CREATE SCHEMA ${SCHEMA}`)
    await sql(schema)
    await sql(schema) // db:setup is safe to run again
})
beforeEach(async () => {
    if (TEST_DB) await sql(`TRUNCATE money_moves, personal_expenses, stipend_months, expenses, bookings, app_settings`)
})
after(async () => {
    if (TEST_DB) await sql(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`)
    await pgClient?.end()
    await globalThis.pgPool?.end()
})

async function call(route, method, body, { auth = true, query = "" } = {}) {
    const { NextRequest } = require("next/server")
    const headers = { "content-type": "application/json" }
    if (auth) headers.cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    const response = await require(`../app/api/${route}/route.ts`)[method](
        new NextRequest(`http://localhost/api/${route}${query}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) })
    )
    return { status: response.status, json: await response.json() }
}
let n = 0
const id = () => `MM-test-${String(++n).padStart(8, "0")}`
const post = (body) => call("money", "POST", { id: id(), ...body })
const figures = (res) => {
    assert.equal(res.status, 200, JSON.stringify(res.json))
    const { code, phone, bank } = ledger(res.json)
    return [code, phone, bank]
}
const get = async () => figures(await call("money", "GET"))
const count = async () => (await sql(`SELECT count(*)::int AS n FROM money_moves`))[0].n
const addBooking = (bookingId, total, status = "confirmed", momo = "123") =>
    sql(`INSERT INTO bookings (id, house, house_name, guest_name, check_in, check_out, total_rwf, status, momo_transaction_id) VALUES ($1, 'house-23', 'House 23', 'T', '2026-01-01', '2026-01-02', $2, $3, $4)`, [bookingId, total, status, momo])
const recordExpense = async (amountRwf, date = TODAY, house = "all") => {
    const res = await call("expenses", "POST", { house, category: "Cleaning", amountRwf, date, note: "Soap" })
    assert.equal(res.status, 201, JSON.stringify(res.json))
    return res.json.expenses.map((e) => e.id)
}

dbTest("every method needs the admin session: 401, no figures, nothing written", async () => {
    await sql(`INSERT INTO app_settings (key, value) VALUES ('bank-dial', '{"dial":"*1*{amount}#"}')`)
    for (const [method, body, query] of [["GET"], ["POST", { id: id(), kind: "set", amountRwf: 5 }], ["PATCH", { id: id(), amountRwf: 5 }], ["DELETE", undefined, `?id=${id()}`]]) {
        const res = await call("money", method, body, { auth: false, query })
        assert.equal(res.status, 401, method)
        assert.deepEqual(Object.keys(res.json), ["error"])
    }
    assert.equal(await count(), 0)
})

dbTest("the whole way: type the balances, take out, send; the bank gains it and the phone pays the fee", async () => {
    await post({ kind: "set", amountRwf: 1_000_000 })
    assert.deepEqual(figures(await post({ kind: "code", amountRwf: 200_000 })), [200_000, 0, 1_000_000])
    assert.deepEqual(figures(await post({ kind: "take", amountRwf: 200_000 })), [0, 200_000, 1_000_000])
    assert.deepEqual(figures(await post({ kind: "send", amountRwf: 199_980 })), [0, 0, 1_199_980])
    assert.deepEqual(await get(), [0, 0, 1_199_980])
})

dbTest("the same id sent again, or twice at once, is saved once", async () => {
    await post({ kind: "code", amountRwf: 100_000 })
    const body = { id: id(), kind: "take", amountRwf: 60_000 }
    const both = await Promise.all([call("money", "POST", body), call("money", "POST", body)])
    for (const res of both) assert.deepEqual(figures(res), [40_000, 60_000, null])
    assert.deepEqual(figures(await call("money", "POST", body)), [40_000, 60_000, null])
    assert.equal(await count(), 2)
})

dbTest("two different take-outs at once can't take more than is there", async () => {
    await post({ kind: "code", amountRwf: 100_000 })
    const both = await Promise.all([post({ kind: "take", amountRwf: 60_000 }), post({ kind: "take", amountRwf: 60_000 })])
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(await get(), [40_000, 60_000, null])
})

dbTest("refused, with nothing written: over the balance, no balance typed, no room for the fee, bad input", async () => {
    assert.equal((await post({ kind: "take", amountRwf: 1 })).status, 409)
    assert.equal((await post({ kind: "send", amountRwf: 1 })).status, 409)
    assert.equal((await post({ kind: "back" })).status, 409)
    await post({ kind: "code", amountRwf: 10_000 })
    assert.equal((await post({ kind: "take", amountRwf: 10_001 })).status, 409)
    await post({ kind: "take", amountRwf: 10_000 })
    assert.equal((await post({ kind: "send", amountRwf: 9_981 })).status, 409)
    for (const bad of [{ kind: "x", amountRwf: 1 }, { kind: "set", amountRwf: -1 }, { kind: "in", amountRwf: 5, date: "nope", category: "Payout" }, { id: "BK-001", kind: "set", amountRwf: 1 }]) {
        assert.equal((await post(bad)).status, 400, JSON.stringify(bad))
    }
    assert.equal((await call("money", "POST", "{not json")).status, 400)
    assert.equal(await count(), 2)
    assert.deepEqual(figures(await post({ kind: "send", amountRwf: 9_980 })), [0, 0, null])
})

dbTest("putting it back returns everything on the phone to the code", async () => {
    await post({ kind: "code", amountRwf: 10_000 })
    await post({ kind: "take", amountRwf: 7_000 })
    assert.deepEqual(figures(await post({ kind: "back" })), [10_000, 0, null])
})

dbTest("an expense recorded on Expenses comes off the bank; edited or deleted there, the bank follows", async () => {
    await post({ kind: "set", amountRwf: 500_000 })
    const ids = await recordExpense(35_000)
    assert.deepEqual(await get(), [null, 0, 465_000])
    assert.equal((await call("expenses", "PATCH", { ids, category: "Cleaning", note: "", amountRwf: 40_000, date: TODAY })).status, 200)
    assert.deepEqual(await get(), [null, 0, 460_000])
    for (const one of ids) await call("expenses", "DELETE", undefined, { query: `?id=${one}` })
    assert.deepEqual(await get(), [null, 0, 500_000])
})

dbTest("an expense already recorded today is in the balance typed today; one dated ahead waits", async () => {
    await recordExpense(35_000)
    await post({ kind: "set", amountRwf: 500_000 })
    assert.deepEqual(await get(), [null, 0, 500_000])
    await recordExpense(80_000, dayFrom(3))
    await recordExpense(9_000, dayFrom(-3))
    assert.deepEqual(await get(), [null, 0, 500_000])
    await recordExpense(5_000)
    assert.deepEqual(await get(), [null, 0, 495_000])
})

dbTest("a personal expense recorded on Expenses comes off the bank; edited or deleted, the bank follows; business totals don't move", async () => {
    const personal = (method, body, query = "") => call("personal-expenses", method, body, { query })
    await personal("POST", { amountRwf: 9_000, date: TODAY, note: "Before the balance" })
    await personal("POST", { amountRwf: 9_000, date: dayFrom(-5), note: "Long before" })
    await post({ kind: "set", amountRwf: 500_000 })
    assert.deepEqual(await get(), [null, 0, 500_000])
    const { id: pe } = (await personal("POST", { amountRwf: 40_000, date: TODAY, note: "Groceries" })).json.expense
    assert.deepEqual(await get(), [null, 0, 460_000])
    await personal("PATCH", { id: pe, amountRwf: 45_000, date: TODAY, note: "Groceries" })
    assert.deepEqual(await get(), [null, 0, 455_000])
    assert.equal(await require("../lib/store.ts").sumExpenses("2000-01-01", "2100-01-01"), 0)
    await personal("PUT", { month: TODAY.slice(0, 7), amountRwf: 300_000 })
    assert.deepEqual(await get(), [null, 0, 455_000], "the stipend is not an expense recorded")
    await personal("DELETE", undefined, `?id=${pe}`)
    assert.deepEqual(await get(), [null, 0, 500_000])
})

dbTest("a Pennywise expense comes off too, once, however often it is sent", async () => {
    await post({ kind: "set", amountRwf: 500_000 })
    const { NextRequest } = require("next/server")
    const { POST } = require("../app/api/hooks/expense/route.ts")
    const send = () =>
        POST(new NextRequest("http://localhost/api/hooks/expense", { method: "POST", headers: { "x-velstays-key": "test-hook-secret" }, body: JSON.stringify({ id: "0b8e5a52-7a43-4a41-9b10-1234567890ab", house: "all", category: "Cleaning", amount: 25_001, day: TODAY, note: "x" }) }))
    assert.equal((await send()).status, 200)
    assert.deepEqual(await get(), [null, 0, 474_999])
    assert.equal((await send()).status, 200)
    assert.deepEqual(await get(), [null, 0, 474_999])
})

dbTest("a guest's MoMo payment reaches the code once confirmed, and leaves if cancelled; by-hand bookings don't", async () => {
    await addBooking("BK-901", 50_000)
    await post({ kind: "code", amountRwf: 100_000 })
    assert.equal((await get())[0], 100_000)
    await addBooking("BK-902", 70_000, "pending")
    await addBooking("BK-903", 90_000, "confirmed", "")
    assert.equal((await get())[0], 100_000)
    await sql(`UPDATE bookings SET status = 'confirmed' WHERE id = 'BK-902'`)
    assert.equal((await get())[0], 170_000)
    await sql(`UPDATE bookings SET status = 'cancelled' WHERE id = 'BK-902'`)
    assert.equal((await get())[0], 100_000)
})

dbTest("bank lines: added, edited, deleted; a second delete is 404 and changes nothing", async () => {
    await post({ kind: "set", amountRwf: 100_000 })
    const line = { id: id(), kind: "out", amountRwf: 5_000, date: TODAY, name: "Fees", category: "Bank charges" }
    assert.deepEqual(figures(await call("money", "POST", line)), [null, 0, 95_000])
    const edit = { ...line, amountRwf: 7_000, name: "Card" }
    for (let i = 0; i < 2; i++) assert.deepEqual(figures(await call("money", "PATCH", edit)), [null, 0, 93_000])
    assert.equal((await call("money", "PATCH", { ...edit, category: "Payout" })).status, 400)
    assert.equal((await call("money", "PATCH", { ...edit, id: id() })).status, 404)
    assert.deepEqual(figures(await call("money", "DELETE", undefined, { query: `?id=${line.id}` })), [null, 0, 100_000])
    assert.equal((await call("money", "DELETE", undefined, { query: `?id=${line.id}` })).status, 404)
    assert.deepEqual(await get(), [null, 0, 100_000])
})

dbTest("a send keeps its amount when edited; deleted, its money and fee are back on the phone. A take-out can't be deleted", async () => {
    await post({ kind: "set", amountRwf: 0 })
    await post({ kind: "code", amountRwf: 10_000 })
    const take = id(), send = id()
    await call("money", "POST", { id: take, kind: "take", amountRwf: 10_000 })
    await call("money", "POST", { id: send, kind: "send", amountRwf: 9_980 })
    const edited = await call("money", "PATCH", { id: send, amountRwf: 1, name: "To BK", date: TODAY })
    assert.deepEqual(figures(edited), [0, 0, 9_980])
    assert.equal(edited.json.moves.find((m) => m.id === send).name, "To BK")
    assert.equal((await call("money", "PATCH", { id: send, name: "", date: dayFrom(1) })).status, 400)
    assert.equal((await call("money", "DELETE", undefined, { query: `?id=${take}` })).status, 400)
    assert.deepEqual(figures(await call("money", "DELETE", undefined, { query: `?id=${send}` })), [0, 10_000, 0])
})

dbTest("the bank's code is read from the database, and is null until saved", async () => {
    assert.equal((await call("money", "GET")).json.bankDial, null)
    await sql(`INSERT INTO app_settings (key, value) VALUES ('bank-dial', '{"dial":"*1*{amount}#"}')`)
    assert.equal((await call("money", "GET")).json.bankDial, "*1*{amount}#")
})

dbTest("moving money leaves expenses, bookings and what Pennywise reads as they were", async () => {
    await recordExpense(35_000)
    await addBooking("BK-901", 50_000)
    const { sumExpenses } = require("../lib/store.ts")
    const all = async () => JSON.stringify([await sql(`SELECT * FROM expenses ORDER BY id`), await sql(`SELECT * FROM bookings`), await sumExpenses("2000-01-01", "2100-01-01"), (await call("expenses", "GET")).json])
    const was = await all()
    await post({ kind: "set", amountRwf: 100_000 })
    await post({ kind: "code", amountRwf: 10_000 })
    await post({ kind: "take", amountRwf: 10_000 })
    await post({ kind: "send", amountRwf: 9_980 })
    await post({ kind: "out", amountRwf: 1_000, date: TODAY, name: "", category: "Stipend" })
    assert.equal(await all(), was)
})
