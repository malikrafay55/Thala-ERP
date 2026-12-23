# UI tokens and themes

The screens use shadcn/ui components (new-york style, CSS variables) from `src/shared/ui/` and the theme tokens in `src/index.css`. Colours are never hard-coded in screens; they read these tokens, so light and dark mode follow automatically.

## Themes

- Default: follows the Windows light or dark setting and changes with it.
- The account menu at the foot of the sidebar offers Light, Dark and Same as Windows. The choice is kept on the computer under the `thalas-theme` key (no value means Same as Windows).
- `public/theme-init.js` applies the theme before the first paint. It is an external file because the Content Security Policy allows no inline script.
- Print previews (`.paper`) always use the light values, so paper stays white with dark text in dark mode.

## Status colours

Status is coloured text with words, never a pill or badge: `text-danger` (overdue, refused), `text-warn` (due soon, running low), `text-ok`, `text-info`. Notices use the matching surfaces (`bg-danger-surface`, `bg-warn-surface`, `bg-info-surface`) with their borders.

## Type scale

Five steps: `text-caption` 13 px, `text-body` 15 px, `text-lead` 17 px, `text-title` 20 px, `text-display` 26 px.

## Surfaces and accent

- Light: the page (`--background`) is a light neutral grey and cards, tables, dialogs, sheets, inputs and menus are white (`--card`, `--popover`), so a card stands off the page. Borders and muted text are a step darker than in 0.1.7.
- Dark: neutral near-black greys with no colour tint. The page is the darkest step; cards, dialogs and menus are one step lighter.
- Teal is the accent only: primary buttons (`--primary`), the active page in the sidebar (`--sidebar-active-foreground`), focus rings (`--ring`) and links (`--link`, used by the link button). Hovered sidebar items use a neutral grey.
- Dialogs, sheets, alert dialogs, the image viewer, selects, inputs, text areas, outline buttons and the active tab use `bg-card`, never the page colour.
- Print paper (`.paper`) keeps the light values with a white `--background`, so a print preview is white in both themes.

## Contrast (WCAG AA, 0.1.8 tokens, computed from src/index.css)

| Pair | Light | Dark |
| --- | --- | --- |
| Body text on page / card / muted surface | 16.0 / 17.7 / 15.5 | 16.2 / 15.0 / 13.9 |
| Muted text on page / card / muted / secondary / popover | 6.7 / 7.4 / 6.4 / 6.3 / 7.4 | 7.9 / 7.3 / 6.8 / 6.4 / 7.0 |
| Primary button text | 5.5 | 7.5 |
| Link on page / card | 5.8 / 6.4 | 10.6 / 9.8 |
| Red text on page / card / its tint | 6.0 / 6.6 / 5.8 | 8.7 / 8.0 / 7.6 |
| Amber text on page / card / its tint | 6.0 / 6.6 / 6.0 | 10.3 / 9.5 / 8.3 |
| Green text on page / card | 6.4 / 7.1 | 10.6 / 9.8 |
| Blue text on card / its tint | 6.9 / 6.0 | 9.9 / 9.1 |
| Sidebar text on sidebar | 12.8 | 12.8 |
| Active sidebar item on its highlight | 6.2 | 9.5 |
| Destructive button text | 6.6 | 6.5 |
| Area map name on its count shade (`--map-0` to `--map-5`, strong pair on 4 and 5) | 4.5 or more | 4.5 or more |

Every text pair is 4.5 or more. Borders are not text: card on page 1.1 (light) and 1.1 (dark), input border on card 1.8 and 1.6; the border line carries the separation.

## Screens still on the 0.1.6 layout

Their styles live in `src/legacy.css`, scoped to `.legacy` (the content area, the sign-in screen and their portals) and recoloured onto the tokens above. Each milestone that rebuilds a screen deletes its rules there.
