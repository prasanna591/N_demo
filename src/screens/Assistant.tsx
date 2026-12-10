import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { money } from "../api";
import { useNaturals } from "../context";
import { PageShell } from "../layout";
import { radius } from "../theme";
import { Badge, Body, Button, Card, Chip, DemoNote, Display, Eyebrow, Field } from "../ui";

const SUGGESTIONS = [
  "I need a haircut",
  "Facial for acne and dull skin",
  "Hair colour under ₹2000",
  "Show me bridal services",
  "A relaxing spa ritual",
  "How do I book an appointment?",
];

export function AssistantScreen() {
  const { t, bp, user, services, assistantMessages, sendAssistantMessage, openService, openAuth } = useNaturals();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    try {
      await sendAssistantMessage(text);
    } finally {
      setSending(false);
    }
  };

  return (
    <PageShell>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingTop: bp.isMobile ? 24 : 44 }}>
          <Eyebrow>AI beauty assistant · demo</Eyebrow>
          <Display size={bp.isMobile ? 34 : 46} style={{ marginTop: 8 }}>
            Your beauty concierge.
          </Display>
          <Body size={13} color={t.muted} style={{ marginTop: 8, maxWidth: 600 }}>
            Ask about haircuts, colour, skin, bridal, routines or booking help. This is a local demo recommendation engine matching your words against the sample
            catalogue on this device — no external AI service is connected and nothing is uploaded.
          </Body>

          {!user ? (
            <Card style={{ marginTop: 22 }}>
              <Display size={22}>Sign in to chat</Display>
              <Body size={12.5} color={t.muted} style={{ marginTop: 6 }}>
                The assistant remembers your conversation and uses your beauty preferences (hair type, skin type, concerns) — saved in your profile on this device.
              </Body>
              <Button title="Sign in" small style={{ marginTop: 14 }} onPress={() => openAuth("login")} icon="person-outline" />
            </Card>
          ) : (
            <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 20 }}>
                {SUGGESTIONS.map((suggestion) => (
                  <Chip key={suggestion} label={suggestion} selected={false} onPress={() => void send(suggestion)} />
                ))}
              </View>

              <View style={{ marginTop: 20, gap: 12 }}>
                {assistantMessages.length === 0 ? (
                  <Card style={{ backgroundColor: t.surfaceAlt }}>
                    <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                      <Ionicons name="sparkles-outline" size={18} color={t.primary} style={{ marginTop: 2 }} />
                      <Body size={13} color={t.inkSoft}>
                        Hello! I&apos;m the local demo assistant. Tell me what you&apos;re looking for — a haircut, colour ideas, a facial for acne, or a treatment
                        under a budget — and I&apos;ll shortlist sample services you can book right away.
                      </Body>
                    </View>
                  </Card>
                ) : (
                  assistantMessages.map((message, index) => {
                    const mine = message.role === "user";
                    const recommended = message.service_ids
                      .map((id) => services.find((s) => s.id === id))
                      .filter(Boolean) as NonNullable<typeof services[number]>[];
                    return (
                      <View key={`${message.created_at}-${index}`} style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
                        <View
                          style={{
                            maxWidth: bp.isMobile ? "88%" : "72%",
                            backgroundColor: mine ? t.primary : t.surface,
                            borderWidth: 1,
                            borderColor: mine ? t.primary : t.border,
                            borderRadius: radius.lg,
                            paddingHorizontal: 15,
                            paddingVertical: 11,
                          }}
                        >
                          <Body size={13} color={mine ? t.primaryText : t.inkSoft} style={{ lineHeight: 19 }}>
                            {message.text}
                          </Body>
                        </View>
                        {recommended.length > 0 ? (
                          <View style={{ gap: 8, marginTop: 8, width: bp.isMobile ? "88%" : "72%" }}>
                            {recommended.map((service) => (
                              <Pressable key={service.id} accessibilityRole="button" accessibilityLabel={`View ${service.name}`} onPress={() => openService(service)}>
                                <Card padded={false} style={{ paddingHorizontal: 14, paddingVertical: 11 }}>
                                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                                    <View style={{ flex: 1 }}>
                                      <Body size={13} weight="700" color={t.ink}>
                                        {service.name}
                                      </Body>
                                      <Body size={11} color={t.muted}>
                                        {service.duration_minutes} min · {money(service.price)}
                                      </Body>
                                    </View>
                                    <Badge label="View" tone="primary" icon="chevron-forward-outline" />
                                  </View>
                                </Card>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    );
                  })
                )}
                {sending ? (
                  <Body size={12} color={t.muted}>
                    Thinking locally…
                  </Body>
                ) : null}
              </View>

              <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-end", marginTop: 18 }}>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Ask the assistant"
                    value={draft}
                    onChangeText={setDraft}
                    placeholder="e.g. facial for acne-prone skin"
                    icon="chatbubble-outline"
                    onSubmitEditing={() => void send(draft)}
                    returnKeyType="send"
                    style={{ marginBottom: 0 }}
                  />
                </View>
                <Button title="Send" small onPress={() => void send(draft)} disabled={!draft.trim() || sending} icon="send-outline" />
              </View>
              <View style={{ marginTop: 12 }}>
                <Button
                  title="Simulated voice input"
                  small
                  kind="ghost"
                  icon="mic-outline"
                  disabled={sending}
                  onPress={() => void send("Show me a facial for acne-prone skin")}
                />
                <Body size={11} color={t.muted} style={{ marginTop: 4 }}>
                  Concept only: this button simulates a spoken request on-device. No microphone, speech service or AI backend is connected.
                </Body>
              </View>
            </>
          )}

          <DemoNote center>
            Local demo engine — inspections of your words happen on this device against sample data. It is not a connected AI service and its guidance is general
            information, not professional advice.
          </DemoNote>
        </View>
      </ScrollView>
    </PageShell>
  );
}
