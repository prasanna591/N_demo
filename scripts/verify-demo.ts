import { demoRequest } from "../src/demo/router";
import { demoStore } from "../src/demo/store";
import type { DemoRequestResult } from "../src/demo/types";

async function main() {
  const failures: string[] = [];
  const check = (label: string, result: DemoRequestResult, expectStatus: number) => {
    if (result.status !== expectStatus) {
      failures.push(`${label}: expected ${expectStatus}, got ${result.status} ${JSON.stringify(result.body).slice(0, 200)}`);
    } else {
      console.log(`OK   ${label} -> ${result.status}`);
    }
  };

  const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

  // --- Auth ---
  const adminLogin = demoRequest("POST", "/auth/admin-login", null, json({ identifier: "admin@naturals.example", password: "Admin@123" }));
  check("admin login", adminLogin, 200);
  const adminToken = (adminLogin.body as { access_token?: string }).access_token as string;

  const devLogin = demoRequest("POST", "/auth/admin-login", null, json({ identifier: "developer@naturals.example", password: "Dev@123" }));
  check("developer login", devLogin, 200);
  const devToken = (devLogin.body as { access_token?: string }).access_token as string;

  const custLogin = demoRequest("POST", "/auth/login", null, json({ email: "demo@naturals.example", password: "Demo@123" }));
  check("customer login", custLogin, 200);
  const custToken = (custLogin.body as { access_token?: string }).access_token as string;

  // --- Public ---
  check("services", demoRequest("GET", "/services", null, {}), 200);
  check("salons", demoRequest("GET", "/salons", null, {}), 200);
  check("offers", demoRequest("GET", "/offers", null, {}), 200);
  check("app settings", demoRequest("GET", "/app/settings", null, {}), 200);
  check("public content", demoRequest("GET", "/public/content", null, {}), 200);
  check("public campaigns", demoRequest("GET", "/public/campaigns", null, {}), 200);
  const salons: any[] = (demoRequest("GET", "/salons", null, {}).body as any[]);
  const salonId = salons[0].id;
  const services: any[] = (demoRequest("GET", "/services", null, {}).body as any[]);
  const serviceId = services[0].id;
  check("salon staff", demoRequest("GET", `/salons/${salonId}/staff`, null, {}), 200);

  // Availability for a future day.
  const future = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);
  check("availability", demoRequest("GET", `/availability?salon_id=${salonId}&service_id=${serviceId}&date=${future}`, null, {}), 200);
  check("reviews", demoRequest("GET", `/reviews?salon_id=${salonId}`, null, {}), 200);
  check("review summary", demoRequest("GET", `/reviews/summary?salon_id=${salonId}`, null, {}), 200);

  // --- Customer bookings ---
  const booking = demoRequest("POST", "/bookings", custToken, json({
    salon_id: salonId, service_id: serviceId, staff_id: 1,
    date: future, start_time: "10:00",
  }));
  check("create booking", booking, 201);
  const bookingId = (booking.body as { id?: number }).id as number;
  check("list bookings", demoRequest("GET", "/bookings", custToken, {}), 200);
  const cancelled = demoRequest("POST", `/bookings/${bookingId}/cancel`, custToken, {});
  check("cancel booking", cancelled, 200);

  // --- Reviews ---
  const createdReview = demoRequest("POST", "/reviews", custToken, json({ salon_id: salonId, service_id: serviceId, rating: 5, title: "Great", comment: "Loved it" }));
  check("create review", createdReview, 201);
  const reviewId = (createdReview.body as { id?: number }).id as number;
  const updatedReview = demoRequest("PATCH", `/reviews/${reviewId}`, custToken, json({ rating: 4, title: "Still good" }));
  check("update review", updatedReview, 200);
  // Customer cannot flip is_active (moderation bypass guard).
  const bypass = demoRequest("PATCH", `/reviews/${reviewId}`, custToken, json({ title: "t", is_active: false }));
  check("customer cannot deactivate review", bypass, 200);
  if ((bypass.body as { is_active?: boolean }).is_active !== true) failures.push("review is_active was flipped by customer");

  // --- Admin moderation ---
  const hidden = demoRequest("PATCH", `/admin/reviews/${reviewId}`, adminToken, json({ is_active: false }));
  check("admin hide review", hidden, 200);
  const approved = demoRequest("PATCH", `/admin/reviews/${reviewId}`, adminToken, json({ is_active: true }));
  check("admin approve review", approved, 200);
  if ((approved.body as { is_active?: boolean }).is_active !== true) failures.push("review not re-approved");

  const adminReviews = demoRequest("GET", "/admin/reviews", adminToken, {});
  check("admin list reviews", adminReviews, 200);

  // --- Campaigns ---
  const campaign = demoRequest("POST", "/admin/campaigns", adminToken, json({
    title: "Demo campaign", subtitle: "s", description: "d", cta_label: "Explore",
    audience: "Everyone", is_active: true, position: 1,
  }));
  check("create campaign", campaign, 201);
  const campaignId = (campaign.body as { id?: number }).id as number;
  const toggled = demoRequest("PATCH", `/admin/campaigns/${campaignId}`, adminToken, json({ is_active: false }));
  check("toggle campaign off", toggled, 200);
  const publicCampaigns = demoRequest("GET", "/public/campaigns", null, {});
  check("public campaigns exclude inactive", publicCampaigns, 200);
  if ((publicCampaigns.body as any[]).some((c: any) => c.id === campaignId)) failures.push("inactive campaign still public");

  // --- Admin overview + analytics + audit ---
  check("admin overview", demoRequest("GET", "/admin/overview", adminToken, {}), 200);
  check("admin analytics", demoRequest("GET", "/admin/analytics", adminToken, {}), 200);
  check("admin audit logs", demoRequest("GET", "/admin/audit-logs?limit=5", adminToken, {}), 200);
  check("developer diagnostics", demoRequest("GET", "/developer/diagnostics", devToken, {}), 200);

  // --- Staff, offers & honouring the chosen stylist ---
  const req = (method: string, path: string, token?: string, body?: unknown) =>
    demoRequest(method, path, token ?? null, body !== undefined ? json(body) : {});
  const staffRows: any[] = (demoRequest("GET", `/salons/${salonId}/staff`, null, {}).body as any[]);
  if (staffRows.length < 2) failures.push("expected seeded stylists for salon");
  else console.log(`OK   seeded stylists (${staffRows[0].name}, ...)`);
  const chosenStaffId = staffRows[0]?.id;

  const offerBooking = demoRequest("POST", "/bookings", custToken, json({
    salon_id: salonId, service_id: serviceId, staff_id: chosenStaffId,
    date: future, start_time: "14:00", offer_code: "WELCOME10",
  }));
  check("create booking with offer + chosen stylist", offerBooking, 201);
  const ob = offerBooking.body as any;
  if (ob?.stylist?.id !== chosenStaffId) failures.push(`stylist choice not honoured: got ${ob?.stylist?.id}, want ${chosenStaffId}`);
  const expectedDiscount = ((Number(ob?.price) || 0) * 0.1).toFixed(2);
  if (ob?.discount !== expectedDiscount) failures.push(`offer discount: got ${ob?.discount}, want ${expectedDiscount}`);
  if (ob?.offer_code !== "WELCOME10") failures.push(`offer_code not stored: ${ob?.offer_code}`);
  check("invalid offer code rejected", demoRequest("POST", "/bookings", custToken, json({
    salon_id: salonId, service_id: serviceId, date: future, start_time: "16:00", offer_code: "NOPE99",
  })), 400);

  // Reschedule releases the offer and validates the new slot.
  const rescheduled = req("PUT", `/bookings/${ob.id}`, custToken, {
    salon_id: salonId, service_id: serviceId, staff_id: chosenStaffId, date: future, start_time: "15:00",
  });
  check("reschedule booking", rescheduled, 200);
  if ((rescheduled.body as any)?.offer_code !== null) failures.push("reschedule should release the offer code");
  if ((rescheduled.body as any)?.discount !== "0.00") failures.push("reschedule should clear the discount");

  // --- /me ---
  check("GET /me", req("GET", "/me", custToken), 200);
  const renamed = req("PATCH", "/me", custToken, { name: "Demo Customer Renamed" });
  check("PATCH /me name", renamed, 200);
  if ((renamed.body as any)?.name !== "Demo Customer Renamed") failures.push("/me PATCH name not applied");
  check("PATCH /me restore name", req("PATCH", "/me", custToken, { name: "Demo Customer" }), 200);

  // --- Register gets its own user id (no collision with booking ids) ---
  const registered = demoRequest("POST", "/auth/register", null, json({ name: "New Person", email: "new.person@example.com", password: "password123" }));
  check("register new user", registered, 201);
  const newToken = (registered.body as any)?.access_token as string;
  const newMe = req("GET", "/me", newToken);
  check("registered user /me", newMe, 200);
  if ((newMe.body as any)?.email !== "new.person@example.com") failures.push("registered user identity mismatch");

  // --- Admin bookings: date filter, complete, delete ---
  const byDate = req("GET", `/admin/bookings?date=${future}`, adminToken);
  check("admin bookings date filter", byDate, 200);
  if (!(byDate.body as any[]).some((b) => b.id === ob.id)) failures.push("admin date filter missed rescheduled booking");
  const second = demoRequest("POST", "/bookings", custToken, json({ salon_id: salonId, service_id: serviceId, staff_id: staffRows[1]?.id, date: future, start_time: "14:00" }));
  check("create second booking", second, 201);
  const secondId = (second.body as any).id;
  const completed = req("POST", `/admin/bookings/${secondId}/complete`, adminToken, {});
  check("admin complete booking", completed, 200);
  if ((completed.body as any)?.status !== "completed") failures.push("admin complete did not set status");
  check("admin delete booking", req("DELETE", `/admin/bookings/${secondId}`, adminToken), 204);

  // --- Admin services + branch prices + branch services ---
  const svc = req("POST", "/admin/services", adminToken, {
    category_id: services[0].category_id, name: "Demo check facial", description: "temp", duration_minutes: 30, price: "250", audience: "Everyone", is_active: true,
  });
  check("admin create service", svc, 201);
  const svcId = (svc.body as any).id;
  check("admin patch service", req("PATCH", `/admin/services/${svcId}`, adminToken, { name: "Demo check facial v2" }), 200);
  check("create branch price", req("POST", `/admin/services/${svcId}/branch-prices`, adminToken, { salon_id: salonId, price: "199", is_available: true }), 201);
  check("availability with branch price", req("GET", `/availability?salon_id=${salonId}&service_id=${svcId}&date=${future}`), 200);
  const branchSvc = req("PUT", `/admin/salons/${salonId}/services/${svcId}`, adminToken, { price: "179", is_available: false });
  check("branch service unavailable", branchSvc, 200);
  if ((branchSvc.body as any)?.is_available !== false) failures.push("branch service PUT ignored is_available");
  check("availability blocked when unavailable", req("GET", `/availability?salon_id=${salonId}&service_id=${svcId}&date=${future}`), 409);
  check("branch service available again", req("PUT", `/admin/salons/${salonId}/services/${svcId}`, adminToken, { is_available: true }), 200);
  const patchedPrice = req("PATCH", `/admin/services/${svcId}/branch-prices/${salonId}`, adminToken, { price: "189" });
  check("patch branch price", patchedPrice, 200);
  if ((patchedPrice.body as any)?.price !== "189.00") failures.push(`branch price patch: got ${(patchedPrice.body as any)?.price}`);
  const branchServicesList = req("GET", `/admin/salons/${salonId}/services?q=Demo%20check`, adminToken);
  check("list branch services", branchServicesList, 200);
  if (!(branchServicesList.body as any[]).some((r) => r.service_id === svcId)) failures.push("branch services list missing new service");
  check("delete branch price", req("DELETE", `/admin/services/${svcId}/branch-prices/${salonId}`, adminToken), 204);
  check("availability blocked without branch price", req("GET", `/availability?salon_id=${salonId}&service_id=${svcId}&date=${future}`), 409);
  check("admin deactivate service", req("DELETE", `/admin/services/${svcId}`, adminToken), 204);
  const publicServices = demoRequest("GET", "/services", null, {}).body as any[];
  if (publicServices.some((s) => s.id === svcId)) failures.push("deactivated service still public");

  // --- Admin salons: salon hours drive availability ---
  const newSalon = req("POST", "/admin/salons", adminToken, {
    name: "Demo Hours Branch", city: "Chennai", address: "1 Demo Street", phone: "9000000000", opens_at: "09:00", closes_at: "12:00", is_active: true,
  });
  check("admin create salon", newSalon, 201);
  const newSalonId = (newSalon.body as any).id;
  check("patch salon city", req("PATCH", `/admin/salons/${newSalonId}`, adminToken, { city: "Madurai" }), 200);
  check("new salon staff fallback", req("GET", `/salons/${newSalonId}/staff`), 200);
  req("POST", `/admin/services/${serviceId}/branch-prices`, adminToken, { salon_id: newSalonId, price: services[0].price, is_available: true });
  const hoursAvail = req("GET", `/availability?salon_id=${newSalonId}&service_id=${serviceId}&date=${future}`);
  check("availability for hours branch", hoursAvail, 200);
  const hourSlots = (hoursAvail.body as any)?.slots ?? [];
  if (hourSlots[0]?.time !== "09:00") failures.push(`salon opens_at not honoured: first slot ${hourSlots[0]?.time}`);
  check("admin deactivate salon", req("DELETE", `/admin/salons/${newSalonId}`, adminToken), 204);
  const publicSalons = demoRequest("GET", "/salons", null, {}).body as any[];
  if (publicSalons.some((s) => s.id === newSalonId)) failures.push("deactivated salon still public");

  // --- Content, media, users, review delete ---
  check("patch page content", req("PATCH", "/admin/content/demo_check_title", adminToken, { value: "Hello demo", content_type: "text" }), 200);
  const pubContent = demoRequest("GET", "/public/content", null, {}).body as any;
  if (pubContent?.demo_check_title !== "Hello demo") failures.push("public content did not reflect PATCH");
  const uploaded = req("POST", "/admin/media/upload", adminToken, { original_name: "check.png", category: "service" });
  check("upload media", uploaded, 200);
  const uploadedId = (uploaded.body as any)?.media?.id;
  const diagAfterUpload = req("GET", "/developer/diagnostics", devToken);
  check("diagnostics after upload", diagAfterUpload, 200);
  if (((diagAfterUpload.body as any)?.counts?.media_files ?? 0) < 1) failures.push("diagnostics media count not updated");
  check("delete media", req("DELETE", `/admin/media/${uploadedId}`, adminToken), 204);
  const newUserId = (newMe.body as any)?.id;
  const promoted = req("PATCH", `/admin/users/${newUserId}/role`, adminToken, { role: "admin" });
  check("patch user role", promoted, 200);
  if ((promoted.body as any)?.role !== "admin") failures.push("user role not updated");
  check("restore user role", req("PATCH", `/admin/users/${newUserId}/role`, adminToken, { role: "customer" }), 200);
  check("admin delete review", req("DELETE", `/admin/reviews/${reviewId}`, adminToken), 204);
  if ((demoRequest("GET", "/admin/reviews", adminToken, {}).body as any[]).some((r) => r.id === reviewId)) failures.push("deleted review still listed for admin");

  // --- Analytics are computed from bookings (seeded history + this run) ---
  const analytics = req("GET", "/admin/analytics?range=month", adminToken);
  check("analytics computed", analytics, 200);
  const an = analytics.body as any;
  if (!(an?.total_bookings > 0)) failures.push("analytics total_bookings is zero");
  if (!(an?.trend?.length > 0)) failures.push("analytics trend is empty");
  if (an?.range_revenue === "0.00" || an?.range_revenue === "0") failures.push("analytics range_revenue is zero");
  if (!(an?.branch_breakdown?.length > 0)) failures.push("analytics branch_breakdown is empty");
  const overview = req("GET", "/admin/overview", adminToken);
  if ((overview.body as any)?.revenue === "0") failures.push("overview revenue is zero placeholder");

  // --- Settings: admin + developer, reflected publicly ---
  const devSettings0 = req("GET", "/developer/settings", devToken);
  check("developer settings GET", devSettings0, 200);
  const originalTitle = (devSettings0.body as any)?.settings?.promo_banner_title;
  check("developer mode GET", req("GET", "/developer/mode", devToken), 200);
  check("admin cannot read developer mode", req("GET", "/developer/mode", adminToken), 403);
  check("developer mode ON", req("POST", "/developer/mode", devToken, { enabled: true }), 200);
  check("developer settings PATCH", req("PATCH", "/developer/settings", devToken, { settings: { promo_banner_title: "Demo promo updated", promo_banner_enabled: "true" } }), 200);
  const publicSettings = demoRequest("GET", "/app/settings", null, {}).body as any;
  if (publicSettings?.promo_banner_title !== "Demo promo updated") failures.push("public settings did not reflect developer PATCH");
  if (publicSettings?.promo_banner_enabled !== true) failures.push("public settings promo flag not converted to boolean");
  check("admin settings PATCH", req("PATCH", "/admin/settings", adminToken, { settings: { promo_banner_title: "Admin promo title" } }), 200);
  check("developer settings restore", req("PATCH", "/developer/settings", devToken, { settings: { promo_banner_title: originalTitle, promo_banner_enabled: "false" } }), 200);
  check("developer mode OFF", req("POST", "/developer/mode", devToken, { enabled: false }), 200);

  // --- 404 unknown ---
  check("unknown endpoint 404", demoRequest("GET", "/nope", null, {}), 404);

  // --- Loyalty: earn on booking, redeem coupon, single-use enforcement ---
  const loyaltyBefore = req("GET", "/loyalty", custToken);
  check("loyalty summary", loyaltyBefore, 200);
  const pointsBefore = (loyaltyBefore.body as any)?.points as number;
  const earnBooking = demoRequest("POST", "/bookings", custToken, json({ salon_id: salonId, service_id: serviceId, staff_id: staffRows[1]?.id, date: future, start_time: "18:00" }));
  check("booking earns points (create)", earnBooking, 201);
  const earnTotal = Number((earnBooking.body as any)?.total) || 0;
  const loyaltyAfterEarn = req("GET", "/loyalty", custToken);
  const expectedAfterEarn = pointsBefore + Math.floor(earnTotal / 100);
  if ((loyaltyAfterEarn.body as any)?.points !== expectedAfterEarn) {
    failures.push(`loyalty earn: got ${(loyaltyAfterEarn.body as any)?.points}, want ${expectedAfterEarn}`);
  } else console.log("OK   loyalty points earned on booking");
  check("simulated referral bonus", req("POST", "/loyalty/referral/simulate", custToken, {}), 200);
  const balanceBeforeRedeem = (req("GET", "/loyalty", custToken).body as any)?.points as number;
  const redeemed = req("POST", "/loyalty/redeem", custToken, { reward_id: "pct10" });
  check("redeem 10% reward", redeemed, 200);
  const couponCode = (redeemed.body as any)?.coupon_code as string;
  if (!couponCode) failures.push("redeem did not return a coupon code");
  if ((redeemed.body as any)?.summary?.points !== balanceBeforeRedeem - 300) failures.push("redeem did not deduct 300 points");
  check("redeem unaffordable reward rejected", req("POST", "/loyalty/redeem", custToken, { reward_id: "pct20" }), 400);
  const couponBooking = demoRequest("POST", "/bookings", custToken, json({ salon_id: salonId, service_id: serviceId, date: future, start_time: "19:00", offer_code: couponCode }));
  check("booking with redeemed coupon", couponBooking, 201);
  const cbDiscount = Number((couponBooking.body as any)?.discount) || 0;
  const cbPrice = Number((couponBooking.body as any)?.price) || 0;
  if (Math.abs(cbDiscount - cbPrice * 0.1) > 0.01) failures.push(`coupon discount: got ${cbDiscount}, want ~${cbPrice * 0.1}`);
  check("coupon is single-use", demoRequest("POST", "/bookings", custToken, json({ salon_id: salonId, service_id: serviceId, date: future, start_time: "19:30", offer_code: couponCode })), 400);
  check("birthday treat needs birthday set", req("POST", "/loyalty/redeem", custToken, { reward_id: "birthday15" }), 400);
  check("set birthday preference", req("PATCH", "/me/preferences", custToken, { birthday: "1995-08-14", hair_type: "Wavy", skin_type: "Combination", phone: "+91 90000 11111" }), 200);
  check("redeem birthday treat", req("POST", "/loyalty/redeem", custToken, { reward_id: "birthday15" }), 200);
  check("birthday treat once per year", req("POST", "/loyalty/redeem", custToken, { reward_id: "birthday15" }), 409);

  // --- Notifications: generated by actions, mark read ---
  const notifList = req("GET", "/notifications", custToken);
  check("list notifications", notifList, 200);
  const notifs = notifList.body as any[];
  if (!notifs.some((n) => n.title === "Booking confirmed")) failures.push("no booking confirmation notification generated");
  if (!notifs.some((n) => n.title === "Reward redeemed")) failures.push("no reward notification generated");
  const firstNotif = notifs[0];
  check("mark notification read", req("POST", `/notifications/${firstNotif.id}/read`, custToken, {}), 200);
  check("mark all notifications read", req("POST", "/notifications/read-all", custToken, {}), 200);
  const notifAfter = req("GET", "/notifications", custToken).body as any[];
  if (notifAfter.some((n) => !n.read)) failures.push("unread notifications remain after read-all");

  // --- Waitlist: join → simulated opening → confirm booking; cancel path ---
  const wl = req("POST", "/waitlist", custToken, { salon_id: salonId, service_id: serviceId, date: future, preferred_times: ["10:00"] });
  check("join waitlist", wl, 201);
  const wlId = (wl.body as any)?.id;
  const opened = req("POST", `/waitlist/${wlId}/simulate-open`, custToken, {});
  check("simulate waitlist opening", opened, 200);
  if ((opened.body as any)?.status !== "slot_opened" || (opened.body as any)?.offered_time !== "10:00") failures.push(`waitlist opening wrong: ${JSON.stringify(opened.body)}`);
  const wlBooking = req("POST", `/waitlist/${wlId}/confirm`, custToken, {});
  check("confirm waitlist slot creates booking", wlBooking, 201);
  const custBookingsAfterWl = demoRequest("GET", "/bookings", custToken, {}).body as any[];
  if (!custBookingsAfterWl.some((b) => b.id === (wlBooking.body as any)?.id)) failures.push("waitlist booking missing from customer bookings");
  const wl2 = req("POST", "/waitlist", custToken, { salon_id: salonId, service_id: serviceId, date: future, preferred_times: ["11:00"] });
  check("join second waitlist entry", wl2, 201);
  const wl2Cancelled = req("DELETE", `/waitlist/${(wl2.body as any)?.id}`, custToken);
  check("cancel waitlist entry", wl2Cancelled, 200);
  if ((wl2Cancelled.body as any)?.status !== "cancelled") failures.push("waitlist cancel did not set status");

  // --- Feedback, polls, favourites, preferences, family, assistant ---
  const fb = req("POST", "/feedback", custToken, { salon_id: salonId, rating: 5, stylist_rating: 4, comment: "Great ritual", suggestion: "Add a braid studio" });
  check("submit feedback", fb, 201);
  const fbList = req("GET", "/feedback", custToken);
  check("list my feedback", fbList, 200);
  if (!(fbList.body as any[]).some((f) => f.suggestion === "Add a braid studio")) failures.push("feedback suggestion not stored");
  check("feedback rating validated", req("POST", "/feedback", custToken, { salon_id: salonId, rating: 9 }), 400);
  const allPolls = req("GET", "/polls", custToken);
  check("list polls", allPolls, 200);
  const poll0 = (allPolls.body as any[])[0];
  const voted = req("POST", `/polls/${poll0.id}/vote`, custToken, { option_id: poll0.options[0].id });
  check("vote in poll", voted, 200);
  if ((voted.body as any)?.my_vote !== poll0.options[0].id) failures.push("poll vote not recorded");
  const revoted = req("POST", `/polls/${poll0.id}/vote`, custToken, { option_id: poll0.options[1].id });
  if ((revoted.body as any)?.my_vote !== poll0.options[1].id) failures.push("poll revote did not move the vote");
  const votesAfterRevote = ((revoted.body as any)?.options as any[]).reduce((s, o) => s + o.votes, 0);
  const votesAfterFirst = ((voted.body as any)?.options as any[]).reduce((s, o) => s + o.votes, 0);
  const votesBefore = poll0.options.reduce((s: number, o: any) => s + o.votes, 0);
  if (votesAfterFirst !== votesBefore + 1) failures.push(`poll first vote should add one: ${votesBefore} -> ${votesAfterFirst}`);
  if (votesAfterRevote !== votesAfterFirst) failures.push(`poll total changed on revote: ${votesAfterFirst} -> ${votesAfterRevote}`);

  check("favourite stylist on", req("POST", `/favourites/stylists/${chosenStaffId}`, custToken, {}), 200);
  let favs = req("GET", "/favourites", custToken).body as any;
  if (!favs.stylists.includes(chosenStaffId)) failures.push("favourite stylist not stored");
  check("favourite stylist off", req("POST", `/favourites/stylists/${chosenStaffId}`, custToken, {}), 200);
  favs = req("GET", "/favourites", custToken).body as any;
  if (favs.stylists.includes(chosenStaffId)) failures.push("favourite stylist not removed");
  check("favourite service on", req("POST", `/favourites/services/${serviceId}`, custToken, {}), 200);
  favs = req("GET", "/favourites", custToken).body as any;
  if (!favs.services.includes(serviceId)) failures.push("favourite service not stored");

  const prefs = req("PATCH", "/me/preferences", custToken, { hair_type: "Curly", concerns: "Frizz" });
  check("patch preferences", prefs, 200);
  if ((prefs.body as any)?.hair_type !== "Curly") failures.push("preference patch not applied");
  const prefsGet = req("GET", "/me/preferences", custToken);
  if ((prefsGet.body as any)?.hair_type !== "Curly") failures.push("preferences did not persist");

  const member = req("POST", "/family", custToken, { name: "Meena Test", relation: "Mother", notes: "Curly hair" });
  check("add family member", member, 201);
  const memberId = (member.body as any)?.id;
  const patchedMember = req("PATCH", `/family/${memberId}`, custToken, { relation: "Aunt" });
  check("edit family member", patchedMember, 200);
  if ((patchedMember.body as any)?.relation !== "Aunt") failures.push("family edit not applied");
  check("delete family member", req("DELETE", `/family/${memberId}`, custToken), 204);
  if ((req("GET", "/family", custToken).body as any[]).some((m) => m.id === memberId)) failures.push("family member still listed after delete");

  const assistantReplyRes = req("POST", "/assistant/messages", custToken, { text: "I need a haircut please" });
  check("assistant reply", assistantReplyRes, 200);
  if ((assistantReplyRes.body as any)?.role !== "assistant") failures.push("assistant reply role wrong");
  if (!((assistantReplyRes.body as any)?.service_ids?.length > 0)) failures.push("assistant haircut reply has no service recommendations");
  const assistantHistory = req("GET", "/assistant/messages", custToken);
  if (!((assistantHistory.body as any[])?.length >= 2)) failures.push("assistant history not persisted");
  const hydrated = await demoStore.hydrate();
  if ((hydrated as any)?.version !== 3) failures.push(`demo state version: got ${(hydrated as any)?.version}, want 3`);
  else console.log("OK   persisted demo state version 3");

  // --- Reset restores the seed and seeded logins still work ---
  await demoStore.resetDemo();
  const relogin = demoRequest("POST", "/auth/login", null, json({ email: "demo@naturals.example", password: "Demo@123" }));
  check("login after demo reset", relogin, 200);
  const seededBookings = demoRequest("GET", "/bookings", (relogin.body as any)?.access_token, {});
  check("seeded bookings after reset", seededBookings, 200);
  if (!((seededBookings.body as any[])?.length > 0)) failures.push("demo customer has no seeded bookings after reset");

  console.log(failures.length ? `\nFAILURES:\n${failures.join("\n")}` : "\nAll demo smoke checks passed.");
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});
