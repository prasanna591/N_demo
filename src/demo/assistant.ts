import type { CustomerPreferences, Service } from "../api";

/**
 * Local demo recommendation engine for the AI Beauty Assistant.
 * Rule-based keyword matching over the sample catalogue — no external AI
 * service is connected and nothing leaves the device.
 */
export function assistantReply(
  text: string,
  services: Service[],
  preferences?: CustomerPreferences | null,
): { text: string; service_ids: number[] } {
  const t = text.toLowerCase();
  const active = services.filter((s) => s.is_active);

  const byKeywords = (...words: string[]) =>
    active.filter((s) => {
      const hay = `${s.name} ${s.category} ${s.description}`.toLowerCase();
      return words.some((w) => hay.includes(w));
    });

  const pick = (rows: Service[], n = 3) => rows.slice(0, n);
  const names = (rows: Service[]) => rows.map((s) => `• ${s.name} (${s.duration_minutes} min · ₹${Number(s.price).toLocaleString("en-IN")})`).join("\n");

  const budgetMatch = t.match(/under\s*(?:₹|rs\.?|inr)?\s*(\d{3,5})/);
  if (budgetMatch) {
    const budget = Number(budgetMatch[1]);
    const rows = pick(active.filter((s) => Number(s.price) <= budget));
    return rows.length
      ? { text: `Here are sample treatments under ₹${budget.toLocaleString("en-IN")}:\n${names(rows)}\nTap one below to see it, then book from its page.`, service_ids: rows.map((s) => s.id) }
      : { text: `Nothing in the sample catalogue is under ₹${budget.toLocaleString("en-IN")} right now. Try browsing the Services tab — many treatments start around ₹300.`, service_ids: [] };
  }

  const intents: Array<{ test: RegExp; build: () => { text: string; service_ids: number[] } }> = [
    {
      test: /haircut|cut my hair|trim|bob|pixie|layer/,
      build: () => {
        const rows = pick(byKeywords("haircut", "cut & finish", "hair cut"));
        return { text: `For a fresh cut, these sample options suit most hair types:\n${names(rows)}\nTip: pick your stylist in the booking flow — your favourite stylists are marked there.`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /colou?r|balayage|highlight|grey|gray/,
      build: () => {
        const rows = pick(byKeywords("colour", "color", "balayage", "highlight"));
        return { text: `Colour services in the sample catalogue:\n${names(rows)}\nTry the Virtual Try-On first to preview shades on your own photo (concept preview, on-device only).`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /acne|pimple|skin|facial|glow|tan|brighten/,
      build: () => {
        const rows = pick(byKeywords("facial", "skin", "clean-up", "cleanup"));
        return { text: `For skin goals like yours, the sample catalogue suggests:\n${names(rows)}${preferences?.skin_type ? `\nYou noted ${preferences.skin_type.toLowerCase()} skin${preferences.concerns ? ` with ${preferences.concerns.toLowerCase()}` : ""} — mention this to your stylist at the appointment.` : ""}`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /beard|shave|men|groom/,
      build: () => {
        const rows = pick(byKeywords("beard", "shave", "men"));
        return { text: `Men's grooming in the sample catalogue:\n${names(rows)}\nSwitch to the Men section at the top of the app for the full list.`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /bridal|wedding|bride/,
      build: () => {
        const rows = pick(byKeywords("bridal", "wedding"));
        return { text: `Bridal sample services:\n${names(rows)}\nBridal trials usually need a consultation first — book the trial, then plan the day-of look with your stylist.`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /spa|massage|relax|stress|body/,
      build: () => {
        const rows = pick(byKeywords("spa", "massage", "body"));
        return { text: `For a reset, try these sample spa/body treatments:\n${names(rows)}`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /hair fall|hairfall|dandruff|scalp|damage|frizz|dry hair/,
      build: () => {
        const rows = pick(byKeywords("spa", "hair", "keratin", "smooth"));
        return { text: `For scalp and hair-health concerns, a consultation-led ritual usually helps most. Sample starting points:\n${names(rows)}\nGeneral demo guidance only — not medical advice. Your stylist can assess your hair in person.`, service_ids: rows.map((s) => s.id) };
      },
    },
    {
      test: /book|appointment|slot|when|reschedule|cancel/,
      build: () => ({
        text: "Booking is quick: open Services (or a service card), choose your branch and stylist, pick a date and a free time, then confirm. You can reschedule or cancel from the Bookings tab. If a time is full, join the demo waitlist and we'll simulate a slot opening for you.",
        service_ids: [],
      }),
    },
    {
      test: /routine|daily|homecare|home care|tips/,
      build: () => ({
        text: `A simple weekly routine keeps salon results lasting longer:\n• Wash 2–3 times a week with lukewarm water\n• Condition mid-lengths to ends, ${preferences?.hair_type ? `suited to ${preferences.hair_type.toLowerCase()} hair` : "matched to your hair type"}\n• Deep-condition or mask once a week\n• Less heat, more leave-in protection\nThis is general demo guidance, not professional advice.`,
        service_ids: [],
      }),
    },
    {
      test: /offer|coupon|discount|points|reward/,
      build: () => ({
        text: "You earn demo points on bookings (+1 per ₹100) and reviews (+25). Spend them in the Rewards tab on % off coupons, and check WELCOME10 for a sample 10% welcome code. All points are fictional demo points.",
        service_ids: [],
      }),
    },
  ];

  for (const intent of intents) {
    if (intent.test.test(t)) return intent.build();
  }

  const popular = pick([...active].sort((a, b) => Number(a.price) - Number(b.price)).slice(0, 3));
  return {
    text: `I'm a local demo assistant — I match your words against the sample service list on this device; no external AI is connected.\nTry asking about "haircut", "facial for acne", "hair colour under ₹2000", or "bridal". Popular to start:\n${names(popular)}`,
    service_ids: popular.map((s) => s.id),
  };
}
