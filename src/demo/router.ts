import type {
  Analytics,
  AuditLog,
  BranchPrice,
  BranchService,
  Campaign,
  Category,
  DeveloperSettings,
  Diagnostics,
  MediaFile,
  Offer,
  PageContent,
  Review,
  ReviewSummary,
  Service,
  Salon,
  Slot,
  Stylist,
  User,
  Booking,
} from "../api";
import type { CustomerPreferences, FavouriteIds } from "../api";
import { REWARD_CATALOG, type DemoState, type DemoRequestResult, type DemoTokenPayload, type LoyaltyAccount } from "./types";
import { demoToken, parseDemoToken, DEMO_TOKEN_PREFIX } from "./types";
import { DEMO_STARTED_AT, demoStore } from "./store";
import { assistantReply } from "./assistant";

const ADMIN_ROLES: DemoTokenPayload["role"][] = ["admin", "developer"];

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function error(message: string, status: number): never {
  throw new ApiError(message, status);
}

function parseBody(init: RequestInit): unknown {
  if (!init.body) return undefined;
  if (typeof init.body === "string") {
    try {
      return JSON.parse(init.body);
    } catch {
      return init.body;
    }
  }
  return undefined;
}

function parseQuery(url: string): Record<string, string[]> {
  const [, qs] = url.split("?", 2);
  const out: Record<string, string[]> = {};
  if (!qs) return out;
  for (const pair of qs.split("&")) {
    const [k, v] = pair.split("=", 2).map((s) => decodeURIComponent(s));
    if (k == null) continue;
    (out[k] ??= []).push(v ?? "");
  }
  return out;
}

function firstQuery(qs: Record<string, string[]>, key: string): string | undefined {
  const values = qs[key];
  return values && values.length ? values[0] : undefined;
}

function nowIso(): string {
  return new Date().toISOString();
}

function toDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function money(value: number): string {
  return value.toFixed(2);
}

function parseTimeToDate(date: string, time: string): Date {
  return new Date(`${date}T${time.length === 5 ? `${time}:00` : time}`);
}

function publicUser(user: DemoState["users"][number]) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

/** Seeded per-branch stylists, with a deterministic fallback for ad-hoc branches. */
function staffForSalon(state: DemoState, salonId: number): Stylist[] {
  const seeded = state.staff.filter((s) => s.salon_id === salonId);
  if (seeded.length) return clone(seeded);
  const names = ["Demo stylist 1", "Demo stylist 2"];
  return names.map((name, i) => ({ id: salonId * 100 + i + 1, name, title: "Stylist Â· Demo profile", salon_id: salonId }));
}

function stylistIsBusy(
  state: DemoState,
  salonId: number,
  stylistId: number,
  start: Date,
  end: Date,
  excludeBookingId?: number,
): boolean {
  return state.bookings.some((b) => {
    if (b.id === excludeBookingId || b.salon.id !== salonId || b.stylist.id !== stylistId || b.status !== "confirmed") return false;
    const bStart = parseTimeToDate(b.date, b.start_time);
    const bServ = state.services.find((s) => s.id === b.service.id);
    const bEnd = new Date(bStart.getTime() + (bServ?.duration_minutes ?? 30) * 60000);
    return bStart < end && bEnd > start;
  });
}

function applyOffer(
  priceNum: number,
  code: string | null | undefined,
  offers: Offer[],
  coupons: Array<{ code: string; kind: "percent_off" | "amount_off"; percent?: number; amount?: number; used: boolean }> = [],
) {
  if (!code) return { offer_code: null as string | null, discount: "0.00", total: money(priceNum), coupon: null as string | null };
  const coupon = coupons.find((c) => !c.used && c.code.toUpperCase() === code.toUpperCase());
  if (coupon) {
    const discountNum = coupon.kind === "percent_off" ? (priceNum * (coupon.percent ?? 0)) / 100 : Math.min(coupon.amount ?? 0, priceNum);
    return { offer_code: coupon.code, discount: money(discountNum), total: money(Math.max(0, priceNum - discountNum)), coupon: coupon.code };
  }
  const offer = offers.find((o) => o.code.toUpperCase() === code.toUpperCase());
  if (!offer) error(`Offer code "${code}" is not valid.`, 400);
  const discountNum = (priceNum * offer.discount_percent) / 100;
  return { offer_code: offer.code, discount: money(discountNum), total: money(priceNum - discountNum), coupon: null as string | null };
}

function tierFor(lifetimeEarned: number): "Silver" | "Gold" | "Platinum" {
  if (lifetimeEarned >= 2000) return "Platinum";
  if (lifetimeEarned >= 500) return "Gold";
  return "Silver";
}

/** Normalise the mixed boolean/string settings bag into DeveloperSettings strings. */
function developerSettingsFrom(state: DemoState): DeveloperSettings {
  const s = state.settings as Record<string, unknown>;
  const str = (key: string, fallback: string) => (typeof s[key] === "string" ? (s[key] as string) : s[key] != null ? String(s[key]) : fallback);
  return {
    promo_banner_enabled: str("promo_banner_enabled", state.developerSettings.promo_banner_enabled),
    promo_banner_title: str("promo_banner_title", state.developerSettings.promo_banner_title),
    promo_banner_message: str("promo_banner_message", state.developerSettings.promo_banner_message),
    promo_banner_cta: str("promo_banner_cta", state.developerSettings.promo_banner_cta),
  };
}

function mergeSettings(state: DemoState, incoming: Record<string, unknown>) {
  for (const [key, value] of Object.entries(incoming ?? {})) {
    state.settings[key] = typeof value === "string" ? value : String(value);
  }
  state.developerSettings = developerSettingsFrom(state);
}

export default class DemoRouter {
  private get state(): DemoState {
    return demoStore.getState();
  }

  private persist() {
    void demoStore.update(() => {});
  }

  private findUser(id: number) {
    return this.state.users.find((u) => u.id === id);
  }

  private authenticate(token: string | null) {
    const payload = parseDemoToken(token);
    if (!payload) error("Sign in to continue.", 401);
    const user = this.findUser(payload.userId);
    if (!user) error("Your session is invalid. Please sign in again.", 401);
    return user;
  }

  private requireAdmin(token: string | null) {
    const payload = parseDemoToken(token);
    if (!payload || !ADMIN_ROLES.includes(payload.role)) error("Administrator access is required.", 403);
    return payload;
  }

  private requireDeveloper(token: string | null) {
    const payload = parseDemoToken(token);
    if (!payload || payload.role !== "developer") error("Developer access is required.", 403);
    const user = this.findUser(payload.userId);
    if (!user) error("Your session is invalid. Please sign in again.", 401);
    return payload;
  }

  private audit(action: string, entity: string, entity_id: string | number, actorId: number, detail?: string) {
    this.state.auditLogs.push({
      id: this.state.nextIds.auditLog++,
      actor_id: actorId,
      actor_name: this.findUser(actorId)?.name ?? null,
      actor_email: this.findUser(actorId)?.email ?? null,
      actor_role: this.findUser(actorId)?.role ?? null,
      action,
      entity,
      entity_id: String(entity_id),
      detail: detail ?? null,
      created_at: nowIso(),
    });
    this.persist();
  }

  private loyaltyFor(userId: number): LoyaltyAccount {
    this.state.loyalty[userId] ??= {
      points: 0,
      lifetime_earned: 0,
      referral_code: `NAT-DEMO${userId}`,
      transactions: [],
      coupons: [],
      birthday_claimed_year: null,
    };
    return this.state.loyalty[userId];
  }

  private preferencesFor(userId: number): CustomerPreferences {
    this.state.preferences[userId] ??= {
      hair_type: "",
      skin_type: "",
      concerns: "",
      notes: "",
      phone: "",
      birthday: null,
      preferred_branch_id: null,
    };
    return this.state.preferences[userId];
  }

  private favouritesFor(userId: number): FavouriteIds {
    this.state.favourites[userId] ??= { stylists: [], services: [] };
    return this.state.favourites[userId];
  }

  private notifyUser(userId: number, kind: string, title: string, body: string) {
    this.state.notifications.push({
      id: this.state.nextIds.notification++,
      user_id: userId,
      kind: kind as DemoState["notifications"][number]["kind"],
      title,
      body,
      created_at: nowIso(),
      read: false,
    });
  }

  private earnPoints(userId: number, points: number, label: string, ref: string | null) {
    if (points <= 0) return;
    const account = this.loyaltyFor(userId);
    account.points += points;
    account.lifetime_earned += points;
    account.transactions.push({
      id: this.state.nextIds.loyaltyTx++,
      type: "earn",
      points,
      label,
      ref,
      created_at: nowIso(),
    });
  }

  private loyaltySummary(userId: number) {
    const account = this.loyaltyFor(userId);
    const year = new Date().getFullYear();
    return {
      points: account.points,
      lifetime_earned: account.lifetime_earned,
      tier: tierFor(account.lifetime_earned),
      referral_code: account.referral_code,
      transactions: clone(account.transactions).slice().reverse(),
      coupons: clone(account.coupons),
      rewards: REWARD_CATALOG,
      birthday_claimed_this_year: account.birthday_claimed_year === year,
    };
  }

  private recomputeSummary(salonId: number): ReviewSummary {
    const rows = this.state.reviews.filter((r) => r.salon_id === salonId && r.is_active);
    const count = rows.length;
    const average = count ? rows.reduce((sum, r) => sum + r.rating, 0) / count : null;
    const summary: ReviewSummary = {
      salon_id: salonId,
      average_rating: average ? Math.round(average * 10) / 10 : null,
      review_count: count,
    };
    this.state.reviewSummaryBySalon[salonId] = summary;
    return summary;
  }

  private computeAnalytics(qs: Record<string, string[]>): Analytics {
    const all = this.state.bookings;
    const today = toDateString(new Date());
    const range = firstQuery(qs, "range") ?? "month";
    const customStart = firstQuery(qs, "start");
    const customEnd = firstQuery(qs, "end");
    let rangeStart: string;
    let rangeEnd = today;
    if (range === "custom" && customStart && customEnd) {
      rangeStart = customStart;
      rangeEnd = customEnd;
    } else {
      const days = range === "week" ? 7 : range === "year" ? 365 : range === "today" ? 1 : 30;
      const start = new Date();
      start.setDate(start.getDate() - (days - 1));
      rangeStart = customStart ?? toDateString(start);
      if (customEnd) rangeEnd = customEnd;
    }
    const inRange = all.filter((b) => b.date >= rangeStart && b.date <= rangeEnd);
    const revenueOf = (rows: Booking[]) => money(rows.filter((b) => b.status !== "cancelled").reduce((s, b) => s + (Number(b.total) || 0), 0));

    // Daily trend, bucketed weekly for year-long ranges so charts stay readable.
    const dayCount = Math.round((Number(new Date(rangeEnd)) - Number(new Date(rangeStart))) / 86400000) + 1;
    const bucketDays = dayCount > 62 ? 7 : 1;
    const trend: Analytics["trend"] = [];
    for (let offset = 0; offset < dayCount; offset += bucketDays) {
      const bucketStart = new Date(`${rangeStart}T00:00:00`);
      bucketStart.setDate(bucketStart.getDate() + offset);
      const bucketEnd = new Date(bucketStart);
      bucketEnd.setDate(bucketEnd.getDate() + bucketDays - 1);
      const from = toDateString(bucketStart);
      const to = toDateString(bucketEnd);
      const rows = inRange.filter((b) => b.date >= from && b.date <= to && b.status !== "cancelled");
      trend.push({ date: from, bookings: rows.length, revenue: money(rows.reduce((s, b) => s + (Number(b.total) || 0), 0)) });
    }

    const statusCounts = new Map<string, number>();
    for (const b of inRange) statusCounts.set(b.status, (statusCounts.get(b.status) ?? 0) + 1);
    const branchCounts = new Map<string, number>();
    for (const b of inRange) branchCounts.set(b.salon.name, (branchCounts.get(b.salon.name) ?? 0) + 1);

    return {
      total_bookings: all.length,
      today: all.filter((b) => b.date === today && b.status === "confirmed").length,
      upcoming: all.filter((b) => b.status === "confirmed" && b.date > today).length,
      pending: all.filter((b) => b.status === "pending").length,
      completed: all.filter((b) => b.status === "completed").length,
      cancelled: all.filter((b) => b.status === "cancelled").length,
      revenue: revenueOf(all),
      range_total: inRange.length,
      range_pending: inRange.filter((b) => b.status === "pending").length,
      range_completed: inRange.filter((b) => b.status === "completed").length,
      range_cancelled: inRange.filter((b) => b.status === "cancelled").length,
      range_revenue: revenueOf(inRange),
      range_start: rangeStart,
      range_end: rangeEnd,
      trend,
      status_breakdown: [...statusCounts.entries()].map(([status, count]) => ({ status, count })),
      branch_breakdown: [...branchCounts.entries()]
        .map(([branch, bookings]) => ({ branch, bookings }))
        .sort((a, b) => b.bookings - a.bookings)
        .slice(0, 8),
    };
  }

  /* ===================== Admin / developer (all methods) ===================== */
  private adminHandler(method: string, path: string, token: string | null, init: RequestInit): DemoRequestResult {
    const actor = this.requireAdmin(token);
    const body = parseBody(init);
    const qs = parseQuery(path);
    const base = path.split("?")[0];

    if (method === "GET" && base === "/admin/overview") {
      const today = toDateString(new Date());
      const all = this.state.bookings;
      const revenue = all.filter((b) => b.status !== "cancelled").reduce((sum, b) => sum + (Number(b.total) || 0), 0);
      return {
        status: 200,
        body: {
          total_bookings: all.length,
          today: all.filter((b) => b.date === today && b.status === "confirmed").length,
          upcoming: all.filter((b) => b.status === "confirmed" && b.date > today).length,
          completed: all.filter((b) => b.status === "completed").length,
          cancelled: all.filter((b) => b.status === "cancelled").length,
          revenue: money(revenue),
          revenue_rule: "Sum of totals for non-cancelled demo bookings.",
        },
      };
    }
    if (method === "GET" && base === "/admin/bookings") {
      let rows = clone(this.state.bookings);
      const status = firstQuery(qs, "status");
      const salon_id = firstQuery(qs, "salon_id");
      const date = firstQuery(qs, "date");
      const search = firstQuery(qs, "search")?.toLowerCase();
      if (status) rows = rows.filter((b) => b.status === status);
      if (salon_id) rows = rows.filter((b) => b.salon.id === Number(salon_id));
      if (date) rows = rows.filter((b) => b.date === date);
      if (search) rows = rows.filter((b) => b.reference.toLowerCase().includes(search) || b.customer_name?.toLowerCase().includes(search) || b.customer_email?.toLowerCase().includes(search));
      rows.sort((a, b) => `${b.date}T${b.start_time}`.localeCompare(`${a.date}T${a.start_time}`));
      return { status: 200, body: rows };
    }
    const adminBookingMatch = base.match(/^\/admin\/bookings\/(\d+)(\/complete)?$/);
    if (adminBookingMatch && method === "POST" && adminBookingMatch[2] === "/complete") {
      const booking = this.state.bookings.find((b) => b.id === Number(adminBookingMatch[1]));
      if (!booking) error("Booking not found.", 404);
      if (booking.status === "cancelled") error("A cancelled booking cannot be completed.", 409);
      booking.status = "completed";
      this.audit("complete", "booking", booking.id, actor.userId);
      this.persist();
      return { status: 200, body: { ...booking } };
    }
    if (adminBookingMatch && (method === "PUT" || method === "PATCH")) {
      const booking = this.state.bookings.find((b) => b.id === Number(adminBookingMatch[1]));
      if (!booking) error("Booking not found.", 404);
      const payload = (body ?? {}) as {
        salon_id?: number; service_id?: number; staff_id?: number; date?: string; start_time?: string;
        status?: string; offer_code?: string | null; customer_name?: string; customer_email?: string;
      };
      const salonChanged = payload.salon_id != null && payload.salon_id !== booking.salon.id;
      const serviceChanged = payload.service_id != null && payload.service_id !== booking.service.id;
      if (payload.salon_id != null) {
        const salon = this.state.salons.find((s) => s.id === payload.salon_id);
        if (!salon) error("Salon not found.", 404);
        booking.salon = clone(salon);
      }
      if (payload.service_id != null) {
        const service = this.state.services.find((s) => s.id === payload.service_id);
        if (!service) error("Service not found.", 404);
        booking.service = clone(service);
      }
      if (payload.staff_id != null || salonChanged) {
        const staff = staffForSalon(this.state, booking.salon.id);
        const chosen = payload.staff_id != null ? staff.find((s) => s.id === payload.staff_id) : staff.find((s) => s.id === booking.stylist.id) ?? staff[0];
        if (!chosen) error("That stylist does not work at this branch.", 400);
        booking.stylist = clone(chosen);
      }
      if (payload.date != null) booking.date = payload.date;
      if (payload.start_time != null) booking.start_time = payload.start_time;
      if (payload.status != null) booking.status = payload.status;
      if (payload.customer_name != null) booking.customer_name = payload.customer_name;
      if (payload.customer_email != null) booking.customer_email = payload.customer_email;
      if (serviceChanged || salonChanged || payload.offer_code !== undefined) {
        const bp = (this.state.branchPrices[booking.salon.id] ?? []).find((p) => p.service_id === booking.service.id);
        const priceNum = Number(bp?.price ?? booking.service.price) || 0;
        const applied = applyOffer(priceNum, payload.offer_code !== undefined ? payload.offer_code : booking.offer_code, this.state.offers);
        booking.price = money(priceNum);
        booking.discount = applied.discount;
        booking.total = applied.total;
        booking.offer_code = applied.offer_code;
      }
      const duration = booking.service.duration_minutes;
      const slotStart = parseTimeToDate(booking.date, booking.start_time);
      const slotEnd = new Date(slotStart.getTime() + duration * 60000);
      booking.end_time = slotEnd.toTimeString().slice(0, 5);
      if (booking.status === "confirmed" && stylistIsBusy(this.state, booking.salon.id, booking.stylist.id, slotStart, slotEnd, booking.id)) {
        error("That stylist already has a booking at this time.", 409);
      }
      this.audit("update", "booking", booking.id, actor.userId);
      this.persist();
      return { status: 200, body: { ...booking } };
    }
    if (adminBookingMatch && method === "DELETE") {
      const idx = this.state.bookings.findIndex((b) => b.id === Number(adminBookingMatch[1]));
      if (idx === -1) error("Booking not found.", 404);
      const [removed] = this.state.bookings.splice(idx, 1);
      this.audit("delete", "booking", removed.id, actor.userId);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    if (method === "GET" && base === "/admin/analytics") {
      return { status: 200, body: this.computeAnalytics(qs) };
    }
    if (method === "GET" && base === "/admin/services") return { status: 200, body: clone(this.state.services) };
    if (method === "POST" && base === "/admin/services") {
      const sb = (body ?? {}) as Partial<Service>;
      if (!sb.name?.trim()) error("Service name is required.", 400);
      if (sb.price == null || Number(sb.price) < 0) error("A valid price is required.", 400);
      const category = this.state.categories.find((c) => c.id === sb.category_id);
      const service: Service = {
        id: this.state.nextIds.service++,
        category_id: sb.category_id ?? this.state.categories[0]?.id ?? 1,
        category: category?.name ?? sb.category ?? "General",
        name: sb.name.trim(),
        description: sb.description ?? "",
        duration_minutes: Number(sb.duration_minutes) || 45,
        price: money(Number(sb.price)),
        image_url: sb.image_url ?? null,
        audience: sb.audience ?? "Everyone",
        is_active: sb.is_active ?? true,
        is_demo: false,
      };
      this.state.services.unshift(service);
      this.audit("create", "service", service.id, actor.userId);
      this.persist();
      return { status: 201, body: { ...service } };
    }
    const serviceMatch = base.match(/^\/admin\/services\/(\d+)$/);
    if (serviceMatch && method === "PATCH") {
      const service = this.state.services.find((s) => s.id === Number(serviceMatch[1]));
      if (!service) error("Service not found.", 404);
      const sb = (body ?? {}) as Partial<Service>;
      if (sb.name != null) service.name = sb.name;
      if (sb.description != null) service.description = sb.description;
      if (sb.category_id != null) {
        service.category_id = sb.category_id;
        service.category = this.state.categories.find((c) => c.id === sb.category_id)?.name ?? service.category;
      }
      if (sb.duration_minutes != null) service.duration_minutes = Number(sb.duration_minutes);
      if (sb.price != null) service.price = money(Number(sb.price));
      if (sb.image_url !== undefined) service.image_url = sb.image_url;
      if (sb.audience != null) service.audience = sb.audience;
      if (sb.is_active != null) service.is_active = sb.is_active;
      this.audit("update", "service", service.id, actor.userId);
      this.persist();
      return { status: 200, body: { ...service } };
    }
    if (serviceMatch && method === "DELETE") {
      const service = this.state.services.find((s) => s.id === Number(serviceMatch[1]));
      if (!service) error("Service not found.", 404);
      service.is_active = false;
      this.audit("deactivate", "service", service.id, actor.userId);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    const branchPriceMatch = base.match(/^\/admin\/services\/(\d+)\/branch-prices(?:\/(\d+))?$/);
    if (branchPriceMatch && method === "GET") {
      const serviceId = Number(branchPriceMatch[1]);
      const rows = Object.values(this.state.branchPrices).flat().filter((p) => p.service_id === serviceId);
      return { status: 200, body: clone(rows) };
    }
    if (branchPriceMatch && method === "POST" && !branchPriceMatch[2]) {
      const pb = (body ?? {}) as { salon_id?: number; price?: string; is_available?: boolean };
      const serviceId = Number(branchPriceMatch[1]);
      if (!this.state.services.some((s) => s.id === serviceId)) error("Service not found.", 404);
      if (pb.salon_id == null || !this.state.salons.some((s) => s.id === pb.salon_id)) error("Salon not found.", 404);
      const rows = (this.state.branchPrices[pb.salon_id] ??= []);
      if (rows.some((p) => p.service_id === serviceId)) error("A branch price already exists for this salon.", 409);
      const row: BranchPrice = {
        id: this.state.nextIds.branchPrice++,
        service_id: serviceId,
        salon_id: pb.salon_id,
        price: money(Number(pb.price) || 0),
        is_available: pb.is_available ?? true,
      };
      rows.push(row);
      this.audit("create", "branch_price", row.id, actor.userId);
      this.persist();
      return { status: 201, body: { ...row } };
    }
    if (branchPriceMatch && method === "PATCH" && branchPriceMatch[2]) {
      const serviceId = Number(branchPriceMatch[1]);
      const salonId = Number(branchPriceMatch[2]);
      const row = (this.state.branchPrices[salonId] ?? []).find((p) => p.service_id === serviceId);
      if (!row) error("Branch price not found.", 404);
      const pb = (body ?? {}) as { price?: string; is_available?: boolean };
      if (pb.price != null) row.price = money(Number(pb.price));
      if (pb.is_available != null) row.is_available = pb.is_available;
      this.audit("update", "branch_price", row.id, actor.userId);
      this.persist();
      return { status: 200, body: { ...row } };
    }
    if (branchPriceMatch && method === "DELETE" && branchPriceMatch[2]) {
      const serviceId = Number(branchPriceMatch[1]);
      const salonId = Number(branchPriceMatch[2]);
      const rows = this.state.branchPrices[salonId] ?? [];
      const idx = rows.findIndex((p) => p.service_id === serviceId);
      if (idx === -1) error("Branch price not found.", 404);
      rows.splice(idx, 1);
      this.audit("delete", "branch_price", serviceId, actor.userId);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    const branchServicesMatch = base.match(/^\/admin\/salons\/(\d+)\/services(?:\/(\d+))?$/);
    if (branchServicesMatch && method === "GET") {
      const salonId = Number(branchServicesMatch[1]);
      if (!this.state.salons.some((s) => s.id === salonId)) error("Salon not found.", 404);
      const q = (firstQuery(qs, "q") ?? "").toLowerCase();
      const bps = this.state.branchPrices[salonId] ?? [];
      const rows: BranchService[] = this.state.services
        .filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q))
        .map((s) => {
          const bp = bps.find((p) => p.service_id === s.id);
          return {
            service_id: s.id,
            name: s.name,
            category: s.category,
            duration_minutes: s.duration_minutes,
            base_price: s.price,
            branch_price: bp?.price ?? null,
            is_available: bp?.is_available ?? true,
            has_override: !!bp,
            is_active: s.is_active,
          };
        });
      return { status: 200, body: rows };
    }
    if (branchServicesMatch && method === "PUT" && branchServicesMatch[2]) {
      const salonId = Number(branchServicesMatch[1]);
      const serviceId = Number(branchServicesMatch[2]);
      const service = this.state.services.find((s) => s.id === serviceId);
      if (!service) error("Service not found.", 404);
      const pb = (body ?? {}) as { price?: string; is_available?: boolean };
      const rows = (this.state.branchPrices[salonId] ??= []);
      let row = rows.find((p) => p.service_id === serviceId);
      if (!row) {
        row = { id: this.state.nextIds.branchPrice++, service_id: serviceId, salon_id: salonId, price: pb.price != null ? money(Number(pb.price)) : service.price, is_available: pb.is_available ?? true };
        rows.push(row);
      } else {
        if (pb.price != null) row.price = money(Number(pb.price));
        if (pb.is_available != null) row.is_available = pb.is_available;
      }
      this.audit("update", "branch_service", `${salonId}:${serviceId}`, actor.userId);
      this.persist();
      return {
        status: 200,
        body: {
          service_id: service.id,
          name: service.name,
          category: service.category,
          duration_minutes: service.duration_minutes,
          base_price: service.price,
          branch_price: row.price,
          is_available: row.is_available,
          has_override: true,
          is_active: service.is_active,
        } as BranchService,
      };
    }
    if (method === "GET" && base === "/admin/salons") return { status: 200, body: clone(this.state.salons) };
    if (method === "POST" && base === "/admin/salons") {
      const sb = (body ?? {}) as Partial<Salon>;
      if (!sb.name?.trim()) error("Branch name is required.", 400);
      const salon: Salon = {
        id: this.state.nextIds.salon++,
        name: sb.name.trim(),
        city: sb.city ?? "",
        address: sb.address ?? "",
        phone: sb.phone ?? "",
        opens_at: sb.opens_at ?? "10:00",
        closes_at: sb.closes_at ?? "21:00",
        image_url: sb.image_url ?? null,
        is_active: sb.is_active ?? true,
        is_demo: false,
        average_rating: null,
        review_count: 0,
      };
      this.state.salons.unshift(salon);
      this.audit("create", "salon", salon.id, actor.userId);
      this.persist();
      return { status: 201, body: { ...salon } };
    }
    const salonMatch = base.match(/^\/admin\/salons\/(\d+)$/);
    if (salonMatch && method === "PATCH") {
      const salon = this.state.salons.find((s) => s.id === Number(salonMatch[1]));
      if (!salon) error("Salon not found.", 404);
      const sb = (body ?? {}) as Partial<Salon>;
      for (const key of ["name", "city", "address", "phone", "opens_at", "closes_at", "audience"] as const) {
        if ((sb as Record<string, unknown>)[key] != null) (salon as unknown as Record<string, unknown>)[key] = (sb as Record<string, unknown>)[key];
      }
      if (sb.image_url !== undefined) salon.image_url = sb.image_url;
      if (sb.is_active != null) salon.is_active = sb.is_active;
      this.audit("update", "salon", salon.id, actor.userId);
      this.persist();
      return { status: 200, body: { ...salon } };
    }
    if (salonMatch && method === "DELETE") {
      const salon = this.state.salons.find((s) => s.id === Number(salonMatch[1]));
      if (!salon) error("Salon not found.", 404);
      salon.is_active = false;
      this.audit("deactivate", "salon", salon.id, actor.userId);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    if (method === "GET" && base === "/admin/campaigns") return { status: 200, body: clone(this.state.campaigns) };
    if (method === "POST" && base === "/admin/campaigns") {
      const cb = body as {
        title?: string; subtitle?: string; description?: string; image_id?: number | null; image_url?: string | null;
        cta_label?: string; cta_url?: string | null; audience?: string; start_date?: string | null; end_date?: string | null;
        is_active?: boolean; position?: number;
      };
      const campaign: Campaign = {
        id: this.state.nextIds.campaign++,
        title: cb.title ?? "Untitled campaign",
        subtitle: cb.subtitle ?? null,
        description: cb.description ?? "",
        image_id: cb.image_id ?? null,
        image_url: cb.image_url ?? null,
        cta_label: cb.cta_label ?? "Explore",
        cta_url: cb.cta_url ?? null,
        audience: cb.audience ?? "Everyone",
        start_date: cb.start_date ?? null,
        end_date: cb.end_date ?? null,
        is_active: cb.is_active ?? true,
        position: cb.position ?? 0,
        created_by: actor.userId,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      this.state.campaigns.push(campaign);
      this.audit("create", "campaign", campaign.id, actor.userId);
      return { status: 201, body: campaign };
    }
    const campPatch = base.match(/^\/admin\/campaigns\/(\d+)$/);
    if (campPatch && method === "PATCH") {
      const id = Number(campPatch[1]);
      const campaign = this.state.campaigns.find((c) => c.id === id);
      if (!campaign) error("Campaign not found.", 404);
      Object.assign(campaign, body);
      campaign.updated_at = nowIso();
      this.audit("update", "campaign", id, actor.userId);
      return { status: 200, body: { ...campaign } };
    }
    if (campPatch && method === "DELETE") {
      const id = Number(campPatch[1]);
      const idx = this.state.campaigns.findIndex((c) => c.id === id);
      if (idx === -1) error("Campaign not found.", 404);
      this.state.campaigns.splice(idx, 1);
      this.audit("delete", "campaign", id, actor.userId);
      return { status: 204, body: undefined, noContent: true };
    }
    if (method === "GET" && base === "/admin/media") return { status: 200, body: clone(this.state.media) };
    if (method === "POST" && base === "/admin/media/upload") {
      let originalName = (body as { original_name?: string })?.original_name ?? "upload.png";
      let mimeType = (body as { mime_type?: string })?.mime_type ?? "image/png";
      let category = (body as { category?: string })?.category ?? "general";
      let size = 0;
      if (init.body && typeof FormData !== "undefined" && init.body instanceof FormData) {
        const file = init.body.get("file") as { name?: string; type?: string; size?: number } | null;
        if (file?.name) originalName = file.name;
        if (file?.type) mimeType = file.type;
        if (typeof file?.size === "number") size = file.size;
        const cat = init.body.get("category");
        if (typeof cat === "string") category = cat;
      }
      const stamp = Date.now();
      const media: MediaFile = {
        id: this.state.nextIds.media++,
        filename: `demo-${stamp}.png`,
        original_name: originalName,
        mime_type: mimeType,
        size,
        url: `/media/uploads/demo-${stamp}.png`,
        category,
        uploaded_by: actor.userId,
        created_at: nowIso(),
      };
      this.state.media.push(media);
      this.audit("upload", "media", media.id, actor.userId);
      this.persist();
      return { status: 200, body: { media } };
    }
    const mediaMatch = base.match(/^\/admin\/media\/(\d+)(\/replace)?$/);
    if (mediaMatch && method === "POST" && mediaMatch[2] === "/replace") {
      const media = this.state.media.find((m) => m.id === Number(mediaMatch[1]));
      if (!media) error("Media file not found.", 404);
      let originalName = media.original_name;
      if (init.body && typeof FormData !== "undefined" && init.body instanceof FormData) {
        const file = init.body.get("file") as { name?: string; size?: number } | null;
        if (file?.name) originalName = file.name;
        if (typeof file?.size === "number") media.size = file.size;
      }
      media.original_name = originalName;
      media.filename = `demo-${Date.now()}.png`;
      media.url = `/media/uploads/demo-${Date.now()}.png`;
      media.created_at = nowIso();
      this.audit("replace", "media", media.id, actor.userId);
      this.persist();
      return { status: 200, body: { media: { ...media } } };
    }
    if (mediaMatch && method === "DELETE") {
      const idx = this.state.media.findIndex((m) => m.id === Number(mediaMatch[1]));
      if (idx === -1) error("Media file not found.", 404);
      const [removed] = this.state.media.splice(idx, 1);
      this.audit("delete", "media", removed.id, actor.userId);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    if (method === "GET" && base === "/admin/content") return { status: 200, body: clone(this.state.content) };
    const contentMatch = base.match(/^\/admin\/content\/(.+)$/);
    if (contentMatch && method === "PATCH") {
      const key = decodeURIComponent(contentMatch[1]);
      const cb = (body ?? {}) as { value?: string; content_type?: string };
      if (cb.value == null) error("Content value is required.", 400);
      const existing = this.state.content.find((c) => c.key === key);
      if (existing) {
        existing.value = cb.value;
        existing.content_type = cb.content_type ?? existing.content_type;
        existing.updated_by = actor.userId;
        existing.updated_at = nowIso();
        this.audit("update", "content", key, actor.userId);
        this.persist();
        return { status: 200, body: { ...existing } };
      }
      const created: PageContent = {
        id: this.state.content.length ? Math.max(...this.state.content.map((c) => c.id)) + 1 : 1,
        key,
        value: cb.value,
        content_type: cb.content_type ?? "text",
        updated_by: actor.userId,
        updated_at: nowIso(),
      };
      this.state.content.push(created);
      this.audit("create", "content", key, actor.userId);
      this.persist();
      return { status: 200, body: { ...created } };
    }
    if (method === "GET" && base === "/admin/audit-logs") {
      const limit = Number(firstQuery(qs, "limit") ?? 100);
      const offset = Number(firstQuery(qs, "offset") ?? 0);
      return { status: 200, body: clone(this.state.auditLogs.slice().reverse().slice(offset, offset + limit)) };
    }
    if (method === "GET" && base === "/admin/users") {
      return {
        status: 200,
        body: clone(
          this.state.users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, is_active: true, created_at: nowIso() })),
        ),
      };
    }
    const userRoleMatch = base.match(/^\/admin\/users\/(\d+)\/role$/);
    if (userRoleMatch && method === "PATCH") {
      const user = this.findUser(Number(userRoleMatch[1]));
      if (!user) error("User not found.", 404);
      const { role } = (body ?? {}) as { role?: string };
      if (role !== "customer" && role !== "admin" && role !== "developer") error("Role must be customer, admin or developer.", 400);
      user.role = role;
      this.audit("update_role", "user", user.id, actor.userId);
      this.persist();
      return { status: 200, body: publicUser(user) };
    }
    if (method === "GET" && base === "/admin/reviews") {
      const salon_id = firstQuery(qs, "salon_id");
      const is_active = firstQuery(qs, "is_active");
      let rows = clone(this.state.reviews);
      if (salon_id) rows = rows.filter((r) => r.salon_id === Number(salon_id));
      if (is_active != null) rows = rows.filter((r) => r.is_active === (is_active === "true"));
      return { status: 200, body: rows };
    }
    const reviewMod = base.match(/^\/admin\/reviews\/(\d+)$/);
    if (reviewMod && method === "PATCH") {
      const reviewId = Number(reviewMod[1]);
      const review = this.state.reviews.find((r) => r.id === reviewId);
      if (!review) error("Review not found.", 404);
      const { is_active } = body as { is_active?: boolean };
      if (is_active == null) error("is_active is required.", 400);
      review.is_active = is_active;
      this.audit("moderate", "review", review.id, actor.userId);
      this.recomputeSummary(review.salon_id);
      return { status: 200, body: { ...review } };
    }
    if (reviewMod && method === "DELETE") {
      const reviewId = Number(reviewMod[1]);
      const idx = this.state.reviews.findIndex((r) => r.id === reviewId);
      if (idx === -1) error("Review not found.", 404);
      const [removed] = this.state.reviews.splice(idx, 1);
      this.audit("delete", "review", removed.id, actor.userId);
      this.recomputeSummary(removed.salon_id);
      this.persist();
      return { status: 204, body: undefined, noContent: true };
    }
    if (method === "GET" && base === "/admin/settings") return { status: 200, body: { settings: developerSettingsFrom(this.state) } };
    if (method === "PATCH" && base === "/admin/settings") {
      const incoming = ((body ?? {}) as { settings?: Record<string, unknown> }).settings ?? {};
      mergeSettings(this.state, incoming);
      this.audit("update", "settings", "app", actor.userId);
      this.persist();
      return { status: 200, body: { settings: developerSettingsFrom(this.state) } };
    }
    if (method === "GET" && base === "/developer/mode") {
      this.requireDeveloper(token);
      return { status: 200, body: { enabled: this.state.developerMode } };
    }
    if (method === "POST" && base === "/developer/mode") {
      const dev = this.requireDeveloper(token);
      const enabled = Boolean(((body ?? {}) as { enabled?: boolean }).enabled);
      this.state.developerMode = enabled;
      this.audit(enabled ? "enable" : "disable", "developer_mode", "app", dev.userId);
      this.persist();
      return { status: 200, body: { enabled: this.state.developerMode } };
    }
    if (method === "GET" && base === "/developer/settings") {
      this.requireDeveloper(token);
      return { status: 200, body: { settings: developerSettingsFrom(this.state) } };
    }
    if (method === "PATCH" && base === "/developer/settings") {
      const dev = this.requireDeveloper(token);
      const incoming = ((body ?? {}) as { settings?: Record<string, unknown> }).settings ?? {};
      mergeSettings(this.state, incoming);
      this.audit("update", "developer_settings", "app", dev.userId);
      this.persist();
      return { status: 200, body: { settings: developerSettingsFrom(this.state) } };
    }
    if (method === "GET" && base === "/developer/diagnostics") {
      const startedAt = Date.parse(DEMO_STARTED_AT);
      return {
        status: 200,
        body: {
          status: "ok",
          version: "1.0.0",
          started_at: DEMO_STARTED_AT,
          server_time: nowIso(),
          uptime_seconds: Number.isFinite(startedAt) ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0,
          database_dialect: "demo",
          developer_mode: this.state.developerMode,
          counts: {
            users: this.state.users.length,
            admins: this.state.users.filter((u) => u.role === "admin").length,
            developers: this.state.users.filter((u) => u.role === "developer").length,
            bookings: this.state.bookings.length,
            salons: this.state.salons.length,
            services: this.state.services.length,
            campaigns: this.state.campaigns.length,
            media_files: this.state.media.length,
            page_content: this.state.content.length,
            audit_logs: this.state.auditLogs.length,
          },
          uploads: { files: this.state.media.length, bytes: this.state.media.reduce((s, m) => s + (m.size || 0), 0), directory: "demo" },
          config: { cors_origins: "*", access_token_minutes: 1440, admin_seed_configured: true, developer_seed_configured: true },
        } as Diagnostics,
      };
    }
    return { status: 404, body: { detail: `Unknown demo admin endpoint: ${method} ${path}` } };
  }

  private createBooking(
    user: NonNullable<ReturnType<DemoRouter["findUser"]>>,
    payload: {
      salon_id?: number; service_id?: number; staff_id?: number | null; date?: string; start_time?: string;
      offer_code?: string | null; attendee_name?: string | null;
    },
  ): Booking {
    const { salon_id, service_id, staff_id, date, start_time, offer_code, attendee_name } = payload;
    if (!salon_id || !service_id || !start_time) error("Salon, treatment and time are required.", 400);
    const service = this.state.services.find((s) => s.id === service_id);
    const salon = this.state.salons.find((s) => s.id === salon_id);
    if (!salon || !service) error("Salon or service not found.", 404);
    const bp = (this.state.branchPrices[salon_id] ?? []).find((p) => p.service_id === service_id);
    if (!bp || !bp.is_available) error("That service is not available at this branch.", 409);
    const duration = service.duration_minutes;
    const bookingDate = date ?? toDateString(new Date());
    const today = toDateString(new Date());
    if (bookingDate < today || (bookingDate === today && parseTimeToDate(bookingDate, start_time) <= new Date())) {
      error("Choose a future time.", 409);
    }
    const slotStart = parseTimeToDate(bookingDate, start_time);
    const slotEnd = new Date(slotStart.getTime() + duration * 60000);
    const salonStaff = staffForSalon(this.state, salon_id);
    let chosenStylist: Stylist | undefined;
    if (staff_id != null) {
      chosenStylist = salonStaff.find((s) => s.id === staff_id);
      if (!chosenStylist) error("That stylist does not work at this branch.", 400);
      if (stylistIsBusy(this.state, salon_id, staff_id, slotStart, slotEnd)) {
        error("That stylist is fully booked at this time. Choose another stylist or time.", 409);
      }
    } else {
      chosenStylist = salonStaff.find((s) => !stylistIsBusy(this.state, salon_id, s.id, slotStart, slotEnd));
      if (!chosenStylist) error("That time is no longer available. Choose another slot.", 409);
    }
    const priceNum = Number(bp.price ?? service.price) || 0;
    const account = this.loyaltyFor(user.id);
    const applied = applyOffer(priceNum, offer_code, this.state.offers, account.coupons);
    const booking: Booking = {
      id: this.state.nextIds.booking++,
      reference: `NTL-B${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
      status: "confirmed",
      date: bookingDate,
      start_time,
      end_time: slotEnd.toTimeString().slice(0, 5),
      salon: clone(salon),
      service: clone(service),
      stylist: clone(chosenStylist),
      price: money(priceNum),
      discount: applied.discount,
      total: applied.total,
      offer_code: applied.offer_code,
      customer_name: attendee_name?.trim() ? attendee_name.trim() : user.name,
      customer_email: user.email,
    };
    this.state.bookings.push(booking);
    if (applied.coupon) {
      const coupon = account.coupons.find((c) => c.code === applied.coupon);
      if (coupon) coupon.used = true;
    }
    this.audit("create", "booking", booking.id, user.id);
    const points = Math.floor((Number(booking.total) || 0) / 100);
    this.earnPoints(user.id, points, `Visit points Â· ${service.name}`, booking.reference);
    this.notifyUser(
      user.id,
      "booking",
      "Booking confirmed",
      `${booking.reference} Â· ${service.name} at ${salon.name} on ${bookingDate} at ${start_time}${points ? ` Â· +${points} demo points` : ""}.`,
    );
    this.persist();
    return booking;
  }

  /* ===================== main entry ===================== */
  handle(method: string, path: string, token: string | null, init: RequestInit): DemoRequestResult {
    const body = parseBody(init);
    const qs = parseQuery(path);
    const base = path.split("?")[0];

    // Admin/developer routes take priority for all methods.
    if (base.startsWith("/admin/") || base.startsWith("/developer/")) {
      return this.adminHandler(method, path, token, init);
    }

    /* ---------- Public GET ---------- */
    if (method === "GET") {
      if (base === "/services") {
        const salonId = firstQuery(qs, "salon_id");
        let rows = clone(this.state.services);
        if (salonId != null) {
          const sid = Number(salonId);
          const bps = this.state.branchPrices[sid] ?? [];
          rows = rows.filter((s) => s.is_active && bps.some((p) => p.service_id === s.id && p.is_available));
        } else {
          rows = rows.filter((s) => s.is_active);
        }
        return { status: 200, body: rows };
      }
      if (base === "/categories") return { status: 200, body: clone(this.state.categories) };
      if (base === "/salons" && !path.includes("/staff")) {
        return { status: 200, body: clone(this.state.salons.filter((s) => s.is_active)) };
      }
      if (base === "/offers") return { status: 200, body: clone(this.state.offers) };
      if (base === "/app/settings") {
        const settings = developerSettingsFrom(this.state);
        return {
          status: 200,
          body: { ...settings, promo_banner_enabled: settings.promo_banner_enabled === "true" },
        };
      }
      if (base === "/me") {
        const user = this.authenticate(token);
        return { status: 200, body: publicUser(user) };
      }
      if (base === "/loyalty") {
        const user = this.authenticate(token);
        return { status: 200, body: this.loyaltySummary(user.id) };
      }
      if (base === "/notifications") {
        const user = this.authenticate(token);
        const rows = this.state.notifications
          .filter((n) => n.user_id === user.id)
          .slice()
          .reverse()
          .map(({ user_id, ...rest }) => rest);
        return { status: 200, body: rows };
      }
      if (base === "/waitlist") {
        const user = this.authenticate(token);
        const rows = this.state.waitlist.filter((w) => w.user_id === user.id).map(({ user_id, ...rest }) => rest);
        return { status: 200, body: rows };
      }
      if (base === "/feedback") {
        const user = this.authenticate(token);
        const rows = this.state.feedback.filter((f) => f.user_id === user.id).slice().reverse().map(({ user_id, ...rest }) => rest);
        return { status: 200, body: rows };
      }
      if (base === "/polls") {
        const user = this.authenticate(token);
        return {
          status: 200,
          body: this.state.polls.map((p) => ({
            id: p.id,
            question: p.question,
            options: clone(p.options),
            my_vote: p.user_votes[user.id] ?? null,
          })),
        };
      }
      if (base === "/me/preferences") {
        const user = this.authenticate(token);
        return { status: 200, body: { ...this.preferencesFor(user.id) } };
      }
      if (base === "/family") {
        const user = this.authenticate(token);
        return { status: 200, body: clone(this.state.family[user.id] ?? []) };
      }
      if (base === "/favourites") {
        const user = this.authenticate(token);
        return { status: 200, body: { ...this.favouritesFor(user.id) } };
      }
      if (base === "/assistant/messages") {
        const user = this.authenticate(token);
        return { status: 200, body: clone(this.state.assistant[user.id] ?? []) };
      }
      if (base === "/public/content") {
        const content: Record<string, string> = {};
        for (const item of this.state.content) content[item.key] = item.value;
        return { status: 200, body: content };
      }
      if (base === "/public/campaigns") {
        const today = new Date().toISOString().slice(0, 10);
        const audience = firstQuery(qs, "audience");
        return {
          status: 200,
          body: clone(
            this.state.campaigns.filter(
              (c) =>
                c.is_active &&
                (!c.start_date || c.start_date <= today) &&
                (!c.end_date || c.end_date >= today) &&
                (!audience || c.audience === "Everyone" || c.audience === audience),
            ),
          ),
        };
      }
      const staffMatch = path.match(/^\/salons\/(\d+)\/staff$/);
      if (staffMatch) {
        const salonId = Number(staffMatch[1]);
        if (!this.state.salons.some((s) => s.id === salonId)) return { status: 404, body: { detail: "Salon not found." } };
        return { status: 200, body: staffForSalon(this.state, salonId) };
      }
      if (base === "/availability") {
        const salonId = Number(firstQuery(qs, "salon_id"));
        const serviceId = Number(firstQuery(qs, "service_id"));
        const dateStr = firstQuery(qs, "date");
        const service = this.state.services.find((s) => s.id === serviceId);
        const salon = this.state.salons.find((s) => s.id === salonId);
        if (!salon || !service) return { status: 404, body: { detail: "Salon or service not found." } };
        const bp = (this.state.branchPrices[salonId] ?? []).find((p) => p.service_id === serviceId);
        if (!bp || !bp.is_available) return { status: 409, body: { detail: "That service is not available at this branch." } };
        const duration = service.duration_minutes;
        const day = dateStr ?? new Date().toISOString().slice(0, 10);
        const today = new Date().toISOString().slice(0, 10);
        const now = new Date();
        if (day < today) return { status: 200, body: { date: day, service_duration_minutes: duration, slots: [] } };
        const slots: Slot[] = [];
        const opensAt = salon.opens_at && salon.opens_at.length === 5 ? salon.opens_at : "10:00";
        const closesAt = salon.closes_at && salon.closes_at.length === 5 ? salon.closes_at : "21:00";
        let cursor = parseTimeToDate(day, opensAt);
        const closingAt = parseTimeToDate(day, closesAt);
        const salonStaff = staffForSalon(this.state, salonId);
        while (new Date(cursor.getTime() + duration * 60000) <= closingAt) {
          const slotTime = cursor.getHours().toString().padStart(2, "0") + ":" + cursor.getMinutes().toString().padStart(2, "0");
          const slotEnd = new Date(cursor.getTime() + duration * 60000);
          if (day === today && slotEnd <= now) { cursor = slotEnd; continue; }
          const available = salonStaff.filter((s) => !stylistIsBusy(this.state, salonId, s.id, cursor, slotEnd));
          if (available.length) slots.push({ time: slotTime, staff: available });
          cursor = slotEnd;
        }
        return { status: 200, body: { date: day, service_duration_minutes: duration, slots } };
      }
      if (base === "/reviews") {
        const salonId = firstQuery(qs, "salon_id");
        const serviceId = firstQuery(qs, "service_id");
        let rows = this.state.reviews.filter((r) => r.is_active);
        if (salonId != null) rows = rows.filter((r) => r.salon_id === Number(salonId));
        if (serviceId != null) rows = rows.filter((r) => r.service_id === Number(serviceId));
        return { status: 200, body: clone(rows) };
      }
      if (base === "/reviews/summary") {
        const salonId = Number(firstQuery(qs, "salon_id"));
        return { status: 200, body: clone(this.state.reviewSummaryBySalon[salonId] ?? { salon_id: salonId, average_rating: null, review_count: 0 }) };
      }
      if (base === "/bookings") {
        const user = this.authenticate(token);
        const rows = this.state.bookings.filter((b) => b.customer_email === user.email);
        return { status: 200, body: clone(rows) };
      }
      return { status: 404, body: { detail: `Unknown demo GET endpoint: ${path}` } };
    }

    /* ---------- Auth / customer POST ---------- */
    if (method === "POST") {
      if (base === "/auth/register") {
        const { name, email, password } = body as { name?: string; email?: string; password?: string };
        if (!name || !email || !password) error("Name, email and password are required.", 400);
        if (this.state.users.find((u) => u.email === email)) error("An account with this email already exists.", 409);
        const id = this.state.nextIds.user++;
        const user = { id, name, email, role: "customer" as const, passwordHash: password };
        this.state.users.push(user);
        this.audit("create", "user", id, id);
        return {
          status: 201,
          body: { access_token: demoToken("customer", id), token_type: "bearer", user: { id, name, email, role: "customer" } },
        };
      }
      if (base === "/auth/login") {
        const { email, password } = body as { email?: string; password?: string };
        const user = this.state.users.find((u) => u.email === email && u.role === "customer");
        if (!user || user.passwordHash !== password) error("Check your email and password.", 401);
        return { status: 200, body: { access_token: demoToken("customer", user.id), token_type: "bearer", user: { id: user.id, name: user.name, email: user.email, role: user.role } } };
      }
      if (base === "/auth/admin-login") {
        const { identifier, password } = body as { identifier?: string; password?: string };
        const user = this.state.users.find((u) => u.email === identifier && (u.role === "admin" || u.role === "developer"));
        if (!user || user.passwordHash !== password) error("Check your credentials.", 401);
        return { status: 200, body: { access_token: demoToken(user.role, user.id), token_type: "bearer", user: { id: user.id, name: user.name, email: user.email, role: user.role } } };
      }
      if (base === "/reviews") {
        const user = this.authenticate(token);
        const { salon_id, service_id, rating, title, comment } = body as { salon_id?: number; service_id?: number; rating?: number; title?: string; comment?: string };
        if (!salon_id || rating == null) error("Salon and rating are required.", 400);
        const existing = this.state.reviews.find((r) => r.user_id === user.id && r.salon_id === salon_id);
        if (existing) {
          if (!existing.is_active) error("Review is hidden and cannot be resubmitted.", 409);
          existing.rating = rating;
          existing.title = title ?? null;
          existing.comment = comment ?? null;
          existing.service_id = service_id ?? null;
          this.audit("update", "review", existing.id, user.id);
          this.recomputeSummary(salon_id);
          return { status: 201, body: { ...existing } };
        }
        const review: Review = {
          id: this.state.nextIds.review++,
          salon_id,
          service_id: service_id ?? null,
          user_id: user.id,
          rating,
          title: title ?? null,
          comment: comment ?? null,
          is_active: true,
          created_at: nowIso(),
          customer_name: user.name,
        };
        this.state.reviews.push(review);
        this.audit("create", "review", review.id, user.id);
        this.earnPoints(user.id, 25, "Feedback bonus Â· review posted", null);
        this.recomputeSummary(salon_id);
        this.persist();
        return { status: 201, body: review };
      }
      if (base === "/bookings") {
        const user = this.authenticate(token);
        const payload = body as {
          salon_id?: number; service_id?: number; staff_id?: number | null; date?: string; start_time?: string;
          offer_code?: string | null; attendee_name?: string | null;
        };
        const booking = this.createBooking(user, payload);
        return { status: 201, body: booking };
      }
      if (base === "/loyalty/redeem") {
        const user = this.authenticate(token);
        const { reward_id } = (body ?? {}) as { reward_id?: string };
        const reward = REWARD_CATALOG.find((r) => r.id === reward_id);
        if (!reward) error("Reward not found.", 404);
        const account = this.loyaltyFor(user.id);
        if (reward.requires_birthday) {
          const prefs = this.preferencesFor(user.id);
          if (!prefs.birthday) error("Set your birthday in your profile to claim the birthday treat.", 400);
          if (account.birthday_claimed_year === new Date().getFullYear()) error("Birthday treat already claimed this year.", 409);
        }
        if (account.points < reward.points) error("Not enough demo points for this reward yet.", 400);
        account.points -= reward.points;
        const code = `REW-${reward.id.toUpperCase().slice(0, 4)}${Math.random().toString(16).slice(2, 6).toUpperCase()}`;
        account.coupons.push({
          code,
          kind: reward.kind,
          percent: reward.percent,
          amount: reward.amount,
          label: reward.title,
          used: false,
          created_at: nowIso(),
        });
        if (reward.requires_birthday) account.birthday_claimed_year = new Date().getFullYear();
        account.transactions.push({
          id: this.state.nextIds.loyaltyTx++,
          type: "redeem",
          points: reward.points,
          label: `Redeemed · ${reward.title}`,
          ref: code,
          created_at: nowIso(),
        });
        this.notifyUser(user.id, "loyalty", "Reward redeemed", `${reward.title} · code ${code} is ready in your Rewards tab.`);
        this.persist();
        return { status: 200, body: { coupon_code: code, summary: this.loyaltySummary(user.id) } };
      }
      if (base === "/loyalty/referral/simulate") {
        const user = this.authenticate(token);
        const account = this.loyaltyFor(user.id);
        account.points += 200;
        account.lifetime_earned += 200;
        account.transactions.push({
          id: this.state.nextIds.loyaltyTx++,
          type: "bonus",
          points: 200,
          label: "Simulated referral bonus · friend joined (demo)",
          ref: account.referral_code,
          created_at: nowIso(),
        });
        this.notifyUser(user.id, "loyalty", "Referral bonus (simulated)", "A demo friend joined with your code — 200 demo points added. No real referral was sent.");
        this.persist();
        return { status: 200, body: { summary: this.loyaltySummary(user.id) } };
      }
      if (base === "/notifications/read-all") {
        const user = this.authenticate(token);
        for (const n of this.state.notifications.filter((x) => x.user_id === user.id)) n.read = true;
        this.persist();
        return { status: 200, body: { ok: true } };
      }
      const notifRead = base.match(/^\/notifications\/(\d+)\/read$/);
      if (notifRead && method === "POST") {
        const user = this.authenticate(token);
        const n = this.state.notifications.find((x) => x.id === Number(notifRead[1]) && x.user_id === user.id);
        if (!n) error("Notification not found.", 404);
        n.read = true;
        this.persist();
        return { status: 200, body: { ok: true } };
      }
      if (base === "/waitlist") {
        const user = this.authenticate(token);
        const wb = (body ?? {}) as { salon_id?: number; service_id?: number; date?: string; preferred_times?: string[] };
        if (!wb.salon_id || !wb.service_id || !wb.date) error("Salon, service and date are required for the waitlist.", 400);
        if (!this.state.salons.some((s) => s.id === wb.salon_id)) error("Salon not found.", 404);
        if (!this.state.services.some((s) => s.id === wb.service_id)) error("Service not found.", 404);
        const entry = {
          id: this.state.nextIds.waitlist++,
          user_id: user.id,
          salon_id: wb.salon_id,
          service_id: wb.service_id,
          date: wb.date,
          preferred_times: Array.isArray(wb.preferred_times) ? wb.preferred_times : [],
          status: "waiting" as const,
          offered_time: null,
          offered_staff_id: null,
          created_at: nowIso(),
        };
        this.state.waitlist.push(entry);
        this.notifyUser(user.id, "waitlist", "Added to the demo waitlist", `We'll simulate a message here if a slot opens on ${wb.date}.`);
        this.persist();
        const { user_id, ...rest } = entry;
        void user_id;
        return { status: 201, body: rest };
      }
      const waitlistMatch = base.match(/^\/waitlist\/(\d+)\/(simulate-open|confirm)$/);
      if (waitlistMatch && method === "POST") {
        const user = this.authenticate(token);
        const entry = this.state.waitlist.find((w) => w.id === Number(waitlistMatch[1]) && w.user_id === user.id);
        if (!entry) error("Waitlist entry not found.", 404);
        if (waitlistMatch[2] === "simulate-open") {
          if (entry.status !== "waiting") error("This waitlist entry is no longer waiting.", 409);
          const salon = this.state.salons.find((s) => s.id === entry.salon_id);
          const service = this.state.services.find((s) => s.id === entry.service_id);
          const candidates = entry.preferred_times.length ? entry.preferred_times : ["10:00", "12:00", "14:00", "16:00"];
          let offered: { time: string; staff_id: number } | null = null;
          for (const time of candidates) {
            const start = parseTimeToDate(entry.date, time);
            const end = new Date(start.getTime() + (service?.duration_minutes ?? 30) * 60000);
            const free = staffForSalon(this.state, entry.salon_id).find((s) => !stylistIsBusy(this.state, entry.salon_id, s.id, start, end));
            if (free) { offered = { time, staff_id: free.id }; break; }
          }
          if (!offered) error("No slot is currently free for this waitlist entry.", 409);
          entry.status = "slot_opened";
          entry.offered_time = offered.time;
          entry.offered_staff_id = offered.staff_id;
          this.notifyUser(user.id, "waitlist", "A demo slot just opened", `${service?.name ?? "Your service"} at ${salon?.name ?? "your branch"} on ${entry.date} at ${offered.time}. Confirm it from Bookings before it goes.`);
          this.persist();
          const { user_id, ...rest } = entry;
          void user_id;
          return { status: 200, body: rest };
        }
        // confirm
        if (entry.status !== "slot_opened") error("This waitlist entry has no offered slot to confirm.", 409);
        const booking = this.createBooking(user, {
          salon_id: entry.salon_id,
          service_id: entry.service_id,
          staff_id: entry.offered_staff_id,
          date: entry.date,
          start_time: entry.offered_time ?? undefined,
        });
        entry.status = "confirmed";
        this.persist();
        return { status: 201, body: booking };
      }
      if (base === "/feedback") {
        const user = this.authenticate(token);
        const fb = (body ?? {}) as {
          salon_id?: number; service_id?: number | null; stylist_id?: number | null;
          rating?: number; stylist_rating?: number | null; comment?: string | null; suggestion?: string | null;
        };
        if (!fb.salon_id) error("Salon is required for feedback.", 400);
        if (fb.rating == null || fb.rating < 1 || fb.rating > 5) error("Choose a service rating between 1 and 5 stars.", 400);
        if (fb.stylist_rating != null && (fb.stylist_rating < 1 || fb.stylist_rating > 5)) error("Stylist rating must be between 1 and 5 stars.", 400);
        const entry = {
          id: this.state.nextIds.feedback++,
          user_id: user.id,
          salon_id: fb.salon_id,
          service_id: fb.service_id ?? null,
          stylist_id: fb.stylist_id ?? null,
          rating: fb.rating,
          stylist_rating: fb.stylist_rating ?? null,
          comment: fb.comment?.trim() ? fb.comment.trim() : null,
          suggestion: fb.suggestion?.trim() ? fb.suggestion.trim() : null,
          customer_name: user.name,
          created_at: nowIso(),
        };
        this.state.feedback.push(entry);
        this.earnPoints(user.id, 25, "Feedback bonus · feedback submitted", null);
        const { user_id, ...rest } = entry;
        void user_id;
        this.persist();
        return { status: 201, body: rest };
      }
      const pollVote = base.match(/^\/polls\/([^/]+)\/vote$/);
      if (pollVote && method === "POST") {
        const user = this.authenticate(token);
        const poll = this.state.polls.find((p) => p.id === pollVote[1]);
        if (!poll) error("Poll not found.", 404);
        const { option_id } = (body ?? {}) as { option_id?: string };
        const option = poll.options.find((o) => o.id === option_id);
        if (!option) error("Poll option not found.", 400);
        if (!option_id) error("Poll option is required.", 400);
        const previous = poll.user_votes[user.id];
        if (previous === option_id) return { status: 200, body: { id: poll.id, question: poll.question, options: clone(poll.options), my_vote: option_id } };
        if (previous) {
          const prevOption = poll.options.find((o) => o.id === previous);
          if (prevOption) prevOption.votes = Math.max(0, prevOption.votes - 1);
        }
        option.votes += 1;
        poll.user_votes[user.id] = option_id;
        this.persist();
        return { status: 200, body: { id: poll.id, question: poll.question, options: clone(poll.options), my_vote: option_id } };
      }
      if (base === "/family") {
        const user = this.authenticate(token);
        const mb = (body ?? {}) as { name?: string; relation?: string; notes?: string };
        if (!mb.name?.trim()) error("Family member name is required.", 400);
        const member = {
          id: this.state.nextIds.family++,
          name: mb.name.trim(),
          relation: mb.relation?.trim() || "Family",
          notes: mb.notes?.trim() || "",
        };
        (this.state.family[user.id] ??= []).push(member);
        this.persist();
        return { status: 201, body: { ...member } };
      }
      const favStylist = base.match(/^\/favourites\/stylists\/(\d+)$/);
      const favService = base.match(/^\/favourites\/services\/(\d+)$/);
      if ((favStylist || favService) && method === "POST") {
        const user = this.authenticate(token);
        const favs = this.favouritesFor(user.id);
        const list = favStylist ? favs.stylists : favs.services;
        const id = Number((favStylist ?? favService)![1]);
        const idx = list.indexOf(id);
        if (idx === -1) list.push(id); else list.splice(idx, 1);
        this.persist();
        return { status: 200, body: { ...this.favouritesFor(user.id) } };
      }
      if (base === "/assistant/messages") {
        const user = this.authenticate(token);
        const { text } = (body ?? {}) as { text?: string };
        if (!text?.trim()) error("Message text is required.", 400);
        const history = (this.state.assistant[user.id] ??= []);
        history.push({ role: "user", text: text.trim(), service_ids: [], created_at: nowIso() });
        const reply = assistantReply(text, this.state.services, this.preferencesFor(user.id));
        const message = { role: "assistant" as const, text: reply.text, service_ids: reply.service_ids, created_at: nowIso() };
        history.push(message);
        this.persist();
        return { status: 200, body: message };
      }
      const bookingCancel = path.match(/^\/bookings\/(\d+)\/cancel$/);
      if (bookingCancel) {
        const bookingId = Number(bookingCancel[1]);
        const user = this.authenticate(token);
        const booking = this.state.bookings.find((b) => b.id === bookingId);
        if (!booking) error("Booking not found.", 404);
        if (booking.customer_email !== user.email) error("You can only cancel your own booking.", 403);
        booking.status = "cancelled";
        this.audit("cancel", "booking", booking.id, user.id);
        this.notifyUser(user.id, "booking", "Booking cancelled", `${booking.reference} Â· ${booking.service.name} on ${booking.date} at ${booking.start_time} has been cancelled. The slot is released.`);
        this.persist();
        return { status: 200, body: { ...booking } };
      }
      return { status: 404, body: { detail: `Unknown demo POST endpoint: ${path}` } };
    }

    /* ---------- PATCH/PUT/DELETE (customer reviews/bookings) ---------- */
    if (method === "PATCH" || method === "PUT" || method === "DELETE") {
      if (base === "/me" && method === "PATCH") {
        const user = this.authenticate(token);
        const { name } = (body ?? {}) as { name?: string };
        if (!name || name.trim().length < 2) error("Your name needs at least two characters.", 400);
        user.name = name.trim();
        this.audit("update", "user", user.id, user.id);
        this.persist();
        return { status: 200, body: publicUser(user) };
      }
      if (base === "/me/preferences" && method === "PATCH") {
        const user = this.authenticate(token);
        const prefs = this.preferencesFor(user.id);
        const pb = (body ?? {}) as Partial<CustomerPreferences>;
        for (const key of ["hair_type", "skin_type", "concerns", "notes", "phone"] as const) {
          if (pb[key] != null) prefs[key] = String(pb[key] ?? "");
        }
        if (pb.birthday !== undefined) prefs.birthday = pb.birthday ? String(pb.birthday) : null;
        if (pb.preferred_branch_id !== undefined) prefs.preferred_branch_id = pb.preferred_branch_id ? Number(pb.preferred_branch_id) : null;
        this.audit("update", "preferences", user.id, user.id);
        this.persist();
        return { status: 200, body: { ...prefs } };
      }
      const familyMatch = base.match(/^\/family\/(\d+)$/);
      if (familyMatch && method === "PATCH") {
        const user = this.authenticate(token);
        const member = (this.state.family[user.id] ?? []).find((m) => m.id === Number(familyMatch[1]));
        if (!member) error("Family member not found.", 404);
        const mb = (body ?? {}) as { name?: string; relation?: string; notes?: string };
        if (mb.name?.trim()) member.name = mb.name.trim();
        if (mb.relation != null) member.relation = mb.relation;
        if (mb.notes != null) member.notes = mb.notes;
        this.persist();
        return { status: 200, body: { ...member } };
      }
      if (familyMatch && method === "DELETE") {
        const user = this.authenticate(token);
        const members = this.state.family[user.id] ?? [];
        const idx = members.findIndex((m) => m.id === Number(familyMatch[1]));
        if (idx === -1) error("Family member not found.", 404);
        members.splice(idx, 1);
        this.persist();
        return { status: 204, body: undefined, noContent: true };
      }
      const waitlistDelete = base.match(/^\/waitlist\/(\d+)$/);
      if (waitlistDelete && method === "DELETE") {
        const user = this.authenticate(token);
        const entry = this.state.waitlist.find((w) => w.id === Number(waitlistDelete[1]) && w.user_id === user.id);
        if (!entry) error("Waitlist entry not found.", 404);
        if (entry.status === "confirmed") error("This waitlist entry already became a booking.", 409);
        entry.status = "cancelled";
        this.persist();
        const { user_id, ...rest } = entry;
        void user_id;
        return { status: 200, body: rest };
      }
      const reviewPatch = path.match(/^\/reviews\/(\d+)$/);
      if (reviewPatch && method === "PATCH") {
        const reviewId = Number(reviewPatch[1]);
        const user = this.authenticate(token);
        const review = this.state.reviews.find((r) => r.id === reviewId);
        if (!review) error("Review not found.", 404);
        if (review.user_id !== user.id) error("You can only edit your own review.", 403);
        const { rating, title, comment } = body as { rating?: number; title?: string | null; comment?: string | null };
        if (rating != null) review.rating = rating;
        if (title != null) review.title = title;
        if (comment != null) review.comment = comment;
        // is_active intentionally ignored for customers.
        this.audit("update", "review", review.id, user.id);
        this.recomputeSummary(review.salon_id);
        return { status: 200, body: { ...review } };
      }
      const reviewDelete = path.match(/^\/reviews\/(\d+)$/);
      if (reviewDelete && method === "DELETE") {
        const reviewId = Number(reviewDelete[1]);
        const user = this.authenticate(token);
        const review = this.state.reviews.find((r) => r.id === reviewId);
        if (!review) error("Review not found.", 404);
        if (review.user_id !== user.id) error("You can only delete your own review.", 403);
        review.is_active = false;
        this.audit("delete", "review", review.id, user.id);
        this.recomputeSummary(review.salon_id);
        return { status: 204, body: undefined, noContent: true };
      }
      const bookingPut = path.match(/^\/bookings\/(\d+)$/);
      if (bookingPut && method === "PUT") {
        const bookingId = Number(bookingPut[1]);
        const user = this.authenticate(token);
        const booking = this.state.bookings.find((b) => b.id === bookingId);
        if (!booking) error("Booking not found.", 404);
        if (booking.customer_email !== user.email) error("You can only edit your own booking.", 403);
        if (booking.status !== "confirmed") error("Only confirmed bookings can be changed.", 409);
        const { salon_id, service_id, staff_id, date, start_time } = body as {
          salon_id?: number; service_id?: number; staff_id?: number; date?: string; start_time?: string;
        };
        if (salon_id != null) {
          const s = this.state.salons.find((x) => x.id === salon_id);
          if (!s) error("Salon not found.", 404);
          booking.salon = clone(s);
        }
        if (service_id != null) {
          const s = this.state.services.find((x) => x.id === service_id);
          if (!s) error("Service not found.", 404);
          booking.service = clone(s);
        }
        const bp = (this.state.branchPrices[booking.salon.id] ?? []).find((p) => p.service_id === booking.service.id);
        if (!bp || !bp.is_available) error("That service is not available at this branch.", 409);
        const salonStaff = staffForSalon(this.state, booking.salon.id);
        if (staff_id != null) {
          const chosen = salonStaff.find((x) => x.id === staff_id);
          if (!chosen) error("That stylist does not work at this branch.", 400);
          booking.stylist = clone(chosen);
        } else if (!salonStaff.some((x) => x.id === booking.stylist.id)) {
          booking.stylist = clone(salonStaff[0]);
        }
        if (date != null) booking.date = date;
        if (start_time != null) booking.start_time = start_time;
        const todayStr = toDateString(new Date());
        if (booking.date < todayStr || (booking.date === todayStr && parseTimeToDate(booking.date, booking.start_time) <= new Date())) {
          error("Choose a future time.", 409);
        }
        const duration = booking.service.duration_minutes;
        const slotStart = parseTimeToDate(booking.date, booking.start_time);
        const slotEnd = new Date(slotStart.getTime() + duration * 60000);
        if (stylistIsBusy(this.state, booking.salon.id, booking.stylist.id, slotStart, slotEnd, booking.id)) {
          error("That stylist is fully booked at this time. Choose another stylist or time.", 409);
        }
        booking.end_time = slotEnd.toTimeString().slice(0, 5);
        // Rescheduling releases any offer applied to the original appointment.
        const priceNum = Number(bp.price ?? booking.service.price) || 0;
        booking.price = money(priceNum);
        booking.discount = "0.00";
        booking.total = money(priceNum);
        booking.offer_code = null;
        this.audit("reschedule", "booking", booking.id, user.id);
        this.notifyUser(user.id, "booking", "Booking rescheduled", `${booking.reference} moved to ${booking.date} at ${booking.start_time} with ${booking.stylist.name}.`);
        this.persist();
        return { status: 200, body: { ...booking } };
      }
    }

    return { status: 404, body: { detail: `Unknown demo endpoint: ${method} ${path}` } };
  }
}

let routerInstance: DemoRouter | null = null;
export function demoRequest(method: string, path: string, token: string | null, init: RequestInit): DemoRequestResult {
  if (!routerInstance) routerInstance = new DemoRouter();
  let result: DemoRequestResult;
  try {
    result = routerInstance.handle(method, path, token, init);
  } catch (err) {
    // Route handlers signal client errors by throwing ApiError; normalise
    // them into a result so the HTTP layer and direct callers see one shape.
    if (err instanceof ApiError) return { status: err.status, body: { detail: err.message } };
    throw err;
  }
  // Persist in-place mutations made by the router against the store's state.
  void demoStore.update(() => {});
  return result;
}

