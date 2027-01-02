import { Cormorant_Garamond, Figtree } from "next/font/google"

// The house page's own letters; the rest of the website doesn't load them
const figtree = Figtree({ subsets: ["latin"], variable: "--font-stay" })
const italic = Cormorant_Garamond({ subsets: ["latin"], weight: "500", style: "italic", variable: "--font-stay-italic" })

export const stayFonts = `${figtree.variable} ${italic.variable}`
