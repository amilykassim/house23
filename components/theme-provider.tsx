'use client'

import * as React from 'react'
import { usePathname } from 'next/navigation'
import { ThemeProvider as NextThemesProvider } from 'next-themes'
import { themeFor, THEMES, THEME_STORAGE_KEY, DEFAULT_THEME } from '@/lib/site-theme'

/**
 * Picks the theme for the page being shown (lib/site-theme.ts): visitors switch
 * the website between day and dark; the back office and its sign-in page each
 * have one fixed look.
 *
 * The key starts next-themes afresh when someone crosses between the website
 * and the back office. Without it, next-themes remembers "forced" as the theme
 * and the visitor's own choice is lost until they reload.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { area, forcedTheme } = themeFor(usePathname())

  return (
    <NextThemesProvider
      key={area}
      attribute="class"
      themes={[...THEMES]}
      defaultTheme={DEFAULT_THEME}
      forcedTheme={forcedTheme}
      enableSystem={false}
      storageKey={THEME_STORAGE_KEY}
    >
      {children}
    </NextThemesProvider>
  )
}
