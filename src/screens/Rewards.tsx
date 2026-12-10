import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, View } from "react-native";
import { useNaturals } from "../context";
import { PageShell } from "../layout";
import { radius } from "../theme";
import { Badge, Body, Button, Card, DemoNote, Display, EmptyState, Eyebrow } from "../ui";

export function RewardsScreen() {
  const { t, bp, user, loyalty, busy, redeemReward, simulateReferral, openAuth, ask, go } = useNaturals();

  if (!user) {
    return (
      <PageShell>
        <View style={{ paddingTop: bp.isMobile ? 24 : 44 }}>
          <EmptyState
            icon="gift-outline"
            title="Rewards live in your account"
            message="Sign in to see your sample demo points, membership tier and coupons. Points are fictional and stored only on this device."
            actionLabel="Sign in"
            onAction={() => openAuth("login")}
          />
        </View>
      </PageShell>
    );
  }

  const tier = loyalty?.tier ?? "Silver";
  const lifetime = loyalty?.lifetime_earned ?? 0;
  const nextTierAt = tier === "Silver" ? 500 : tier === "Gold" ? 2000 : null;
  const progress = nextTierAt ? Math.min(1, lifetime / nextTierAt) : 1;

  return (
    <PageShell>
      <View style={{ paddingTop: bp.isMobile ? 24 : 44 }}>
        <Eyebrow>Loyalty & rewards</Eyebrow>
        <Display size={bp.isMobile ? 34 : 46} style={{ marginTop: 8 }}>
          {tier} moments, rewarded.
        </Display>
        <Body size={13} color={t.muted} style={{ marginTop: 8, maxWidth: 560 }}>
          Earn sample demo points with bookings and feedback, then redeem them for coupons. Points have no cash value and live only on this device.
        </Body>

        <Card style={{ marginTop: 22, backgroundColor: t.primarySoft, borderColor: t.primaryBorder }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
            <View>
              <Body size={10.5} weight="700" color={t.primary} style={{ letterSpacing: 1.1 }}>
                DEMO POINTS BALANCE
              </Body>
              <Display size={bp.isMobile ? 40 : 52} style={{ marginTop: 4 }}>
                {loyalty?.points ?? 0}
              </Display>
              <Body size={11.5} color={t.muted}>
                {lifetime.toLocaleString("en-IN")} lifetime points · {tier} tier
              </Body>
            </View>
            <Badge label={`${tier} member`} tone="primary" icon="ribbon-outline" />
          </View>
          {nextTierAt ? (
            <View style={{ marginTop: 16 }}>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: t.surface, overflow: "hidden" }}>
                <View style={{ width: `${Math.round(progress * 100)}%`, height: "100%", backgroundColor: t.primary, borderRadius: 4 }} />
              </View>
              <Body size={11} color={t.muted} style={{ marginTop: 7 }}>
                {Math.max(0, nextTierAt - lifetime).toLocaleString("en-IN")} more points to {tier === "Silver" ? "Gold" : "Platinum"}
              </Body>
            </View>
          ) : (
            <Body size={11.5} color={t.muted} style={{ marginTop: 12 }}>
              You are at the top demo tier. Keep collecting points for coupons.
            </Body>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
            <Button title="Book to earn" small onPress={() => go("Explore")} icon="calendar-outline" />
            <Button title="Simulate a referral (+200)" small kind="outline" loading={busy} onPress={() => void simulateReferral()} icon="people-outline" />
          </View>
          <Body size={11} color={t.muted} style={{ marginTop: 10 }}>
            Referral code <Body size={11} weight="700" color={t.primary}>{loyalty?.referral_code ?? "—"}</Body> · the referral button simulates a friend joining; nothing is sent anywhere.
          </Body>
        </Card>

        <Display size={bp.isMobile ? 24 : 30} style={{ marginTop: 30, marginBottom: 12 }}>
          Redeem points
        </Display>
        <View style={{ flexDirection: bp.isDesktop ? "row" : "column", gap: 12, flexWrap: "wrap" }}>
          {(loyalty?.rewards ?? []).map((reward) => {
            const affordable = (loyalty?.points ?? 0) >= reward.points;
            const birthdayBlocked = reward.requires_birthday && loyalty?.birthday_claimed_this_year;
            return (
              <Card key={reward.id} style={{ flex: 1, minWidth: bp.isDesktop ? 230 : undefined }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Ionicons name="ticket-outline" size={22} color={t.primary} />
                  <Badge label={`${reward.points} pts`} tone={affordable ? "primary" : "muted"} />
                </View>
                <Display size={20} style={{ marginTop: 10 }}>
                  {reward.title}
                </Display>
                <Body size={12} color={t.muted} style={{ marginTop: 6 }}>
                  {reward.description}
                </Body>
                <Button
                  title={birthdayBlocked ? "Claimed this year" : affordable ? "Redeem" : "Not enough points yet"}
                  small
                  kind={affordable && !birthdayBlocked ? "primary" : "outline"}
                  disabled={!affordable || birthdayBlocked || busy}
                  loading={busy}
                  style={{ marginTop: 14 }}
                  onPress={() =>
                    ask({
                      title: `Redeem ${reward.title}?`,
                      message: `This demo redemption spends ${reward.points} points and adds a single-use coupon to this account. Use the coupon code at booking review.`,
                      confirmLabel: "Redeem points",
                      onConfirm: () => void redeemReward(reward.id),
                    })
                  }
                />
              </Card>
            );
          })}
        </View>

        <Display size={bp.isMobile ? 24 : 30} style={{ marginTop: 30, marginBottom: 12 }}>
          Your coupons
        </Display>
        {(loyalty?.coupons ?? []).length === 0 ? (
          <Card>
            <Body size={12.5} color={t.muted}>
              No coupons yet. Redeem points above and your code will appear here — try it at the review step of your next booking.
            </Body>
          </Card>
        ) : (
          (loyalty?.coupons ?? []).map((coupon) => (
            <Card key={coupon.code} style={{ marginBottom: 10, opacity: coupon.used ? 0.55 : 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <View>
                  <Body size={14} weight="700" color={t.ink}>
                    {coupon.label}
                  </Body>
                  <Body size={12} weight="700" color={t.primary} style={{ marginTop: 3, letterSpacing: 1 }}>
                    {coupon.code}
                  </Body>
                </View>
                <Badge label={coupon.used ? "used" : "ready to use"} tone={coupon.used ? "muted" : "success"} icon={coupon.used ? "checkmark-done-outline" : "ticket-outline"} />
              </View>
            </Card>
          ))
        )}

        <Display size={bp.isMobile ? 24 : 30} style={{ marginTop: 30, marginBottom: 12 }}>
          Points history
        </Display>
        {(loyalty?.transactions ?? []).length === 0 ? (
          <Card>
            <Body size={12.5} color={t.muted}>
              Nothing yet — complete a booking or leave feedback to earn your first demo points.
            </Body>
          </Card>
        ) : (
          <Card padded={false}>
            {(loyalty?.transactions ?? []).map((tx, index) => (
              <View
                key={tx.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  paddingHorizontal: 18,
                  paddingVertical: 13,
                  borderBottomWidth: index === (loyalty?.transactions.length ?? 0) - 1 ? 0 : 1,
                  borderBottomColor: t.border,
                }}
              >
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name={tx.type === "earn" ? "arrow-down-circle-outline" : tx.type === "bonus" ? "gift-outline" : "ticket-outline"} size={17} color={t.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Body size={12.5} weight="600" color={t.ink}>
                    {tx.label}
                  </Body>
                  <Body size={10.5} color={t.muted}>
                    {new Date(tx.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </Body>
                </View>
                <Body size={13} weight="700" color={tx.type === "redeem" ? t.danger : t.success}>
                  {tx.type === "redeem" ? `−${tx.points}` : `+${tx.points}`}
                </Body>
              </View>
            ))}
          </Card>
        )}

        <DemoNote center>
          Demo loyalty only — points, tiers and coupons are sample data stored on this device. No real membership, payment or cash value.
        </DemoNote>
      </View>
    </PageShell>
  );
}
