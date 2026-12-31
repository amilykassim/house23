// The Bank transactions page, the steps that move money, and the Insights card.
require("./helpers/tsx-loader.cjs")
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const navigation = require.resolve("next/navigation")
require.cache[navigation] = { id: navigation, filename: navigation, loaded: true, exports: { useSearchParams: () => new URLSearchParams("kind=month&at=2026-12-10&house=house-22") } }
const { MoveSteps, Reel } = require("../components/move-money.tsx")
const { EarningsInsights } = require("../components/earnings-insights.tsx")

const h = React.createElement
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8")
const nothing = () => {}
const steps = (step, amount, more = {}) =>
    renderToStaticMarkup(h(MoveSteps, { move: { step, id: "MM-12345678", amount }, phoneDials: true, busy: false, error: "", code: 200_000, phone: 100_000, bankDial: "*1*{amount}#", onChange: nothing, onClose: nothing, onYes: nothing, onPutBack: nothing, ...more }))
// The one step shown: every other is inert
const shown = (html) => {
    assert.equal(html.split('data-on="true"').length - 1 >= 1, true)
    const at = html.indexOf('class="m-step" data-on="true"')
    const next = html.indexOf('class="m-step"', at + 10)
    return html.slice(at, next < 0 ? undefined : next)
}

test("taking out: the phone dials the MoMo code with the amount; what stays is shown", () => {
    const html = shown(steps("out", 150_000))
    assert.ok(html.includes('href="tel:*182*8*2*2*150000%23"'))
    assert.ok(html.includes("50,000 RWF stays on the code."))
    assert.ok(!shown(steps("out", 0)).includes("href="), "nothing to dial without an amount")
})

test("sending: the phone dials the bank's code; the fee is shown and left room for", () => {
    const html = shown(steps("send", 99_980))
    assert.ok(html.includes('href="tel:*1*99980%23"'))
    assert.ok(html.includes("20 RWF fee. 0 RWF stays on your phone."))
    assert.ok(!shown(steps("send", 99_980, { bankDial: null })).includes("tel:"))
})

test("on a laptop nothing dials: the question shows the code to copy", () => {
    assert.ok(!steps("out", 150_000, { phoneDials: false }).includes("tel:"))
    const html = shown(steps("came", 150_000, { phoneDials: false }))
    assert.ok(html.includes("*182*8*2*2*150000#") && html.includes(">Copy<"))
    assert.ok(html.includes("Did 150,000 RWF reach your phone?"))
})

test("only one step can be used at a time, and a failed save says why there", () => {
    const html = steps("bank", 5_000, { error: "No connection. Try again." })
    assert.equal(html.split('inert=""').length - 1, 5)
    assert.equal(html.split('role="alert"').length - 1, 1)
    assert.ok(shown(html).includes("No connection. Try again."))
})

test("the rolling figure is read out as one number", () => {
    assert.match(renderToStaticMarkup(h(Reel, { value: 1_234_567 })), /sr-only">1,234,567 RWF</)
    assert.match(renderToStaticMarkup(h(Reel, { value: -500 })), /sr-only">−500 RWF</)
})

const insights = (bank) => renderToStaticMarkup(h(EarningsInsights, { bookings: [], ...(bank ? { bank } : {}) }))
test("insights: the bank card links to its page and brings the view back; without it the headline is as it was", () => {
    const html = insights({ balance: 465_000, last: { name: "Soap", amount: -35_000 } })
    assert.ok(html.includes("In the bank") && html.includes("last: Soap −35,000"))
    assert.match(html, /href="\/admin\/insights\/bank\?back=[^"]*house%3Dhouse-22/)
    assert.ok(insights({ balance: null }).includes("Not set yet"))
    const without = insights()
    assert.ok(!without.includes("In the bank") && !without.includes("/insights/bank"))
    assert.ok(without.includes('class="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4"'))
    assert.ok(without.includes('class="m-lift col-span-2 sm:col-span-1 min-w-0 rounded-[20px] bg-foreground p-4 sm:p-5 flex flex-col gap-1"'))
})

test("the page uses the app's own drop-downs, never the browser's", () => {
    const page = read("app/admin/insights/bank/page.tsx")
    assert.ok(!/<select/.test(page + read("components/move-money.tsx")))
    for (const label of ["Period", "Category", "Sort by", "Rows per page"]) assert.ok(page.includes(`label="${label}"`), label)
})

test("no bank account number in this public repository's money code", () => {
    for (const file of ["lib/money.ts", "lib/bank-list.ts", "lib/store.ts", "app/api/money/route.ts", "components/move-money.tsx", "app/admin/insights/bank/page.tsx", "db/schema.sql", "tests/money.test.cjs", "tests/money-route.test.cjs", "tests/money-ui.test.cjs"]) {
        assert.ok(!/\d{12,}/.test(read(file).replace(/1234567890ab|0{8}/g, "")), file)
    }
})
