# Naturals Local-First Demo — Architecture & Future Integration

The demo is completely self-contained: no backend, database, auth server, payment
gateway or external AI. All data lives in a versioned on-device demo store.
This document maps the current local seams to the production integrations a
future engagement would need. Nothing here is implemented against a remote
system today.

## Local architecture

| Layer | Implementation | Role |
| --- | --- | --- |
| Screens | `src/screens/*` (Home, Explore/Discover, Salons, Booking, Bookings, Offers, Reviews, TryOn, Profile, Rewards, Assistant, Notifications, Admin) | UI only; read/write through context actions |
| App state | `src/context.tsx` (`NaturalsContext`) + `App.tsx` loaders/actions | Session, catalogue, bookings, loyalty, notifications, waitlist, feedback, favourites, preferences, family, assistant |
| Transport seam | `src/http.ts` `request()` | In demo mode routes to the local router; in `online` mode uses `fetch` against `EXPO_PUBLIC_API_URL`. **This is the single swap point for a real API.** |
| Local "backend" | `src/demo/router.ts` (`DemoRouter`) | Implements every endpoint the UI calls: public catalogue, auth, `/me`, bookings + availability, reviews, admin CRUD, developer diagnostics/settings, loyalty, notifications, waitlist, feedback/polls, favourites, preferences, family, assistant |
| Local data service | `src/demo/store.ts`, `src/demo/types.ts`, `src/demo/data.json` | Versioned seed snapshot → `DemoState` (users, 52 branches, services, named stylists per branch, seeded booking history, loyalty accounts, notifications, polls…). Persisted with AsyncStorage (`naturals-demo-state`), rehydrated on startup, resettable from the header demo banner |
| Recommendation engine | `src/demo/assistant.ts` | Rule-based keyword matching over the sample catalogue + saved preferences. Clearly a local demo engine — no AI service |
| UI kit | `src/ui.tsx`, `src/theme.ts`, `src/layout.tsx`, `src/components.tsx` | Design system, themes (Women/Men), header, 5-tab bottom navigation (Home · Bookings · Discover · Rewards · Profile) |

## Repository equivalents (future production mapping)

The demo router's per-resource handlers are the local equivalents of the
repositories/services a production app would call. Swapping `http.ts` from
the demo router to real endpoints (or injecting per-resource clients behind
the same context actions) replaces them without touching screens.

| Demo seam (today) | Production replacement |
| --- | --- |
| `GET/POST /auth/*`, `/me`, `/me/preferences` | Naturals identity/CRM (OTP, social, account linking); customer profile service |
| `GET /services`, `/categories`, `/availability`, `/salons/:id/staff` | Catalogue + branch/stylist availability service (authoritative slots, holidays, buffer times) |
| `GET/POST /bookings`, reschedule/cancel, admin booking CRUD | Appointment service (POS/calendar sync, no-show handling, reminders engine) |
| `/admin/*` (services, branches, branch prices/services, campaigns, media, content, users, reviews, audit) | Admin/back-office APIs with role-based access; media via CDN upload pipeline |
| `/reviews`, `/feedback`, `/polls` | Reviews/feedback platform (moderation, verified-visit flags, anti-spam) |
| `/loyalty`, `/loyalty/redeem`, coupons | Loyalty platform (points ledger, tiers, earn/burn rules, fraud controls, POS redemption) |
| `/notifications` | Push/email/SMS gateway (APNs/FCM) with template + preference centre; current inbox is **simulated in-app only** |
| `/waitlist` | Waitlist service tied to live availability + messaging gateway |
| `/family`, `/favourites`, assistant history | CRM extensions (household accounts, preference store, consent/DPDP handling) |
| `/assistant/messages` + `src/demo/assistant.ts` | Real AI assistant service (model hosting, guardrails, personalisation data) — or keep on-device recommendations |
| TryOn (`src/screens/TryOn.tsx`) | Server/on-device CV model for hair colour/hairstyle transfer; today it is an honest local preview with no upload |
| Payments | None today. Booking confirmation currently needs no payment; a production flow would add a payment gateway + refund policy |

## Data & privacy notes for production

- Demo state is stored unencrypted in AsyncStorage and is **sample data only**;
  production must use encrypted storage for tokens/PII and server-side
  authorisation (the demo's `demo.<role>.<id>` tokens are not security).
- Seeded records (52 branches, stylists, booking history, points, votes) are
  fictional demo records, labelled as such in the UI; never present them as
  real Naturals customer data.
- Demo reset (header banner) restores the seed snapshot and clears local
  edits; production would replace this with account sync/logout semantics.
