import AsyncStorage from "@react-native-async-storage/async-storage";
import { DEMO_ACCOUNTS, DEMO_STATE_VERSION, EMPTY_DEMO_STATE, DemoState, DemoUser } from "./types";
import type { Booking, ReviewSummary, Stylist } from "../api";
import snapshot from "./data.json";

const STORAGE_KEY = "naturals-demo-state";

type SnapshotBody = { status: number; body: unknown };

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function snapshotBody(path: string): unknown {
  const entry = (snapshot as Record<string, SnapshotBody>)[path];
  return entry ? entry.body : undefined;
}

/** Deterministic PRNG so the seeded demo history is identical after every reset. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED_CUSTOMERS: Array<{ name: string; email: string }> = [
  { name: "Demo Customer", email: "demo@naturals.example" },
  { name: "Rani Velu", email: "rani.velu@example.com" },
  { name: "Arun Kumar", email: "arun.kumar@example.com" },
  { name: "Deepa Suresh", email: "deepa.suresh@example.com" },
  { name: "Manoj Raj", email: "manoj.raj@example.com" },
  { name: "Revathi Anand", email: "revathi.anand@example.com" },
  { name: "Karthik Subramani", email: "karthik.s@example.com" },
  { name: "Janani Moorthy", email: "janani.m@example.com" },
];

/**
 * A believable booking history (past 3 weeks + a few upcoming) so the admin
 * overview/analytics and the demo customer's Bookings list are alive on
 * first launch instead of starting from zero. Future bookings never start
 * before 12:00, so scripted demo bookings at 10:00 always find a free stylist.
 */
function seedDemoBookings(state: DemoState): Booking[] {
  const rand = mulberry32(20261210);
  const activeSalons = state.salons.filter((s) => s.is_active);
  const activeServices = state.services.filter((s) => s.is_active);
  if (!activeSalons.length || !activeServices.length) return [];
  const rows: Booking[] = [];
  const busy = new Set<string>();
  const offer = state.offers.find((o) => o.code.toUpperCase() === "WELCOME10") ?? state.offers[0];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 0; i < 72; i += 1) {
    const salon = activeSalons[Math.floor(rand() * activeSalons.length)];
    const service = activeServices[Math.floor(rand() * activeServices.length)];
    const salonStaff = state.staff.filter((s) => s.salon_id === salon.id);
    const stylist: Stylist | undefined = salonStaff[Math.floor(rand() * salonStaff.length)];
    if (!stylist) continue;
    const dayOffset = Math.floor(rand() * 29) - 21; // -21 .. +7
    const day = new Date(today.getTime() + dayOffset * 86400000);
    const date = day.toISOString().slice(0, 10);
    const startHour = dayOffset < 0 ? 10 + Math.floor(rand() * 9) : 12 + Math.floor(rand() * 8);
    const start = new Date(day);
    start.setHours(startHour, rand() < 0.5 ? 0 : 30, 0, 0);
    const end = new Date(start.getTime() + service.duration_minutes * 60000);
    const guardKey = `${salon.id}:${stylist.id}:${date}`;
    // Keep a stylist free of overlapping seeded bookings on the same day.
    const overlap = rows.some(
      (b) =>
        b.salon.id === salon.id &&
        b.stylist.id === stylist.id &&
        b.date === date &&
        b.status === "confirmed" &&
        `${date}T${b.start_time}` < end.toISOString().slice(0, 16) &&
        `${date}T${b.end_time}` > start.toISOString().slice(0, 16),
    );
    if (busy.has(guardKey) && overlap) continue;
    busy.add(guardKey);

    const priceNum = Number(service.price) || 0;
    const useOffer = offer && rand() < 0.15;
    const discountNum = useOffer ? (priceNum * offer.discount_percent) / 100 : 0;
    const customer = SEED_CUSTOMERS[Math.floor(rand() * SEED_CUSTOMERS.length)];
    const roll = rand();
    const status = dayOffset < 0 ? (roll < 0.12 ? "cancelled" : "completed") : (roll < 0.1 ? "cancelled" : "confirmed");
    rows.push({
      id: rows.length + 1,
      reference: `NTL-S${String(1000 + i)}`,
      status,
      date,
      start_time: start.toTimeString().slice(0, 5),
      end_time: end.toTimeString().slice(0, 5),
      salon: JSON.parse(JSON.stringify(salon)),
      service: JSON.parse(JSON.stringify(service)),
      stylist: { ...stylist },
      price: priceNum.toFixed(2),
      discount: discountNum.toFixed(2),
      total: (priceNum - discountNum).toFixed(2),
      offer_code: useOffer ? offer.code : null,
      customer_name: customer.name,
      customer_email: customer.email,
    });
  }
  return rows.sort((a, b) => `${a.date}T${a.start_time}`.localeCompare(`${b.date}T${b.start_time}`));
}

function seedFromSnapshot(): DemoState {
  const state: DemoState = JSON.parse(JSON.stringify(EMPTY_DEMO_STATE));
  const services = asArray(snapshotBody("/services"));
  if (services.length) state.services = services as DemoState["services"];
  const salons = asArray(snapshotBody("/salons"));
  if (salons.length) state.salons = salons as DemoState["salons"];
  const categories = asArray(snapshotBody("/categories"));
  if (categories.length) state.categories = categories as DemoState["categories"];
  const offers = asArray(snapshotBody("/offers"));
  if (offers.length) state.offers = offers as DemoState["offers"];
  const campaigns = asArray(snapshotBody("/public/campaigns"));
  if (campaigns.length) state.campaigns = campaigns as DemoState["campaigns"];
  const content = snapshotBody("/public/content");
  if (content && typeof content === "object") state.content = Object.entries(content as Record<string, unknown>).map(([key, value]) => ({
    id: 0,
    key,
    value: String(value),
    content_type: "text",
    updated_by: null,
    updated_at: new Date().toISOString(),
  }));
  const settings = snapshotBody("/app/settings");
  if (settings && typeof settings === "object") state.settings = settings as Record<string, string>;
  // Ensure every active service is bookable at every active salon in demo mode.
  const branchPrices: Record<number, DemoState["branchPrices"][number]> = {};
  let branchPriceId = 1;
  for (const salon of state.salons) {
    const rows: DemoState["branchPrices"][number] = [];
    for (const service of state.services) {
      if (service.is_active) {
        rows.push({ id: branchPriceId++, service_id: service.id, salon_id: salon.id, price: service.price, is_available: true });
      }
    }
    branchPrices[salon.id] = rows;
  }
  state.branchPrices = branchPrices;
  state.nextIds.branchPrice = branchPriceId;

  // Named stylists per branch (3 each), deterministic so demo staff choices are stable.
  const stylistNames = [
    "Aisha Rahman", "Priya Nair", "Kavitha Menon", "Divya Shree", "Ananya Iyer",
    "Meera Joseph", "Lakshmi Prabhu", "Sara Thomas", "Nithya Rani", "Farah Khan",
  ];
  const stylistTitles = ["Senior Stylist", "Stylist · Colour specialist", "Stylist · Skin & spa"];
  let stylistId = 1;
  state.salons.forEach((salon, salonIndex) => {
    for (let j = 0; j < 3; j += 1) {
      state.staff.push({
        id: stylistId++,
        name: stylistNames[(salonIndex * 3 + j) % stylistNames.length],
        title: stylistTitles[j],
        salon_id: salon.id,
      });
    }
  });
  state.nextIds.stylist = stylistId;
  const reviews = asArray(snapshotBody("/reviews"));
  if (reviews.length) state.reviews = reviews as DemoState["reviews"];
  const bookings = asArray(snapshotBody("/bookings"));
  if (bookings.length) state.bookings = bookings as DemoState["bookings"];
  else state.bookings = seedDemoBookings(state);
  const summary = snapshotBody("/reviews/summary");
  if (summary && typeof summary === "object") {
    const s = summary as { salon_id?: number };
    if (typeof s.salon_id === "number") {
      state.reviewSummaryBySalon[s.salon_id] = summary as ReviewSummary;
    }
  }
  // Advance id cursors past seeded data so new records never collide.
  const maxBy = (arr: { id: number }[], def: number) => (arr.length ? Math.max(...arr.map((x) => x.id)) + 1 : def);
  state.nextIds.booking = maxBy(state.bookings, state.nextIds.booking);
  state.nextIds.review = maxBy(state.reviews, state.nextIds.review);
  state.nextIds.campaign = maxBy(state.campaigns, state.nextIds.campaign);
  state.nextIds.media = maxBy(state.media, state.nextIds.media);
  state.nextIds.auditLog = maxBy(state.auditLogs, state.nextIds.auditLog);
  state.nextIds.service = maxBy(state.services, state.nextIds.service);
  state.nextIds.salon = maxBy(state.salons, state.nextIds.salon);
  state.nextIds.user = 4;

  // Seed demo users so documented credentials work offline (see DEMO_ACCOUNTS).
  const seedNames: Record<string, string> = {
    "admin@naturals.example": "Naturals Admin",
    "developer@naturals.example": "Naturals Developer",
    "demo@naturals.example": "Demo Customer",
  };
  const seedIds: Record<string, number> = {
    "admin@naturals.example": 1,
    "developer@naturals.example": 2,
    "demo@naturals.example": 3,
  };
  state.users = DEMO_ACCOUNTS.map((account) => ({
    id: seedIds[account.email] ?? 0,
    name: seedNames[account.email] ?? account.label,
    email: account.email,
    role: account.role,
    passwordHash: account.password,
  }));

  // Loyalty demo account for the demo customer (id 3): Gold tier, sample history.
  const demoCustomerId = seedIds["demo@naturals.example"] ?? 3;
  state.loyalty[demoCustomerId] = {
    points: 420,
    lifetime_earned: 1250,
    referral_code: "NAT-DEMO3",
    birthday_claimed_year: null,
    coupons: [],
    transactions: [
      { id: 1, type: "earn", points: 300, label: "Visit points · welcome visit", ref: "NTL-S1001", created_at: new Date(Date.now() - 20 * 86400000).toISOString() },
      { id: 2, type: "earn", points: 450, label: "Visit points · hair spa ritual", ref: "NTL-S1015", created_at: new Date(Date.now() - 12 * 86400000).toISOString() },
      { id: 3, type: "redeem", points: 300, label: "Redeemed · 10% off coupon", ref: "REW-8F2K", created_at: new Date(Date.now() - 9 * 86400000).toISOString() },
      { id: 4, type: "earn", points: 500, label: "Visit points · bridal trial", ref: "NTL-S1040", created_at: new Date(Date.now() - 4 * 86400000).toISOString() },
    ],
  };
  state.nextIds.loyaltyTx = 5;
  state.preferences[demoCustomerId] = {
    hair_type: "Wavy",
    skin_type: "Combination",
    concerns: "Frizz and dullness",
    notes: "Prefers quiet weekday mornings.",
    phone: "+91 90000 00000",
    birthday: null,
    preferred_branch_id: state.salons[0]?.id ?? null,
  };
  state.favourites[demoCustomerId] = { stylists: [], services: [] };

  const upcomingSeed = state.bookings.find((b) => b.status === "confirmed" && b.customer_email === "demo@naturals.example");
  state.notifications = [
    {
      id: 1, user_id: demoCustomerId, kind: "membership", read: false,
      title: "You're Gold tier",
      body: "Your sample loyalty account reached Gold. Points shown here are demo points with no cash value.",
      created_at: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
    {
      id: 2, user_id: demoCustomerId, kind: "promo", read: false,
      title: "Welcome offer · WELCOME10",
      body: "Demo code WELCOME10 takes 10% off one booking in this sample app.",
      created_at: new Date(Date.now() - 1 * 86400000).toISOString(),
    },
  ];
  if (upcomingSeed) {
    state.notifications.push({
      id: 3, user_id: demoCustomerId, kind: "reminder", read: false,
      title: "Upcoming appointment reminder",
      body: `${upcomingSeed.service.name} at ${upcomingSeed.salon.name} on ${upcomingSeed.date} at ${upcomingSeed.start_time}. This is a simulated in-app reminder, not a push notification.`,
      created_at: new Date(Date.now() - 3600000).toISOString(),
    });
  }
  state.nextIds.notification = state.notifications.length + 1;

  state.polls = [
    {
      id: "new-service",
      question: "Which new service should Naturals add next?",
      options: [
        { id: "braid", label: "Braid styling studio", votes: 142 },
        { id: "spa", label: "Hair spa ritual lounge", votes: 98 },
        { id: "beard", label: "Beard trim & care bar", votes: 76 },
      ],
      user_votes: {},
    },
    {
      id: "visit-time",
      question: "When do you prefer to visit?",
      options: [
        { id: "morning", label: "Weekday mornings", votes: 121 },
        { id: "evening", label: "Evenings after work", votes: 88 },
        { id: "weekend", label: "Weekends", votes: 64 },
      ],
      user_votes: {},
    },
  ];

  return state;
}

export class DemoStore {
  private state: DemoState;
  private listeners: Array<(state: DemoState) => void> = [];
  private hydrated = false;

  constructor() {
    this.state = seedFromSnapshot();
  }

  async hydrate(): Promise<DemoState> {
    if (this.hydrated) return this.state;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<DemoState>) : null;
      if (parsed && parsed.version === DEMO_STATE_VERSION) {
        // Fill any fields a partial/older save is missing from a fresh seed,
        // then overlay the saved values so demo edits survive restarts.
        const seed = seedFromSnapshot();
        this.state = {
          ...seed,
          ...parsed,
          staff: parsed.staff?.length ? parsed.staff : seed.staff,
          nextIds: { ...seed.nextIds, ...(parsed.nextIds ?? {}) },
          developerSettings: { ...seed.developerSettings, ...(parsed.developerSettings ?? {}) },
        } as DemoState;
      } else {
        // No save yet, or a save from an older demo shape: start from the seed.
        this.state = seedFromSnapshot();
        await this.persist(this.state);
      }
    } catch {
      this.state = seedFromSnapshot();
    }
    this.hydrated = true;
    return this.state;
  }

  getState(): DemoState {
    return this.state;
  }

  async update(transformer: (draft: DemoState) => void): Promise<DemoState> {
    transformer(this.state);
    await this.persist(this.state);
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  private async persist(state: DemoState): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // AsyncStorage unavailable in some environments; keep in-memory state.
    }
  }

  async resetDemo(): Promise<DemoState> {
    this.state = seedFromSnapshot();
    await this.persist(this.state);
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  subscribe(listener: (state: DemoState) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }
}

export const demoStore = new DemoStore();

/** Module-load timestamp used for demo diagnostics uptime. */
export const DEMO_STARTED_AT = new Date().toISOString();
