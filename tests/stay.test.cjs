// A house's page and booking a stay on it (components/stay, lib/guest-stay.ts,
// lib/photo-bloom.ts): picking dates, the money, the checks, what is sent, old
// /book links, and the photo page's sums.
//
// The last tests save a booking and need a Postgres with db/schema.sql loaded:
//   TEST_DATABASE_URL=postgresql://user@localhost:5432/casa_test npm test
// Skipped without it; refuses any host but localhost. Guest names are invented.
const TEST_DB = process.env.TEST_DATABASE_URL
if (TEST_DB && !/^postgres(ql)?:\/\/[^@/]*@?(localhost|127\.0\.0\.1)[:/]/.test(TEST_DB)) {
    throw new Error("TEST_DATABASE_URL must point at localhost")
}
process.env.DATABASE_URL = TEST_DB || "postgresql://no-database-for-tests@localhost:1/none"
process.env.RESEND_API_KEY = "re_fake_key_for_tests"
const { fakeResend, ROOT } = require("./helpers/tsx-loader.cjs")
const { test, after } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const stay = require("../lib/guest-stay.ts")
const bloom = require("../lib/photo-bloom.ts")
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8")
const near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)

// ---------- picking the dates ----------
const taken = new Set(["2027-02-10", "2027-02-11", "2027-02-20"])
const none = { from: null, to: null }

test("dates: check-in, then checkout, then a third tap starts again", () => {
    const a = stay.tapDay(none, "2027-02-02", taken)
    assert.deepEqual(a, { from: "2027-02-02", to: null })
    const b = stay.tapDay(a, "2027-02-05", taken)
    assert.deepEqual(b, { from: "2027-02-02", to: "2027-02-05" })
    assert.deepEqual(stay.tapDay(b, "2027-02-07", taken), { from: "2027-02-07", to: null })
})

test("dates: an earlier or the same day while choosing the checkout is a new check-in", () => {
    assert.deepEqual(stay.tapDay({ from: "2027-02-05", to: null }, "2027-02-03", taken), { from: "2027-02-03", to: null })
    assert.deepEqual(stay.tapDay({ from: "2027-02-05", to: null }, "2027-02-05", taken), { from: "2027-02-05", to: null })
})

test("dates: the checkout may be the morning of a taken night, but no stay runs over one", () => {
    const from = { from: "2027-02-08", to: null }
    assert.deepEqual(stay.tapDay(from, "2027-02-10", taken), { from: "2027-02-08", to: "2027-02-10" })
    const past = stay.tapDay(from, "2027-02-14", taken)
    assert.deepEqual([past.from, past.to], ["2027-02-14", null])
    assert.ok(past.said)
    const onTaken = stay.tapDay(from, "2027-02-11", taken)
    assert.deepEqual([onTaken.from, onTaken.to], ["2027-02-08", null])
    assert.ok(onTaken.said)
})

test("dates: a taken night is never a check-in, and the dates chosen before are kept", () => {
    const now = { from: "2027-02-02", to: "2027-02-05" }
    const r = stay.tapDay(now, "2027-02-20", taken)
    assert.deepEqual([r.from, r.to], ["2027-02-02", "2027-02-05"])
    assert.ok(r.said)
})

test("dates: whatever is tapped, the stay that comes out never holds a taken night", () => {
    let now = none
    for (let i = 0, n = 7; i < 4000; i++) {
        n = (n * 1103515245 + 12345) % 2147483648
        now = stay.tapDay(now, `2027-02-${String((n % 28) + 1).padStart(2, "0")}`, taken)
        assert.equal(stay.stayClashes(now, taken), false)
        if (now.from) assert.ok(!taken.has(now.from))
        if (now.to) assert.ok(now.to > now.from)
    }
})

test("the calendar's months: length, first weekday (Monday first), over the year's end and a leap year", () => {
    const jan = stay.monthOf(2027, 0)
    assert.deepEqual([jan.title, jan.lead, jan.days.length, jan.days[0], jan.days[30]], ["January 2027", 4, 31, "2027-01-01", "2027-01-31"])
    assert.deepEqual([stay.monthOf(2027, 13).title, stay.monthOf(2027, 13).days.length], ["February 2028", 29])
})

// ---------- the money ----------
const RATES = { pricePerNight: 51, cleaningFee: 10, serviceFee: 0 }

test("control: cleaning from 3 nights, service always, francs at the site's rate, as the old page charged", () => {
    assert.equal(stay.billFor({ from: "2027-01-15", to: "2027-01-17" }, RATES).total, 102)
    assert.deepEqual(stay.billFor({ from: "2027-01-15", to: "2027-01-18" }, RATES), { nights: 3, subtotal: 153, cleaning: 10, service: 0, total: 163, totalRwf: 239773 })
    assert.equal(stay.billFor({ from: "2027-01-15", to: "2027-01-17" }, { ...RATES, serviceFee: 5 }).total, 107)
    assert.equal(stay.billFor({ from: "2027-01-15", to: null }, RATES), null)
    assert.equal(stay.nightsBetween("2027-03-27", "2027-03-30"), 3, "clocks changing (Europe) don't lose a night")
})

test("cancelling says what /cancellation-policy says: all up to 7 days before, half up to 3, then nothing", () => {
    const t = (checkIn) => stay.cancelTerms(checkIn, "2027-01-02").title
    assert.match(t("2027-01-20"), /^Free cancellation before 13\u00a0Jan$/)
    assert.match(t("2027-01-09"), /^Half back before 6\u00a0Jan$/)
    assert.equal(t("2027-01-05"), "No refund this close")
    assert.equal(t("2027-01-02"), "No refund this close")
    assert.match(read("app/cancellation-policy/page.tsx"), /7\+ days before check-in/)
})

// ---------- what the guest types ----------
const FORM = { name: " Aline Uwase ", email: " aline@example.com ", phone: " 0788 123 456 ", requests: "", tx: " 27033141149 " }

test("email: may be left out, but must look like one when given", () => {
    const e = (email) => stay.checkGuest({ ...FORM, email }).email
    assert.equal(e(""), undefined)
    assert.equal(e(" aline@example.com "), undefined)
    for (const bad of ["aline", "aline@", "aline@example", "a b@example.com"]) assert.ok(e(bad), bad)
})

test("control: name and phone are required, and only the phone numbers taken before are taken", () => {
    assert.ok(stay.checkGuest({ ...FORM, name: "  " }).name)
    const p = (phone) => stay.checkGuest({ ...FORM, phone }).phone
    for (const good of ["0788123456", "788123456", "+250788123456", "250 72 812 3456", "0738123456", "0798123456"]) assert.equal(p(good), undefined, good)
    for (const bad of ["", "0718123456", "078812345", "+256788123456", "+1 415 555 0100"]) assert.ok(p(bad), bad)
})

test("control: the transaction ID is required, 10 characters or more", () => {
    assert.ok(stay.checkPayment({ ...FORM, tx: " " }).tx)
    assert.ok(stay.checkPayment({ ...FORM, tx: "123456789" }).tx)
    assert.deepEqual(stay.checkPayment(FORM), {})
})

// ---------- what is sent ----------
const REQUEST = { house: "house-23", houseName: "House 23", from: "2027-01-15", to: "2027-01-18", guests: 2, rates: RATES, form: FORM }

test("the request carries every field the old page sent, spaces trimmed off", () => {
    assert.deepEqual(stay.bookingBody(REQUEST), {
        house: "house-23", houseName: "House 23",
        guestName: "Aline Uwase", guestEmail: "aline@example.com", guestPhone: "0788 123 456",
        checkIn: "2027-01-15", checkOut: "2027-01-18", nights: 3, guests: 2,
        pricePerNight: 51, cleaningFee: 10, serviceFee: 0, total: 163, totalRwf: 239773,
        momoTransactionId: "27033141149", specialRequests: "",
    })
})

test("the WhatsApp message carries the whole booking", () => {
    const link = stay.whatsappLink({ ...REQUEST, form: { ...FORM, requests: "Extra pillows & a cot" } })
    assert.ok(link.startsWith("https://wa.me/250788459885?text="))
    const text = decodeURIComponent(link.split("text=")[1])
    for (const part of ["Velstays House 23", "Aline Uwase", "0788 123 456", "aline@example.com", "Fri, Jan 15, 2027", "Mon, Jan 18, 2027", "239,773 RWF", "27033141149", "Extra pillows & a cot", "Cleaning fee: $10"])
        assert.ok(text.includes(part), part)
    assert.ok(!decodeURIComponent(stay.whatsappLink({ ...REQUEST, form: { ...FORM, email: "" } })).includes("Email"))
})

// ---------- old links ----------
test("an address's dates and guests are read; past, turned-round or broken ones are left out", () => {
    const s = (q) => stay.stayFromSearch(q, "2027-01-02", 3)
    assert.deepEqual(s("?checkIn=2027-01-15&checkOut=2027-01-18&guests=2"), { from: "2027-01-15", to: "2027-01-18", guests: 2 })
    // whole moments, as /book links carry them: the day on the guest's own clock
    const noon = (y, m, d) => encodeURIComponent(new Date(y, m, d).toISOString())
    assert.deepEqual(s(`?checkIn=${noon(2027, 0, 15)}&checkOut=${noon(2027, 0, 18)}`), { from: "2027-01-15", to: "2027-01-18", guests: null })
    for (const q of ["", "?checkIn=2026-12-01&checkOut=2026-12-04", "?checkIn=2027-01-18&checkOut=2027-01-15", "?checkIn=x&checkOut=y", "?checkIn=2027-01-15"])
        assert.deepEqual([s(q).from, s(q).to], [null, null], q)
    assert.equal(s("?guests=9").guests, 3)
    assert.equal(s("?guests=abc").guests, null)
})

test("/book/house-22?… sends the guest to the booking on the house's page, dates and guests kept", async () => {
    const page = require("../app/book/[slug]/page.tsx").default
    const to = async (slug, q) => {
        try {
            await page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) })
        } catch (e) {
            return e.digest.split(";")[2]
        }
    }
    assert.equal(await to("house-22", { checkIn: "2027-03-01T22:00:00.000Z", checkOut: "2027-03-04T22:00:00.000Z", guests: "2", other: "x" }), "/house/house-22?checkIn=2027-03-01T22%3A00%3A00.000Z&checkOut=2027-03-04T22%3A00%3A00.000Z&guests=2&book=1")
    assert.equal(await to("house-23", {}), "/house/house-23?book=1")
    assert.equal(await to("../admin", {}), "/house/..%2Fadmin?book=1", "nowhere but a house")
})

// ---------- the page ----------
test("the page: no way to like a house, an email field that says what it is for, and the anchors the header links to", () => {
    const view = read("components/stay/house-view.tsx")
    const flow = read("components/stay/booking-flow.tsx")
    assert.doesNotMatch(view + flow, /\bHeart\b|[Ll]iked/)
    assert.match(flow, /label="Email for your booking confirmation" name="email"/)
    for (const id of ["photos", "amenities", "reviews", "location", "booking"]) assert.ok(view.includes(`id="${id}"`), id)
    for (const href of ["/check-in-check-out", "/house-rules", "/cancellation-policy", "/house-guide"]) assert.ok(view.includes(`"${href}"`), href)
})

test("guard: the house page's styles can't reach the back office", () => {
    for (const f of ["stay", "photo-bloom"]) assert.match(read(`components/stay/${f}.module.css`), /./)
    assert.doesNotMatch(read("components/stay/stay.module.css").replace(":global(.dark) .tokens", ""), /:global/)
    assert.doesNotMatch(read("app/globals.css"), /--btn-press|font-stay/)
    const admin = fs.readdirSync(path.join(ROOT, "app/admin"), { recursive: true }).filter((f) => String(f).endsWith(".tsx"))
    for (const f of admin) assert.doesNotMatch(read(`app/admin/${f}`), /components\/stay\//, String(f))
})

test("a house's page ends with two quiet lines: the name, WhatsApp and Instagram", () => {
    const page = read("app/house/[slug]/page.tsx")
    assert.match(page, /<StayFoot \/>/)
    assert.doesNotMatch(page, /components\/footer/)
    const foot = read("components/stay/foot.tsx")
    assert.match(foot, /<p>Velstays · Kigali<\/p>/)
    assert.deepEqual([...foot.matchAll(/href=(\S+|\{`[^`]+`\})/g)].map((m) => m[1]), ["{`https://wa.me/${WHATSAPP_NUMBER}`}", '"https://www.instagram.com/velstays/"'])
    assert.equal(stay.WHATSAPP_NUMBER, "250788459885")
})

const INFO = ["cancellation-policy", "check-in-check-out", "faq", "house-guide", "house-rules", "privacy-policy", "terms-of-service"]

test("the information pages end with the simple footer, and it still leads to FAQ, Privacy and Terms", () => {
    const { Footer } = require("../components/footer.tsx")
    const html = require("react-dom/server").renderToStaticMarkup(require("react").createElement(Footer))
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ["https://wa.me/250788459885", "https://www.instagram.com/velstays/", "/faq", "/privacy-policy", "/terms-of-service"])
})

test("every information page has the footer, and can be reached from a house's page or the footer", () => {
    const ways = read("components/stay/house-view.tsx") + read("components/footer.tsx")
    for (const p of INFO) {
        assert.match(read(`app/${p}/page.tsx`), /<Footer \/>/, p)
        assert.ok(ways.includes(`"/${p}"`), p)
    }
})

test("the words about the house and their Read more are gone; what makes it special, amenities and reviews stay", () => {
    const page = read("components/stay/house-view.tsx")
    assert.doesNotMatch(page, /Read more|About this home|s\.lead|house\.description/)
    for (const kept of ["className={s.stats}", "house.highlights.map", 'id="photos"', 'setList("amenities")', 'setList("reviews")']) assert.ok(page.includes(kept), kept)
})

test("down the page: the numbers, the photos, what makes it special, then amenities, reviews and the map", () => {
    const page = read("components/stay/house-view.tsx")
    const at = ["className={s.stats}", 'id="photos"', "className={s.why}", 'id="amenities"', 'id="reviews"', 'id="location"'].map((x) => page.indexOf(x))
    assert.ok(at.every((x) => x > 0))
    assert.deepEqual(at, [...at].sort((a, b) => a - b))
})

test("places nearby: nearest first, each with a picture and a few words; Velvet Boutique by its short name, and no beach", () => {
    const { getHouseBySlug } = require("../lib/houses.ts")
    const row = (slug) => getHouseBySlug(slug).nearbyPlaces.map((p) => `${p.name}, ${p.minutes} min ${p.type}`)
    const both = ["Velvet Boutique, 2 min walk", "Lamane Bakery and Cafe, 4 min drive", "Kigali Convention Center, 13 min drive", "Kigali International Airport, 14 min drive"]
    assert.deepEqual(row("house-22"), both)
    assert.deepEqual(row("house-23"), [...both.slice(0, 2), "Simba Supermarket, 7 min drive", "Luma & Lua Restaurant, 12 min drive", ...both.slice(2)])
    // the minutes stand in a column two digits wide, so the icons before them line up
    assert.match(read("components/stay/house-view.tsx"), /<em>\{p\.minutes\}<\/em> min/)
    assert.match(read("components/stay/stay.module.css"), /\.near em \{[^}]*width: 2ch;[^}]*tabular-nums[^}]*text-align: right/)
    const icons = read("components/stay/house-view.tsx").match(/const NEAR_ICONS = \{([^}]+)\}/)[1]
    for (const p of getHouseBySlug("house-23").nearbyPlaces) assert.ok(p.about && icons.includes(`${p.icon}:`), p.name)
})

test("our other home: one big photo with the name, rating and the live price, still a link to that house", () => {
    const page = read("components/stay/house-view.tsx")
    const card = page.slice(page.indexOf("<h2>Our other home</h2>"), page.indexOf("</section>", page.indexOf("<h2>Our other home</h2>")))
    for (const has of ["href={`/house/${other.slug}`}", "{other.name}", "{other.rating} · {other.reviewCount} reviews", "prices?.[other.slug]?.pricePerNight ?? other.pricePerNight"]) assert.ok(card.includes(has), has)
    assert.doesNotMatch(card, /highlights|heroImage/)
    // every house has its two photos, and the files are there, letter case included
    const { houses } = require("../lib/houses.ts")
    const files = fs.readdirSync(path.join(ROOT, "public/images"))
    const block = page.slice(page.indexOf("const OTHER_PHOTOS"), page.indexOf("const REVIEWS_ON_AIRBNB"))
    for (const h of houses) {
        const line = block.split("\n").find((l) => l.includes(`"${h.slug}"`))
        const photos = [...line.matchAll(/\/images\/([^"]+)/g)].map((m) => m[1])
        assert.equal(photos.length, 2)
        for (const p of photos) {
            assert.ok(files.includes(p), p)
            assert.ok(h.allPhotos.some((x) => x.src === `/images/${p}`), `${p} is a photo of ${h.name}`)
        }
    }
})

test("the check-in row is worded kindly, and its times come from the one place they are kept", () => {
    const page = read("components/stay/house-view.tsx")
    assert.ok(page.includes('title: "Check-in and check-out", text: `Check in from ${CHECK_IN_TIME} and check out by ${CHECKOUT_TIME}.`, href: "/check-in-check-out"'))
    assert.doesNotMatch(page, /In from|, out by/)
    const t = require("../lib/stay-times.ts")
    assert.deepEqual([t.CHECK_IN_TIME, t.CHECKOUT_TIME], ["2:00 PM", "11:00 AM"])
})

test("House 23 shows 78 reviews, and the host's count follows it", () => {
    const { getHouseBySlug } = require("../lib/houses.ts")
    assert.equal(getHouseBySlug("house-23").reviewCount, 78)
    assert.equal(getHouseBySlug("house-23").rating, 4.95)
    assert.equal(getHouseBySlug("house-22").reviewCount, 4)
    assert.match(read("components/stay/house-view.tsx"), /<dd>\{HOST_REVIEWS\}<\/dd>/)
})

const hostPart = () => {
    const page = read("components/stay/house-view.tsx")
    const from = page.indexOf("<h2>Meet your host</h2>")
    return page.slice(from, page.indexOf("</section>", from))
}

test("control: the host's facts and WhatsApp link are as before", () => {
    const part = hostPart()
    for (const fact of ["<strong>Deborah</strong>", "Superhost", "4.95 <Star", "<dd>2+</dd>", "<dt>Years hosting</dt>"]) assert.ok(part.includes(fact), fact)
    assert.ok(part.includes('href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer"'))
})

test("the host is one flat panel, with the message button inside it and no quote", () => {
    const panel = hostPart().slice(hostPart().indexOf("<div className={s.meet}>"))
    const inside = panel.slice(0, panel.lastIndexOf("</div>"))
    assert.match(inside, /Message Deborah/)
    assert.doesNotMatch(hostPart(), /I’m always available|<p/)
    const css = read("components/stay/stay.module.css")
    const meet = css.match(/^\.meet \{([^}]*)\}/m)[1]
    assert.match(meet, /background: var\(--wash\)/)
    assert.doesNotMatch(meet, /box-shadow/)
})

test("reviews and amenities are the ones shown before; House 22 has its game room and none of House 23's reviews", () => {
    const { reviewsFor } = require("../lib/reviews.ts")
    const { amenitiesFor, amenityCount, NOT_INCLUDED } = require("../lib/amenities.ts")
    assert.equal(reviewsFor("house-23").length, 42)
    assert.ok(reviewsFor("house-22").length > 30)
    assert.ok(reviewsFor("house-22").every((r) => !/house\s*23/i.test(r.text)))
    const all = (slug) => amenitiesFor(slug).flatMap((c) => c.items)
    assert.ok(all("house-23").includes("Dedicated workspace") && !all("house-23").includes("Game Room"))
    assert.ok(all("house-22").includes("Game Room") && !all("house-22").includes("Dedicated workspace"))
    assert.equal(amenityCount("house-23"), all("house-23").length - amenitiesFor("house-23").find((c) => c.name === NOT_INCLUDED).items.length)
})

test("reviews, one at a time: each large line is the guest's own words, and none about House 23 is under House 22", () => {
    const { voicesFor, reviews } = require("../lib/reviews.ts")
    assert.deepEqual(voicesFor("house-23").map((v) => v.name), ["Lisa", "Estelle", "Linda", "Elvis"])
    assert.deepEqual(voicesFor("house-22").map((v) => v.name), ["Lisa", "Estelle", "Linda"])
    for (const v of voicesFor("house-23")) {
        assert.ok(v.text.includes(v.quote), v.name)
        assert.equal(v.text, reviews.find((r) => r.id === v.id).text)
    }
})

test("House 23 sends guests to its reviews on Airbnb, in Airbnb's red; House 22, which that page isn't about, keeps its list", () => {
    const page = read("components/stay/house-view.tsx")
    const part = page.slice(page.indexOf('id="reviews"'), page.indexOf('id="location"'))
    const [airbnb, list] = part.slice(part.indexOf("{mine ? (")).split(") : (")
    assert.match(airbnb, /className=\{s\.airbnb\} href=\{REVIEWS_ON_AIRBNB\} target="_blank" rel="noopener noreferrer"/)
    assert.match(airbnb, /Verify our reviews on Airbnb/)
    assert.match(list, /setList\("reviews"\)[^]*Show all reviews/)
    assert.ok(page.includes("https://www.airbnb.com/rooms/1386016117652787910/reviews"))
    assert.match(read("components/stay/stay.module.css"), /\.airbnb \{[^}]*background: #ff385c/)
})

// ---------- the photos ----------
function sizeOf(file) {
    const b = fs.readFileSync(path.join(ROOT, "public", file))
    if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)]
    for (let i = 2; i < b.length; ) {
        const mark = b[i + 1]
        if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]
        i += 2 + b.readUInt16BE(i + 2)
    }
}
test("every house photo's size is known, and is the file's own", () => {
    const { houses } = require("../lib/houses.ts")
    const { PHOTO_SIZES } = require("../lib/photo-sizes.ts")
    for (const h of houses) for (const p of [...h.photos, ...h.allPhotos]) assert.deepEqual(PHOTO_SIZES[p.src], sizeOf(p.src), p.src)
})

test("photo page: every photo once, in order, and none left alone in a row", () => {
    for (let n = 3; n <= 70; n++) {
        const rows = bloom.rowsOf(n)
        assert.deepEqual([0, ...rows.flatMap((r) => Array.from({ length: r.n }, (_, i) => r.from + i))], Array.from({ length: n }, (_, i) => i))
        assert.ok(rows.every((r) => r.n > 1), String(n))
    }
})

test("photo page: a photo on its way is moved, scaled and trimmed to fill its box exactly, never stretched", () => {
    for (const tall of [1.25, 1.5, 2 / 3])
        for (const box of [{ x: 0, y: 0, w: 390, h: 506 }, { x: 20, y: 72, w: 350, h: 350 }, { x: 28, y: 100, w: 54, h: 66 }]) {
            const f = bloom.spotIn(box, tall, 390, 16)
            near(f.x + f.l * f.s, box.x)
            near(f.y + f.t * f.s, box.y)
            near((390 - f.l - f.r) * f.s, box.w)
            near((390 * tall - f.t - f.b) * f.s, box.h)
        }
})

test("photo page: it settles in about a second, and a pull goes back only when far or quick enough", () => {
    const p = { x: 0, v: 0, goal: 1, wait: 0 }
    let t = 0
    while (bloom.step(p, 1 / 60, ...bloom.LEAD) && t < 5) t += 1 / 60
    assert.ok(t < 1.1)
    near(p.x, 1)
    assert.equal(bloom.goesBack(111, 0), true)
    assert.equal(bloom.goesBack(60, 0.8), true)
    assert.equal(bloom.goesBack(70, 0.1), false)
    assert.equal(bloom.goesBack(200, -0.6), false)
})

// ---------- saved and emailed, on a real database ----------
const dbTest = (name, fn) => test(name, { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, fn)
let client
async function sql(text, params) {
    if (!client) {
        client = new (require("pg").Client)({ connectionString: TEST_DB })
        await client.connect()
    }
    return (await client.query(text, params)).rows
}
after(async () => {
    await client?.end()
    await globalThis.pgPool?.end()
})
async function call(method, body, cookie) {
    const { NextRequest } = require("next/server")
    const headers = { "content-type": "application/json", ...(cookie ? { cookie } : {}) }
    const res = await require("../app/api/bookings/route.ts")[method](new NextRequest("http://localhost/api/bookings", { method, headers, body: JSON.stringify(body) }))
    await new Promise((r) => setTimeout(r, 50))
    return { status: res.status, json: await res.json() }
}
const clean = async () => {
    for (const t of ["bookings", "blocked_dates", "guide_access", "notifications", "house_settings"]) await sql(`DELETE FROM ${t}`)
    fakeResend.reset()
}
const toGuest = () => fakeResend.sent.filter((m) => m.to === "aline@example.com").map((m) => m.subject)

dbTest("a booking from the page is saved, emailed to the guest at once, and the confirmation follows when it is approved", async () => {
    await clean()
    const made = await call("POST", stay.bookingBody(REQUEST))
    assert.equal(made.status, 201)
    const [row] = await sql("SELECT guest_name, guest_email, check_in, check_out, nights, guests, total::float, status FROM bookings")
    assert.deepEqual(row, { guest_name: "Aline Uwase", guest_email: "aline@example.com", check_in: "2027-01-15", check_out: "2027-01-18", nights: 3, guests: 2, total: 163, status: "pending" })
    assert.equal(toGuest().length, 1)
    assert.match(toGuest()[0], /^We have your request/)
    const cookie = await require("./helpers/admin-cookie.cjs").adminCookie()
    await call("PATCH", { id: made.json.booking.id, status: "confirmed" }, cookie)
    assert.match(toGuest()[1], /^Your reservation is confirmed/)
    // sent again once approved: refused with the nights, which is what the page shows
    const again = await call("POST", stay.bookingBody(REQUEST))
    assert.equal(again.status, 409)
    assert.deepEqual(again.json.unavailableDates, ["2027-01-15", "2027-01-16", "2027-01-17"])
    assert.equal((await sql("SELECT 1 FROM bookings")).length, 1)
})

dbTest("control: without an email it is saved all the same, and only the host is emailed", async () => {
    await clean()
    const made = await call("POST", stay.bookingBody({ ...REQUEST, form: { ...FORM, email: " " } }))
    assert.equal(made.status, 201)
    assert.equal(toGuest().length, 0)
    assert.equal(fakeResend.sent.length, 1)
    await clean()
})
