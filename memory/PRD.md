# Brevo CRM & Analytics — iPhone App (PRD)

## Original Problem Statement
"Check Brevo app and all the APIs and do a simple iPhone app with the reporting of all
campaigns and also capability to see a contact and to edit and create a contact. Use API of Brevo."
Follow-up: replace API-key auth with **Brevo OAuth 2.0** login (mandatory login at startup, no API key).

## User Choices
- Design: Clean & minimal (light).
- Auth: **Brevo OAuth 2.0** (authorization code flow). No API key. Login mandatory at startup.
- Features: campaign reporting + view/edit/create contacts. Individual contacts only.

## Architecture
- **Frontend:** React Native + Expo (SDK 54), expo-router, bottom tabs. Login gated at root + tab layout.
  - Auth: BrevoContext holds an opaque **session token** (secure storage). Login opens the backend
    OAuth start URL via expo-web-browser `openAuthSessionAsync`, receives the session token back via
    deep link (`frontend://oauth-complete?token=...`) or web route `/oauth-complete`.
  - All /api calls send `Authorization: Bearer <sessionToken>`.
  - Keyboard: react-native-keyboard-controller. Tokens in /app/frontend/src/theme.ts.
- **Backend:** FastAPI + Motor/MongoDB. Confidential OAuth client (holds client_secret server-side).
  - Auth routes: GET /api/auth/brevo/login (302 → Brevo authorize), GET /api/auth/brevo/callback
    (code→token exchange, creates session doc, 302 back to app with token), GET /api/auth/me,
    POST /api/auth/logout.
  - Sessions stored in Mongo (`sessions`): access_token, refresh_token, expires_at (epoch), account.
    Access token auto-refreshed via refresh_token when expired (`get_session` dependency).
  - Brevo data routes /api/brevo/* proxy to https://api.brevo.com/v3 with `Authorization: Bearer <accessToken>`.
- **Env (backend/.env):** BREVO_CLIENT_ID, BREVO_CLIENT_SECRET, BREVO_REDIRECT_URI, BREVO_SCOPES.
  - Scopes: account:read campaigns.email:read contacts:read contacts:write.
  - Redirect URI (preview): https://<preview-host>/api/auth/brevo/callback

## User Personas
- Marketer / small-business owner managing Brevo campaigns + contacts from an iPhone.

## Implemented
- 2026-07-15 (v1): API-key MVP — Settings key entry, Campaigns + detail, Contacts + detail,
  Create/Edit contact, backend Brevo proxy. (Superseded by OAuth.)
- 2026-07-17 (v2): **Brevo OAuth 2.0** login replaces API key. Login screen, mandatory auth gate,
  backend OAuth start/callback + session store + auto-refresh, session-protected data routes,
  Settings shows connected account + Sign out. Verified: 401 gates, login-not-configured 500,
  unauth deep-route redirects to /login, login UI renders.

## Backlog / Remaining
- P0: User must supply BREVO_CLIENT_ID / BREVO_CLIENT_SECRET and register the redirect URI + scopes
  in their Brevo OAuth app to enable real login (currently placeholders → login returns 500).
- P1: Live smoke test of OAuth round-trip + data flows (needs credentials, best on Expo Go / build).
- P1: Handle mid-session 401 in data screens by redirecting to /login.
- P1: Contacts pagination / infinite scroll (loads first 100).
- P2: Campaign trend charts; add production redirect URI to Brevo app after deploy.

## Next Tasks
1. Add Brevo OAuth credentials to backend/.env; register redirect URI + scopes in Brevo.
2. Smoke-test login + campaigns/contacts CRUD.

## Implemented (2026-09-23)
- Fix: SettingsRow value text no longer squeezes labels vertically — value now has flexShrink: 1, minWidth: 0, textAlign: "right" (long values truncate with "…"). Fixes Profile Address row and all value rows app-wide.
- Removed local Date/Time format toggles from Settings (Brevo has no such API). Display group now has one "Date & time format" row redirecting to Brevo web localization settings.
- Hardcoded single app-wide datetime format in src/lib/datetime.ts: "12 Sep 2026, 14:30" (D MMM YYYY, HH:mm, device TZ). Removed timeFormat/dateFormat keys from prefs.ts.

## Backlog
- P1: Rebuild Account screen (blocked: need raw marketingAutomation payload shape + identity scope confirmation from user).
- P1: Phase 2 Naos structural translation (dark SummaryCard, FilterChip counts, Delivery Funnel) — on hold.
- P2: WhatsApp/Landline-only contact creation (blocked: pending confirmation Brevo API accepts it).
- P2: Rewrite outdated backend tests (test_brevo_proxy.py still asserts API-key flow).
- P2: Campaign trend charts; category chips for campaign status filtering.

## Update — Contacts search-as-you-type + Android deep-link fix
- Android deep-link: app/_layout.tsx initialRouteName="index" + <Stack.Screen name="index"> before contact/form; contact/form has a no-session <Redirect href="/login">, hardware-back + X use canGoBack()?back():replace("/(tabs)/contacts"). Same back pattern on campaign/contact detail.
- Contacts search now search-as-you-type (no Search tap). Two sections:
  - "In loaded contacts": instant contains-match (from 1 char) over loaded list — first/last/full name, email, phone digits.
  - "All contacts in Brevo": debounced 400ms (from 2 chars) — full email -> GET /contacts/{email}; 7+ digits -> phone_id lookup; else name -> NEW backend GET /api/brevo/contacts-search?name= (equals on FIRSTNAME & LASTNAME, raw + capitalised for case-sensitivity, merged/deduped). Deduped vs loaded section; deleted-cache filtered; stale responses ignored via request-id ref.
- Removed diagnostic console.logs ([startup] getInitialURL, [contact-detail] back pressed).

## UI Refresh Batch 2/4 — Campaign detail (DONE)
- New header (back link, wrapping title, sender · #id, status pill + date), sticky bottom action bar per status
- Sent: deliverability warning (<80% delivered, sent>=10), 4 rate tiles, Bounces card with Soft/Hard pills
- Suspended/Scheduled not sent: paused banner, "No results yet" dashed card, Details card
- Drafts: readiness checklist (Sender/Recipients/Subject/Design), ready vs not-ready banners & buttons; "Schedule or send now" shows "Coming next" toast (sheet in batch 3)
- Fixed: deep link/reload spinner on campaign & contact detail; toasts no longer block taps
- Demo fixture #243 (2.04% delivery) added

## UI Refresh Batch 3/4 — Send now / Schedule (DONE in demo; live acceptance pending by user)
- New ScheduleSheet (src/components/ScheduleSheet.tsx): segmented Send now | Schedule, custom date/time wheels (60 days, 5-min steps), phone time zone note, inline errors above footer, inline ConfirmDialog (no stacked modals), double-tap guard
- Backend readiness/send-now/schedule endpoints already existed (server.py ~501-665); schedule re-sends listIds/segmentIds + existing exclusions
- Batch 2 leftovers fixed: 2-line tile labels ("click rate"), stacked confirm buttons <400px, unsupported recipients hint, "Keep paused"
- Fixes: DST-safe offset for picked date, API error detail passed to app

## UI Refresh Batch 4/4 — Contact detail, form, settings, login, clean-up (DONE)
- Contact detail redesigned (back/Edit header, tinted avatar, subscription tags, 90-day activity card, contact info with channel tags, outline delete)
- Contact form restyled (16 radius inputs, "Create contact"/"Save"); all 7 fields kept
- Settings simplified: account card, Manage on Brevo web (4 links), App refresh toggle, Support help center, Sign out
- Login: Terms · Privacy links; decorative cards hidden below 720px height
- All Brevo web URLs are constants in src/lib/open-web.ts (user-confirmed)
- Clean-up: fictional demo data, theme tokens for status pills, recipients diagnostic log removed, TS fixes, toast raised above campaign bottom bar
- Settings/diagnostics and settings/permissions screens no longer linked from Settings (files remain)

## Campaigns tab polish + tab bar (DONE)
- Full-width white search field; filter row with status pill (left) + round purple sort button (right)
- Status sheet: handle, X close, radio rows (role radio, aria-checked), no coloured dots
- Tab bar: Feather send/users/settings icons (26), labels below, active purple, 1px top border
- New theme tokens: borderControl, borderTabBar, onControl, ink, backdrop

## Campaigns fixed header + links (DONE)
- Campaigns title/search/filter row fixed at top (collapsing header removed on this screen); "Search name or subject"; "Status: View all" pill; Feather search/chevron/x icons
- WEB_CAMPAIGN_REPORT_URL -> marketing-reports/email/<id>/overview; WEB_SENDERS_URL for low-delivery warning ("Review your senders on Brevo web")

## Campaign detail tweaks (DONE)
- Scheduled/Running: zero Performance tiles + Bounces card (no empty-state/Details); Suspended keeps paused banner + No results + Details
- "Suspend sending" text-only; suspend/resume dialogs: side-by-side "Cancel" | "Suspend"/"Resume", radius 24, 22px title
- New Button variant "neutral"; web focus outline removed on buttons

## Send sheet + checklist tweaks (DONE)
- Send sheet: title only (20px) + Feather X; Feather calendar/clock/globe/send icons; note "Uses your phone's time zone (GMT±hh:mm)."
- Draft checklist "To do": todoBg/todoText tag, amber todoIcon circle
- Button gained `featherIcon` prop

## Contacts polish (DONE)
- Fixed header: "Contacts" 32px + black round add button (FAB removed), count under title, white search "Search name, email or phone" with Feather icon
- Avatars single colour (avatarBg/avatarFg), 40px list / 72px detail
- Contact cards (border, radius 16, 12px gaps), grey channel chips, "Unsubscribed" chip on its own line
- Form: Create/Save disabled (grey) until Email, SMS or WhatsApp filled
- Success toast: #EFFAF7, green outline check, X close (44x44)
- Contact detail: centred red "Delete contact" text button with trash icon

## Form trim + sort icon (DONE)
- Contact form fields: Email, First name, Last name, SMS, WhatsApp only (Landline/External ID removed; existing values on Brevo are never sent, so they're kept on edit)
- Campaign sort icon: MaterialCommunityIcons swap-vertical 20px accent
- Sort icon: arrow-up + arrow-down side by side (marginLeft -6), accent
- Sort icon: designer SVG via react-native-svg (src/components/SortIcon.tsx), 18px in 36px circle
