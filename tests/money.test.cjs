// The MoMo code, the phone and the bank: the figures (lib/money.ts), the list
// (lib/bank-list.ts), and the payment asked about again (components/move-money.tsx).
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { ledger, codeDial, bankDialFor, telHref, readNewMove, readBankLine, isMoveId } = require("../lib/money.ts")
const { bankList, bankTotals, isFiltered, NO_FILTER } = require("../lib/bank-list.ts")
const { recallMove } = require("../components/move-money.tsx")

const TODAY = "2026-12-20"
const moves = (...list) =>
    list.map((m, i) => ({ id: `MM-test-${String(i + 1).padStart(4, "0")}`, seq: i + 1, feeRwf: 0, date: TODAY, name: m.kind, category: "", counted: [], ...m }))
const expense = (id, amountRwf, date, more = {}) => ({ key: id, ids: [id], house: "all", category: "Cleaning", amountRwf, date, note: "", ...more })
const at = (list, expenses = [], momo = [], personal = []) => ledger({ today: TODAY, moves: list, expenses, personal, momo })
const brief = (rows) => rows.map((r) => [r.name, r.amount, r.after])

test("nothing typed: no code or bank balance, nothing on the phone, no rows", () => {
    assert.deepEqual(at([]), { code: null, phone: 0, bank: null, rows: [] })
    assert.deepEqual(at([], [expense("EX-a", 500, TODAY)]).rows, [], "an expense alone is not a bank line")
})

test("code to phone to bank: each step moves the money once, and the fee leaves the phone", () => {
    const start = [{ kind: "set", amountRwf: 1_000_000 }, { kind: "code", amountRwf: 200_000 }]
    let now = at(moves(...start, { kind: "take", amountRwf: 150_000 }))
    assert.deepEqual([now.code, now.phone, now.bank], [50_000, 150_000, 1_000_000])
    now = at(moves(...start, { kind: "take", amountRwf: 150_000 }, { kind: "send", amountRwf: 149_980, feeRwf: 20 }))
    assert.deepEqual([now.code, now.phone, now.bank], [50_000, 0, 1_149_980])
    now = at(moves(...start, { kind: "take", amountRwf: 150_000 }, { kind: "back", amountRwf: 150_000 }))
    assert.deepEqual([now.code, now.phone, now.bank], [200_000, 0, 1_000_000])
})

test("typing the code's balance again starts from it; what is on the phone stays", () => {
    const now = at(moves({ kind: "code", amountRwf: 200_000 }, { kind: "take", amountRwf: 150_000 }, { kind: "code", amountRwf: 70_000 }))
    assert.deepEqual([now.code, now.phone], [70_000, 150_000])
})

test("a guest's MoMo payment joins the code unless the typed balance had it already", () => {
    const list = moves({ kind: "code", amountRwf: 100_000, counted: ["BK-001"] })
    assert.equal(at(list, [], [{ id: "BK-001", totalRwf: 60_000 }]).code, 100_000)
    assert.equal(at(list, [], [{ id: "BK-001", totalRwf: 60_000 }, { id: "BK-002", totalRwf: 80_000.4 }]).code, 180_000)
    assert.equal(at([], [], [{ id: "BK-002", totalRwf: 80_000 }]).code, null)
})

test("an expense comes off the bank on its day; one ahead is shown and does not", () => {
    const now = at(moves({ kind: "set", amountRwf: 500_000, date: "2026-12-10" }), [
        expense("EX-a", 35_000, "2026-12-15", { note: "Soap" }),
        expense("EX-b", 100_000, "2026-12-21", { note: "Rent" }),
    ])
    assert.equal(now.bank, 465_000)
    assert.deepEqual(brief(now.rows), [["Rent", -100_000, null], ["Soap", -35_000, 465_000], ["Starting balance", 500_000, 500_000]])
    assert.deepEqual(now.rows.map((r) => r.soon), [true, false, false])
    assert.equal(ledger({ today: "2026-12-21", moves: moves({ kind: "set", amountRwf: 500_000, date: "2026-12-10" }), expenses: [expense("EX-b", 100_000, "2026-12-21")], personal: [], momo: [] }).bank, 400_000)
})

test("expenses from before the first balance are not shown and do not come off", () => {
    const now = at(moves({ kind: "set", amountRwf: 500_000, date: "2026-12-10" }), [expense("EX-old", 35_000, "2026-12-09")])
    assert.equal(now.bank, 500_000)
    assert.equal(now.rows.length, 1)
})

test("on the day the balance is typed: what was recorded before is in it, what is recorded after comes off", () => {
    const set = { kind: "set", amountRwf: 500_000, counted: ["EX-before"] }
    const now = at(moves(set), [expense("EX-before-1", 10_000, TODAY, { ids: ["EX-before-1", "EX-before-2"] }), expense("EX-after", 30_000, TODAY)])
    assert.equal(now.bank, 470_000)
    assert.deepEqual(brief(now.rows).map((r) => r[1]), [-30_000, 500_000])
})

test("a personal expense comes off like any other: after the first balance, on its day, once", () => {
    const personal = [
        { id: "PE-old", amountRwf: 9_000, date: "2026-12-09", note: "Before" },
        { id: "PE-in", amountRwf: 8_000, date: TODAY, note: "In the balance" },
        { id: "PE-new", amountRwf: 7_000, date: TODAY, note: "" },
        { id: "PE-soon", amountRwf: 6_000, date: "2026-12-25", note: "Ahead" },
    ]
    const one = at(moves({ kind: "set", amountRwf: 100_000, counted: ["PE-in"] }), [], [], personal)
    assert.equal(one.bank, 93_000)
    assert.deepEqual(one.rows.map((r) => [r.name, r.category, r.amount, r.soon]), [["Ahead", "Personal", -6_000, true], ["Personal", "Personal", -7_000, false], ["Starting balance", "Balance", 100_000, false]].map((r) => (r[0] === "Starting balance" ? [r[0], "", r[2], r[3]] : r)))
    assert.deepEqual(at([], [], [], personal).rows, [])
})

test("typing the balance again records the difference, and the new figure stands", () => {
    const now = at(moves({ kind: "set", amountRwf: 500_000, date: "2026-12-10" }, { kind: "out", amountRwf: 50_000, date: "2026-12-12", name: "Fees" }, { kind: "set", amountRwf: 430_000 }))
    assert.deepEqual(brief(now.rows), [["Balance corrected", -20_000, 430_000], ["Fees", -50_000, 450_000], ["Starting balance", 500_000, 500_000]])
    // A line recorded late for a day before it changes the correction, not the balance
    const late = at(moves({ kind: "set", amountRwf: 500_000, date: "2026-12-10" }, { kind: "set", amountRwf: 430_000 }, { kind: "out", amountRwf: 70_000, date: "2026-12-12", name: "Late" }))
    assert.equal(late.bank, 430_000)
    assert.deepEqual(brief(late.rows)[0], ["Balance corrected", 0, 430_000])
})

test("the balances after each line always add up, whatever the order lines were saved in", () => {
    let seed = 7
    const rand = (n) => (seed = (seed * 48271) % 2147483647) % n
    for (let run = 0; run < 200; run++) {
        const list = moves(
            ...Array.from({ length: 12 }, () => ({
                kind: ["in", "out", "set", "send", "in", "out"][rand(6)],
                amountRwf: rand(100_000),
                date: `2026-12-${String(1 + rand(28)).padStart(2, "0")}`,
            }))
        ).map((m) => (m.kind === "set" && m.date > TODAY ? { ...m, date: TODAY } : m))
        const extra = Array.from({ length: 5 }, (_, i) => expense(`EX-${i}`, 1 + rand(9_000), `2026-12-${String(1 + rand(28)).padStart(2, "0")}`))
        const { rows, bank } = at(list, extra)
        const real = rows.filter((r) => !r.soon && r.after !== null).reverse()
        let running = 0
        for (const r of real) {
            running += r.amount
            assert.equal(r.after, running)
        }
        assert.equal(bank, real.length ? running : null)
    }
})

test("the codes: MoMo take-out, the bank's template, and # escaped for the dialler", () => {
    assert.equal(codeDial(35000), "*182*8*2*2*35000#")
    assert.equal(bankDialFor("*1*{amount}#", 35000), "*1*35000#")
    assert.equal(bankDialFor(null, 35000), null)
    assert.equal(telHref("*182*8*2*2*35000#"), "tel:*182*8*2*2*35000%23")
})

test("what is sent in: whole positive francs, a real day, a known category and kind", () => {
    const good = { amountRwf: 5000, date: "2026-12-01", name: "  Payout  ", category: "Payout" }
    assert.deepEqual(readBankLine("in", good), { kind: "in", amountRwf: 5000, date: "2026-12-01", name: "Payout", category: "Payout" })
    for (const bad of [{ amountRwf: 0 }, { amountRwf: -1 }, { amountRwf: 1.5 }, { amountRwf: "5000" }, { amountRwf: 1e9 }, { date: "2026-02-30" }, { date: "" }, { category: "Stipend" }]) {
        assert.equal(typeof readBankLine("in", { ...good, ...bad }), "string", JSON.stringify(bad))
    }
    assert.equal(typeof readBankLine("out", { ...good, category: "Stipend" }), "object")
    assert.equal(typeof readBankLine("out", { ...good, category: "Personal" }), "string", "recorded on Expenses, it comes off by itself")
    assert.equal(readNewMove({ kind: "set", amountRwf: 0 }).amountRwf, 0)
    assert.equal(typeof readNewMove({ kind: "take", amountRwf: 0 }), "string")
    assert.equal(typeof readNewMove({ kind: "steal", amountRwf: 5 }), "string")
    assert.equal(typeof readNewMove(undefined), "string")
    assert.ok(isMoveId(`MM-${crypto.randomUUID()}`))
    for (const id of ["MM-1", "EX-12345678", "MM-1234567;8", undefined]) assert.equal(isMoveId(id), false)
})

test("the list: search, type, period and category together; sorts; upcoming is left out of the totals", () => {
    const { rows } = at(
        moves({ kind: "set", amountRwf: 500_000, date: "2026-11-10" }, { kind: "in", amountRwf: 35_000, date: "2026-11-20", name: "Booking.com", category: "Payout" }, { kind: "out", amountRwf: 9_000, date: "2026-12-02", name: "Fees", category: "Bank charges" }),
        [expense("EX-a", 35_000, "2026-12-15", { note: "Soap" }), expense("EX-b", 80_000, "2026-12-28", { note: "Rent" })]
    )
    const names = (f) => bankList(rows, { ...NO_FILTER, ...f }).map((r) => r.name)
    assert.deepEqual(names({}), ["Rent", "Soap", "Fees", "Booking.com", "Starting balance"])
    assert.deepEqual(names({ query: "35,000" }), ["Soap", "Booking.com"])
    assert.deepEqual(names({ query: "35,000", type: "in" }), ["Booking.com"])
    assert.deepEqual(names({ query: " cleaning " }), ["Rent", "Soap"])
    assert.deepEqual(names({ period: "2026-12", type: "out" }), ["Rent", "Soap", "Fees"])
    assert.deepEqual(names({ period: "soon" }), ["Rent"])
    assert.deepEqual(names({ category: "Payout" }), ["Booking.com"])
    assert.deepEqual(names({ sort: "date-asc" }), names({}).reverse())
    assert.equal(names({ sort: "amount-desc" })[0], "Starting balance")
    assert.equal(names({ sort: "name-asc" })[0], "Booking.com")
    assert.deepEqual(bankTotals(rows, NO_FILTER), { in: 35_000, out: 44_000, countIn: 1, countOut: 2 })
    assert.equal(bankTotals(bankList(rows, { ...NO_FILTER, period: "soon" }), { period: "soon" }).out, 80_000)
    assert.equal(isFiltered({ ...NO_FILTER, sort: "name-asc" }), false)
    assert.equal(isFiltered({ ...NO_FILTER, query: "x" }), true)
})

test("a payment dialled and not answered is asked about again, unless saved, old, or no longer possible", () => {
    const now = 1_800_000_000_000
    const saved = (more) => JSON.stringify({ step: "came", id: "MM-12345678", amount: 5000, at: now - 1000, ...more })
    const none = () => false
    assert.deepEqual(recallMove(saved(), now, none, 5000, 0), { step: "came", id: "MM-12345678", amount: 5000 })
    assert.equal(recallMove(saved(), now, () => true, 5000, 0), null)
    assert.equal(recallMove(saved({ at: now - 13 * 3_600_000 }), now, none, 5000, 0), null)
    assert.equal(recallMove(saved(), now, none, 4999, 0), null)
    assert.equal(recallMove(saved({ step: "bank" }), now, none, null, 5019), null)
    assert.equal(recallMove(saved({ step: "bank" }), now, none, null, 5020).step, "bank")
    for (const junk of [null, "{", "3", "{}"]) assert.equal(recallMove(junk, now, none, 5000, 5000), null)
})
