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

## Contrast (WCAG AA, measured on the approved prototype tokens)

| Pair | Light | Dark |
| --- | --- | --- |
| Body text on background | 14.8 | 15.0 |
| Muted text on background / card / muted surface | 5.8 / 5.8 / 5.3 | 7.6 / 7.0 / 6.4 |
| Red (overdue) text on background | 6.6 | 8.2 |
| Red on its tinted notice | 5.8 | 6.9 |
| Amber on its tint | 5.4 | 7.4 |
| Blue on its tint | 5.5 | 8.0 |
| Primary button text | 5.5 | 7.2 |
| Destructive button text | 6.6 | 6.5 |
| Area map name on its count shade (`--map-0` to `--map-5`, strong pair on 4 and 5) | 4.5 or more | 4.5 or more |

## Screens still on the 0.1.6 layout

Their styles live in `src/legacy.css`, scoped to `.legacy` (the content area, the sign-in screen and their portals) and recoloured onto the tokens above. Each milestone that rebuilds a screen deletes its rules there.
