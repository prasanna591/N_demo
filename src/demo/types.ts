import type {
  Analytics,
  AppNotification,
  AppSettings,
  AuditLog,
  BranchPrice,
  BranchService,
  Campaign,
  Category,
  ChatMessage,
  CustomerPreferences,
  DeveloperSettings,
  Diagnostics,
  FamilyMember,
  FavouriteIds,
  FeedbackEntry,
  LoyaltyReward,
  LoyaltyTransaction,
  MediaFile,
  Offer,
  PageContent,
  Poll,
  Review,
  ReviewSummary,
  Service,
  Salon,
  Slot,
  Stylist,
  User,
  UserCoupon,
  WaitlistEntry,
  Booking,
} from "../api";

export type DemoRole = "customer" | "admin" | "developer";

export interface DemoUser {
  id: number;
  name: string;
  email: string;
  role: DemoRole;
  /** Never exposed to the client; used only to verify login in the demo router. */
  passwordHash: string;
}

export interface DemoTokenPayload {
  role: DemoRole;
  userId: number;
}

/** Bump whenever the persisted demo shape changes; older saves are re-seeded. */
export const DEMO_STATE_VERSION = 3;

/** Sample reward catalogue for the local loyalty demo. Points have no cash value. */
export const REWARD_CATALOG: LoyaltyReward[] = [
  { id: "pct10", title: "10% off any service", description: "Single-use coupon for 10% off one treatment.", points: 300, kind: "percent_off", percent: 10 },
  { id: "amt200", title: "₹200 off any service", description: "Single-use coupon for ₹200 off one treatment.", points: 500, kind: "amount_off", amount: 200 },
  { id: "pct20", title: "20% off any service", description: "Single-use coupon for 20% off one treatment.", points: 800, kind: "percent_off", percent: 20 },
  { id: "birthday15", title: "Birthday treat · 15% off", description: "A little birthday extra — set your birthday in your profile first.", points: 150, kind: "percent_off", percent: 15, requires_birthday: true },
];

export interface LoyaltyAccount {
  points: number;
  lifetime_earned: number;
  referral_code: string;
  transactions: LoyaltyTransaction[];
  coupons: UserCoupon[];
  birthday_claimed_year: number | null;
}

export interface DemoNotification extends AppNotification {
  user_id: number;
}

export interface DemoWaitlistEntry extends WaitlistEntry {
  user_id: number;
}

export interface DemoFeedbackEntry extends FeedbackEntry {
  user_id: number;
}

export interface DemoPoll {
  id: string;
  question: string;
  options: Array<{ id: string; label: string; votes: number }>;
  user_votes: Record<number, string>;
}

export interface DemoAccount {
  role: DemoRole;
  label: string;
  email: string;
  password: string;
}

/** One-tap demo credentials surfaced on the Auth screen in demo mode. */
export const DEMO_ACCOUNTS: DemoAccount[] = [
  { role: "customer", label: "Demo customer", email: "demo@naturals.example", password: "Demo@123" },
  { role: "admin", label: "Demo admin", email: "admin@naturals.example", password: "Admin@123" },
  { role: "developer", label: "Demo developer", email: "developer@naturals.example", password: "Dev@123" },
];

export interface DemoState {
  version: number;
  users: DemoUser[];
  /** Named stylists per branch, seeded once so availability/booking honour staff choice. */
  staff: Stylist[];
  bookings: Booking[];
  reviews: Review[];
  reviewSummaryBySalon: Record<number, ReviewSummary>;
  services: Service[];
  salons: Salon[];
  campaigns: Campaign[];
  content: PageContent[];
  settings: Record<string, string>;
  developerSettings: DeveloperSettings;
  developerMode: boolean;
  media: MediaFile[];
  auditLogs: AuditLog[];
  offers: Offer[];
  categories: Category[];
  branchPrices: Record<number, BranchPrice[]>; // keyed by service_id
  branchServiceOverrides: Record<string, BranchService>; // keyed by `${salon_id}:${service_id}`
  loyalty: Record<number, LoyaltyAccount>;
  notifications: DemoNotification[];
  waitlist: DemoWaitlistEntry[];
  feedback: DemoFeedbackEntry[];
  polls: DemoPoll[];
  favourites: Record<number, FavouriteIds>;
  preferences: Record<number, CustomerPreferences>;
  family: Record<number, FamilyMember[]>;
  assistant: Record<number, ChatMessage[]>;
  nextIds: {
    booking: number;
    review: number;
    campaign: number;
    media: number;
    auditLog: number;
    user: number;
    service: number;
    salon: number;
    stylist: number;
    branchPrice: number;
    loyaltyTx: number;
    notification: number;
    waitlist: number;
    feedback: number;
    family: number;
  };
}

export interface DemoRequestResult<T = unknown> {
  status: number;
  body: T;
  /** Present when the response has no body (e.g. 204). */
  noContent?: boolean;
}

export const DEMO_TOKEN_PREFIX = "demo";

export function demoToken(role: DemoRole, userId: number): string {
  return `${DEMO_TOKEN_PREFIX}.${role}.${userId}`;
}

export function parseDemoToken(token: string | null): DemoTokenPayload | null {
  if (!token || !token.startsWith(`${DEMO_TOKEN_PREFIX}.`)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, role, userId] = parts;
  if (!(role === "customer" || role === "admin" || role === "developer")) return null;
  const id = Number(userId);
  if (!Number.isFinite(id)) return null;
  return { role: role as DemoRole, userId: id };
}

export const EMPTY_DEMO_STATE: DemoState = {
  version: DEMO_STATE_VERSION,
  users: [],
  staff: [],
  bookings: [],
  reviews: [],
  reviewSummaryBySalon: {},
  services: [],
  salons: [],
  campaigns: [],
  content: [],
  settings: {},
  developerSettings: {
    promo_banner_enabled: "false",
    promo_banner_title: "",
    promo_banner_message: "",
    promo_banner_cta: "",
  },
  developerMode: false,
  media: [],
  auditLogs: [],
  offers: [],
  categories: [],
  branchPrices: {},
  branchServiceOverrides: {},
  loyalty: {},
  notifications: [],
  waitlist: [],
  feedback: [],
  polls: [],
  favourites: {},
  preferences: {},
  family: {},
  assistant: {},
  nextIds: { booking: 1, review: 1, campaign: 1, media: 1, auditLog: 1, user: 1, service: 1, salon: 1, stylist: 1, branchPrice: 1, loyaltyTx: 1, notification: 1, waitlist: 1, feedback: 1, family: 1 },
};

export type DemoSlot = Slot;
