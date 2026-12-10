import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useNaturals } from "../context";
import { PageShell } from "../layout";
import { Badge, Body, Button, Card, Display, EmptyState, Eyebrow, Field } from "../ui";
import { formatReviewDate, ratingLabel, ratingStars, type Review } from "../api";

export function ReviewsScreen() {
  const {
    t,
    bp,
    user,
    token,
    salonId,
    selectedSalon,
    reviews,
    reviewSummary,
    userReview,
    reviewsLoading,
    loadReviews,
    addReview,
    updateReview,
    deleteReview,
    ask,
    staffBySalon,
    submitFeedback,
    myFeedback,
    polls,
    votePoll,
    busy,
  } = useNaturals();

  const [fbRating, setFbRating] = useState<number | null>(null);
  const [fbStylistRating, setFbStylistRating] = useState<number | null>(null);
  const [fbStylistId, setFbStylistId] = useState<number | null>(null);
  const [fbComment, setFbComment] = useState("");
  const [fbSuggestion, setFbSuggestion] = useState("");
  const [fbError, setFbError] = useState("");

  const [draftRating, setDraftRating] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftComment, setDraftComment] = useState("");
  const [reviewError, setReviewLocalError] = useState("");

  useEffect(() => {
    if (salonId) void loadReviews(salonId);
  }, [salonId, loadReviews]);

  const stars = useMemo(() => ratingStars(reviewSummary?.average_rating ?? null), [
    reviewSummary?.average_rating,
  ]);

  const canReview = Boolean(user && token && salonId);
  const alreadyReviewed = Boolean(userReview);

  const submitReview = useCallback(async () => {
    if (!canReview) return;
    if (!draftRating) {
      setReviewLocalError("Choose a rating between 1 and 5 stars.");
      return;
    }
    setReviewLocalError("");
    try {
      await addReview({
        salon_id: salonId!,
        rating: draftRating,
        title: draftTitle.trim() || null,
        comment: draftComment.trim() || null,
      });
      setDraftRating(null);
      setDraftTitle("");
      setDraftComment("");
    } catch {
      /* addReview reports errors through the shared error state. */
    }
  }, [canReview, salonId, draftRating, draftTitle, draftComment, addReview]);

  const updateMyReview = useCallback(async () => {
    if (!userReview || !draftRating) return;
    setReviewLocalError("");
    try {
      await updateReview(userReview.id, {
        rating: draftRating,
        title: draftTitle.trim() || null,
        comment: draftComment.trim() || null,
      });
      setDraftRating(null);
      setDraftTitle("");
      setDraftComment("");
    } catch {
      /* updateReview reports errors through the shared error state. */
    }
  }, [userReview, draftRating, draftTitle, draftComment, updateReview]);

  const removeMyReview = useCallback(async () => {
    if (!userReview) return;
    ask({
      title: "Remove your review?",
      message: "Your rating and comment for this branch will be deleted. This cannot be undone.",
      confirmLabel: "Remove review",
      cancelLabel: "Keep it",
      destructive: true,
      onConfirm: () => {
        void (async () => {
          try {
            await deleteReview(userReview.id);
            setDraftRating(null);
            setDraftTitle("");
            setDraftComment("");
          } catch {
            /* deleteReview reports errors through the shared error state. */
          }
        })();
      },
    });
  }, [userReview, deleteReview, ask]);

  return (
    <PageShell>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: bp.isMobile ? 24 : 0 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ paddingTop: bp.isMobile ? 20 : 40 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 10 }}>
            <View>
              <Eyebrow>Reviews &amp; ratings</Eyebrow>
              <Display size={bp.isMobile ? 30 : 40} style={{ marginTop: 2 }}>
                {selectedSalon ? selectedSalon.name : "Reviews"}
              </Display>
              <Body size={12} color={t.muted} style={{ marginTop: 6, maxWidth: 620 }}>
                Share your experience after a visit. Each customer can leave one review per branch, and ratings help
                others choose the right salon.
              </Body>
            </View>
            {canReview ? (
              <Button
                title={alreadyReviewed ? "Update your review" : "Add your review"}
                small
                onPress={() => {
                  if (alreadyReviewed && userReview) {
                    setDraftRating(userReview.rating);
                    setDraftTitle(userReview.title ?? "");
                    setDraftComment(userReview.comment ?? "");
                  } else {
                    setDraftRating(null);
                    setDraftTitle("");
                    setDraftComment("");
                  }
                }}
                icon="create-outline"
              />
            ) : null}
          </View>

          {/* Rating summary for the selected branch */}
          <Card style={{ marginTop: 16 }}>
            <View style={{ padding: 18, flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <View>
                {stars ? (
                  <View style={{ flexDirection: "row", gap: 4, marginBottom: 4 }}>
                    {[...Array(stars.filled)].map((_, index) => (
                      <Body key={index} size={32} color="#F5A623">
                        ★
                      </Body>
                    ))}
                    {[...Array(stars.empty)].map((_, index) => (
                      <Body key={index} size={32} color={t.border}>
                        ☆
                      </Body>
                    ))}
                  </View>
                ) : (
                  <Body size={32} color={t.muted}>☆☆☆☆☆</Body>
                )}
                <Body size={15} weight="700" color={t.ink} style={{ marginTop: 4 }}>
                  {reviewSummary?.average_rating == null ? "No reviews yet" : reviewSummary.average_rating.toFixed(1)}
                </Body>
              </View>
              <View>
                <Badge
                  label={ratingLabel(reviewSummary?.average_rating ?? null, reviewSummary?.review_count ?? 0)}
                  tone="primary"
                  icon="star-outline"
                />
                {reviewSummary?.review_count ? (
                  <Body size={11.5} color={t.muted} style={{ marginTop: 4 }}>
                    Based on {reviewSummary.review_count} customer review
                    {reviewSummary.review_count === 1 ? "" : "s"}
                  </Body>
                ) : null}
              </View>
            </View>
          </Card>

          {/* Add / edit review form */}
          {canReview && (
            <Card style={{ marginTop: 16 }}>
              <View style={{ padding: 18, gap: 14 }}>
                <Eyebrow>{alreadyReviewed ? "Update your review" : "Leave a review"}</Eyebrow>
                <Body size={12.5} color={t.muted} style={{ marginBottom: 6 }}>
                  How would you rate your visit to {selectedSalon?.name ?? "this branch"}?
                </Body>
                <View style={{ flexDirection: "row", gap: 8, justifyContent: "center", marginBottom: 10 }}>
                  {[1, 2, 3, 4, 5].map((index) => (
                    <PressableStar
                      key={index}
                      index={index}
                      active={draftRating != null && index <= draftRating}
                      onPress={() => setDraftRating(index)}
                      color={t.primary}
                    />
                  ))}
                </View>
                <Field
                  label="Title (optional)"
                  icon="create-outline"
                  value={draftTitle}
                  onChangeText={setDraftTitle}
                  placeholder="What stood out most?"
                  style={{ flex: 1 }}
                />
                <Field
                  label="Comment"
                  icon="chatbubbles-outline"
                  value={draftComment}
                  onChangeText={setDraftComment}
                  placeholder="Share what you liked and how it can improve."
                  multiline
                  style={{ flex: 1 }}
                />
                {reviewError ? <Body size={10.5} color={t.danger} style={{ marginTop: -4 }}>{reviewError}</Body> : null}
                <Button
                  title={alreadyReviewed ? "Save changes" : "Post review"}
                  full
                  onPress={alreadyReviewed ? updateMyReview : submitReview}
                  disabled={!draftRating}
                  icon="send-outline"
                />
                {alreadyReviewed ? (
                  <Button title="Remove your review" small kind="danger" onPress={removeMyReview} icon="trash-outline" />
                ) : null}
              </View>
            </Card>
          )}

          {/* Detailed feedback: stylist rating, suggestions, polls */}
          {canReview ? (
            <Card style={{ marginTop: 18 }}>
              <View style={{ padding: 18, gap: 12 }}>
                <Eyebrow>Detailed feedback</Eyebrow>
                <Body size={12.5} color={t.muted}>
                  Rate the service and your stylist separately, and tell us what to improve. Feedback earns 25 demo points and is saved in your profile history.
                </Body>
                <Body size={11.5} weight="700" color={t.inkSoft}>
                  Service rating
                </Body>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[1, 2, 3, 4, 5].map((index) => (
                    <PressableStar key={index} index={index} active={fbRating != null && index <= fbRating} onPress={() => setFbRating(index)} color={t.primary} />
                  ))}
                </View>
                <Body size={11.5} weight="700" color={t.inkSoft}>
                  Stylist
                </Body>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {(staffBySalon[salonId ?? 0] ?? []).map((stylist) => (
                    <Pressable
                      key={stylist.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: fbStylistId === stylist.id }}
                      onPress={() => setFbStylistId(fbStylistId === stylist.id ? null : stylist.id)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: fbStylistId === stylist.id ? t.primary : t.border,
                        backgroundColor: fbStylistId === stylist.id ? t.primarySoft : t.surface,
                        minHeight: 36,
                        justifyContent: "center",
                      }}
                    >
                      <Body size={11.5} weight="600" color={fbStylistId === stylist.id ? t.primary : t.inkSoft}>
                        {stylist.name}
                      </Body>
                    </Pressable>
                  ))}
                </View>
                <Body size={11.5} weight="700" color={t.inkSoft}>
                  Stylist rating
                </Body>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[1, 2, 3, 4, 5].map((index) => (
                    <PressableStar key={index} index={index} active={fbStylistRating != null && index <= fbStylistRating} onPress={() => setFbStylistRating(index)} color={t.primary} />
                  ))}
                </View>
                <Field label="Your feedback" icon="chatbubbles-outline" value={fbComment} onChangeText={setFbComment} placeholder="What happened during your visit?" multiline />
                <Field label="Suggestion for us" icon="bulb-outline" value={fbSuggestion} onChangeText={setFbSuggestion} placeholder="A service, timing or ritual you would love…" multiline />
                {fbError ? <Body size={11} color={t.danger}>{fbError}</Body> : null}
                <Button
                  title="Send feedback"
                  full
                  loading={busy}
                  disabled={busy || !fbRating}
                  icon="send-outline"
                  onPress={async () => {
                    if (!fbRating) { setFbError("Choose a service rating first."); return; }
                    setFbError("");
                    const ok = await submitFeedback({
                      salon_id: salonId!,
                      stylist_id: fbStylistId,
                      rating: fbRating,
                      stylist_rating: fbStylistRating,
                      comment: fbComment.trim() || null,
                      suggestion: fbSuggestion.trim() || null,
                    });
                    if (ok) {
                      setFbRating(null);
                      setFbStylistRating(null);
                      setFbStylistId(null);
                      setFbComment("");
                      setFbSuggestion("");
                    }
                  }}
                />
                {myFeedback.length > 0 ? (
                  <View style={{ marginTop: 6 }}>
                    <Body size={11.5} weight="700" color={t.inkSoft} style={{ marginBottom: 6 }}>
                      Your feedback history
                    </Body>
                    {myFeedback.slice(0, 3).map((entry) => (
                      <Body key={entry.id} size={12} color={t.inkSoft} style={{ paddingVertical: 2 }}>
                        {"★".repeat(entry.rating)}
                        {entry.stylist_rating ? ` · stylist ${"★".repeat(entry.stylist_rating)}` : ""}
                        {entry.comment ? ` — ${entry.comment}` : entry.suggestion ? ` — “${entry.suggestion}”` : ""}
                      </Body>
                    ))}
                  </View>
                ) : null}
              </View>
            </Card>
          ) : null}

          {polls.length > 0 ? (
            <View style={{ marginTop: 18 }}>
              <Eyebrow>Have your say</Eyebrow>
              {polls.map((poll) => {
                const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
                return (
                  <Card key={poll.id} style={{ marginTop: 10 }}>
                    <Body size={13.5} weight="700" color={t.ink}>
                      {poll.question}
                    </Body>
                    <View style={{ gap: 9, marginTop: 12 }}>
                      {poll.options.map((option) => {
                        const pct = total ? Math.round((option.votes / total) * 100) : 0;
                        const mine = poll.my_vote === option.id;
                        return (
                          <Pressable
                            key={option.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: mine }}
                            disabled={!canReview}
                            onPress={() => void votePoll(poll.id, option.id)}
                            style={{
                              borderWidth: 1,
                              borderColor: mine ? t.primary : t.border,
                              backgroundColor: mine ? t.primarySoft : t.surface,
                              borderRadius: 12,
                              padding: 12,
                              minHeight: 44,
                              justifyContent: "center",
                            }}
                          >
                            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                              <Body size={12.5} weight={mine ? "700" : "500"} color={mine ? t.primary : t.inkSoft}>
                                {option.label}
                                {mine ? " · your vote" : ""}
                              </Body>
                              <Body size={12} weight="700" color={t.muted}>
                                {pct}%
                              </Body>
                            </View>
                            <View style={{ height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt, marginTop: 8, overflow: "hidden" }}>
                              <View style={{ height: "100%", width: `${pct}%`, backgroundColor: t.primary }} />
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Body size={11} color={t.muted} style={{ marginTop: 10 }}>
                      {total.toLocaleString("en-IN")} sample votes · stored locally, tap to change your vote.
                    </Body>
                  </Card>
                );
              })}
            </View>
          ) : null}

          {/* Existing reviews */}
          <View style={{ marginTop: 18 }}>
            <Eyebrow>Customer reviews</Eyebrow>
            {reviewsLoading ? (
              <View style={{ padding: 26, alignItems: "center" }}>
                <Body size={12} color={t.muted}>Loading reviews…</Body>
              </View>
            ) : reviews.length === 0 ? (
              <EmptyState
                icon="chatbubbles-outline"
                title="No reviews yet"
                message={canReview ? "Be the first to review this branch." : "Sign in to leave a review."}
              />
            ) : (
              reviews.map((review) => (
                <ReviewRow key={review.id} review={review} />
              ))
            )}
          </View>
        </View>
      </ScrollView>
    </PageShell>
  );
}

function PressableStar({
  index,
  active,
  onPress,
  color,
}: {
  index: number;
  active: boolean;
  onPress: () => void;
  color: string;
}) {
  const { t } = useNaturals();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Rate ${index} stars`}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: "center" }}
    >
      <Body size={26} color={active ? color : t.muted}>
        ★
      </Body>
    </Pressable>
  );
}

function ReviewRow({ review }: { review: Review }) {
  const { t } = useNaturals();
  const stars = ratingStars(review.rating);
  return (
    <Card style={{ marginBottom: 10, overflow: "hidden" }}>
      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Body size={12.5} weight="700" color={t.ink} numberOfLines={1}>
              {review.customer_name ?? "A customer"}
            </Body>
            <Body size={11} color={t.muted} style={{ marginTop: 1 }}>
              {formatReviewDate(review.created_at)}
            </Body>
          </View>
          <Badge
            label={ratingLabel(review.rating, 1)}
            tone="primary"
            icon="star-outline"
          />
        </View>
        {stars ? (
          <View style={{ flexDirection: "row", gap: 3 }}>
            {[...Array(stars.filled)].map((_, index) => (
              <Body key={index} size={16} color="#F5A623">
                ★
              </Body>
            ))}
            {[...Array(stars.empty)].map((_, index) => (
              <Body key={index} size={16} color={t.border}>
                ☆
              </Body>
            ))}
          </View>
        ) : null}
        {review.title ? (
          <Body size={12} weight="600" color={t.inkSoft} style={{ marginTop: 5 }}>
            {review.title}
          </Body>
        ) : null}
        {review.comment ? (
          <Body size={12.5} color={t.ink} style={{ marginTop: 4, lineHeight: 20 }}>
            {review.comment}
          </Body>
        ) : null}
      </View>
    </Card>
  );
}
