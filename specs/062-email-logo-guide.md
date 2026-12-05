# 062 · The logo in emails, and `EMAIL_LOGO_URL`

Companion to `062-email-sending-rework.md` (§10.1). Written 2026-12-05, to keep for when the new logo is made.

## Today

Every email, to customers and to the shop, has a navy header (`#2d3473`) with the storefront's logo file,
`https://iqbalbookdepot.com/ibd-logo-main.png`, shown 232 px wide. That file has a white background, so it appears as a
white box on the navy. The owner's choice (2026-12-05) is to keep it until a logo drawn for navy exists.

## Making the navy-background logo

| What | Needs to be |
|---|---|
| File | PNG, about 700 px wide, so it stays sharp when shown 232 px wide. Keep it under 100 KB |
| Shape | About as wide and flat as today's logo (1415 × 367, close to 4 : 1). A taller file makes a taller header |
| Background | Exactly `#2d3473` (the site's navy), or transparent |
| Lettering | White or very light: today's black lettering would not show on navy |
| Pencil | Outlined or recoloured: its navy body would disappear into the header |
| Space around | A small margin on every side, so nothing touches the edge |

## Using it

1. Upload the file to Cloudinary as a normal public image (not "authenticated" like the payment receipts).
2. Copy its `https://res.cloudinary.com/...` link, ending in `.png`. Do not add `f_auto`: it can serve formats that
   some mail apps cannot show.
3. Open the link in a private browser window. It must show without signing in.
4. On the Hugging Face Space: Settings → Variables and secrets → New variable (it is not a secret). Name
   `EMAIL_LOGO_URL`, value the link. The Space restarts.
5. Place a test order and look at the email on a phone, in light and dark mode.

No code change and no deploy are needed.

## The setting: `EMAIL_LOGO_URL`

| | |
|---|---|
| What it does | The address of the picture at the top of every email |
| Needed | No. Unset or empty means `https://iqbalbookdepot.com/ibd-logo-main.png` |
| Value | A public `https` link to a PNG or JPEG |
| Affects | Emails sent after the change, customer and shop alike. Not the website's logo |
| Size | Shown 232 px wide; the height follows the file's shape |
| If pictures are blocked | The shop's name shows in white instead |
| To undo | Delete the variable; the Space restarts and emails show the website's logo again |

**Keep old files online.** An email already in someone's inbox keeps loading the link it was sent with. Deleting or
renaming that image on Cloudinary (or `ibd-logo-main.png` on the storefront) removes the logo from those emails.

Code: `logoUrl()` in `src/services/email/theme.ts`; the header is `logoHeader` in `src/services/email/components.ts`.
