import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, View } from "react-native";
import type { AppNotification } from "../api";
import { useNaturals } from "../context";
import { PageShell } from "../layout";
import { radius } from "../theme";
import { Badge, Body, Button, Card, DemoNote, Display, EmptyState, Eyebrow } from "../ui";

const KIND_ICON: Record<AppNotification["kind"], keyof typeof Ionicons.glyphMap> = {
  booking: "calendar-outline",
  reminder: "notifications-outline",
  promo: "pricetag-outline",
  loyalty: "gift-outline",
  membership: "ribbon-outline",
  waitlist: "hourglass-outline",
  system: "information-circle-outline",
};

export function NotificationsScreen() {
  const { t, bp, user, notifications, unreadCount, markNotificationRead, markAllNotificationsRead, openAuth, go } = useNaturals();

  if (!user) {
    return (
      <PageShell>
        <View style={{ paddingTop: bp.isMobile ? 24 : 44 }}>
          <EmptyState
            icon="notifications-outline"
            title="Sign in for your inbox"
            message="Booking confirmations, reminders and reward updates appear here inside the demo app."
            actionLabel="Sign in"
            onAction={() => openAuth("login")}
          />
        </View>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <View style={{ paddingTop: bp.isMobile ? 24 : 44 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <View>
            <Eyebrow>In-app notifications</Eyebrow>
            <Display size={bp.isMobile ? 34 : 46} style={{ marginTop: 8 }}>
              Your inbox
            </Display>
            <Body size={13} color={t.muted} style={{ marginTop: 8, maxWidth: 560 }}>
              Simulated demo messages — confirmations, reminders and loyalty updates generated on this device. Nothing arrives as a real push notification.
            </Body>
          </View>
          {unreadCount > 0 ? (
            <Button title={`Mark all read (${unreadCount})`} small kind="outline" onPress={() => void markAllNotificationsRead()} icon="checkmark-done-outline" />
          ) : null}
        </View>

        <View style={{ marginTop: 22, gap: 10 }}>
          {notifications.length === 0 ? (
            <EmptyState
              icon="notifications-off-outline"
              title="All quiet for now"
              message="Book an appointment or redeem a reward and the matching in-app message will appear here instantly."
              actionLabel="Browse services"
              onAction={() => go("Explore")}
            />
          ) : (
            notifications.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`${item.read ? "Read" : "Unread"}: ${item.title}`}
                onPress={() => void markNotificationRead(item.id)}
                style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}
              >
                <Card style={{ borderColor: item.read ? t.border : t.primaryBorder, backgroundColor: item.read ? t.surface : t.primarySoft }}>
                  <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
                    <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.surface, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: t.border }}>
                      <Ionicons name={KIND_ICON[item.kind]} size={18} color={t.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Body size={13.5} weight="700" color={t.ink}>
                          {item.title}
                        </Body>
                        {!item.read ? <Badge label="new" tone="primary" /> : null}
                      </View>
                      <Body size={12} color={t.inkSoft} style={{ marginTop: 4 }}>
                        {item.body}
                      </Body>
                      <Body size={10.5} color={t.muted} style={{ marginTop: 6 }}>
                        {new Date(item.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                      </Body>
                    </View>
                    {!item.read ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: t.primary, marginTop: 6 }} /> : null}
                  </View>
                </Card>
              </Pressable>
            ))
          )}
        </View>

        <DemoNote center>
          These are simulated in-app events for the offline demo — no push service, email or SMS is connected.
        </DemoNote>
      </View>
    </PageShell>
  );
}
