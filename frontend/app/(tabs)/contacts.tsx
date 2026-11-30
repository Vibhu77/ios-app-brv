import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View, Pressable, RefreshControl, TextInput, ActivityIndicator, FlatList } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomTabBarHeight } from "expo-router/js-tabs";
import { useRouter } from "expo-router";
import { Ionicons, Feather } from "@expo/vector-icons";
import { colors, spacing, radius, font, fonts } from "@/src/theme";
import { Avatar, StateView, Skeleton, EmptyState } from "@/src/components/common";
import { useBrevo } from "@/src/context/BrevoContext";
import { brevo, Contact } from "@/src/lib/brevo";
import { cache, cacheKeys } from "@/src/lib/cache";
import { useFocusRefetch } from "@/src/hooks/use-focus-refetch";
import { usePrefs } from "@/src/hooks/use-prefs";
import { nf } from "@/src/lib/format";

function contactName(c: Contact) {
  const a = c.attributes || {};
  const full = [a.FIRSTNAME, a.LASTNAME].filter(Boolean).join(" ").trim();
  return full || a.NAME || "";
}

type ContactsCache = { list: Contact[]; total: number | null; hasMore: boolean };

export default function ContactsScreen() {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const router = useRouter();
  const { token, isConnected } = useBrevo();
  const { pageSize } = usePrefs();
  const cached = cache.get<ContactsCache>(cacheKeys.contacts);
  const [contacts, setContacts] = useState<Contact[]>(cached?.list || []);
  const [total, setTotal] = useState<number | null>(cached?.total ?? null);
  const [loading, setLoading] = useState(!cached);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(cached?.hasMore ?? true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [query, setQuery] = useState("");

  // Stale-while-revalidate: paint cached contacts instantly, refetch page 0 in
  // the background. Only show the skeleton when there's nothing cached.
  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const res = await brevo.listContacts(token, 0, pageSize);
      const deleted = new Set(cache.get<(string | number)[]>(cacheKeys.contactsDeleted) || []);
      const list = (res?.contacts || []).filter((c: Contact) => !deleted.has(c.id));
      const nextTotal = res?.count ?? null;
      const more = (res?.contacts || []).length >= pageSize;
      setContacts(list);
      setTotal(nextTotal);
      setHasMore(more);
      cache.set<ContactsCache>(cacheKeys.contacts, { list, total: nextTotal, hasMore: more });
    } catch (e: any) {
      if (!cache.get<ContactsCache>(cacheKeys.contacts)) setError(e?.message || "Failed to load contacts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token, pageSize]);

  // Append the next page as the user nears the bottom. Stops at end-of-data
  // (a page shorter than PAGE_SIZE). Disabled while searching to keep the
  // filtered list stable.
  const loadMore = useCallback(async () => {
    if (!token || loadingMore || !hasMore || query.trim()) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const res = await brevo.listContacts(token, contacts.length, pageSize);
      const list = res?.contacts || [];
      const more = list.length >= pageSize;
      const nextTotal = res?.count ?? total;
      const deleted = new Set(cache.get<(string | number)[]>(cacheKeys.contactsDeleted) || []);
      const merged = (() => {
        const seen = new Set(contacts.map((c) => c.id));
        return [...contacts, ...list.filter((c: Contact) => !seen.has(c.id) && !deleted.has(c.id))];
      })();
      setContacts(merged);
      setTotal(nextTotal);
      setHasMore(more);
      cache.set<ContactsCache>(cacheKeys.contacts, { list: merged, total: nextTotal, hasMore: more });
    } catch {
      // Keep the contacts already loaded (and their count) and let the user
      // retry the failed page from the list footer.
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }, [token, loadingMore, hasMore, query, contacts, total, pageSize]);

  useFocusRefetch(load);

  // --- Search (search-as-you-type) ---
  // The public API has no fuzzy contact search, so we combine two sources:
  //  1) INSTANT (from 1 char): contains-match over contacts already loaded.
  //  2) BREVO (debounced 400ms, from 2 chars): exact lookup — full email,
  //     full phone, or exact first/last name via /brevo/contacts-search.
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const [brevoResults, setBrevoResults] = useState<Contact[]>([]);
  const [brevoLoading, setBrevoLoading] = useState(false);
  const [brevoError, setBrevoError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const reqIdRef = React.useRef(0);

  const deletedSet = () => new Set(cache.get<(string | number)[]>(cacheKeys.contactsDeleted) || []);

  const q = query.trim();
  const searching = q.length > 0;

  // Instant contains-match over loaded contacts (name / email / phone digits).
  const instant = React.useMemo<Contact[]>(() => {
    if (!searching) return [];
    const ql = q.toLowerCase();
    const qDigits = q.replace(/\D/g, "");
    const deleted = deletedSet();
    return contacts.filter((c) => {
      if (deleted.has(c.id)) return false;
      const a = c.attributes || {};
      const first = String(a.FIRSTNAME || "").toLowerCase();
      const last = String(a.LASTNAME || "").toLowerCase();
      const full = `${first} ${last}`.trim();
      const email = String(c.email || "").toLowerCase();
      if (first.includes(ql) || last.includes(ql) || full.includes(ql) || email.includes(ql)) return true;
      if (qDigits.length > 0) {
        const phones = [a.SMS, a.WHATSAPP, a.LANDLINE_NUMBER].map((v) => String(v || "").replace(/\D/g, ""));
        if (phones.some((p) => p && p.includes(qDigits))) return true;
      }
      return false;
    });
  }, [searching, q, contacts]);

  // Debounced Brevo lookup. A bumped request id discards responses for text
  // that has since changed. Not-found (400/404) clears results quietly; a real
  // failure keeps the loaded matches and flips brevoError (retry line shown).
  useEffect(() => {
    const digits = q.replace(/\D/g, "");
    const isEmail = q.includes("@") && EMAIL_RE.test(q);
    const isPhone = !q.includes("@") && digits.length >= 7;
    // Names hit Brevo only from 3 chars (instant local matching starts at 1).
    const isName = !q.includes("@") && digits.length < 7 && q.length >= 3;

    if (!isEmail && !isPhone && !isName) {
      setBrevoResults([]);
      setBrevoLoading(false);
      setBrevoError(false);
      return;
    }
    const myId = ++reqIdRef.current;
    setBrevoLoading(true);
    setBrevoError(false);
    const t = setTimeout(async () => {
      try {
        let results: Contact[] = [];
        if (isEmail) {
          const c = await brevo.getContact(token, q);
          results = c ? [c] : [];
        } else if (isPhone) {
          // Send the international form, keeping the "+" the user typed
          // (strip only spaces/dashes). If "+…" 404s, retry once without "+".
          const phone = q.replace(/[\s-]/g, "");
          try {
            const c = await brevo.getContact(token, phone, "phone_id");
            results = c ? [c] : [];
          } catch (e: any) {
            const st = e?.upstreamStatus || e?.status;
            if (st === 404 && phone.startsWith("+")) {
              const c = await brevo.getContact(token, phone.replace(/^\+/, ""), "phone_id");
              results = c ? [c] : [];
            } else {
              throw e;
            }
          }
        } else {
          const res = await brevo.searchContactsByName(token, q);
          results = res?.contacts || [];
        }
        if (reqIdRef.current === myId) setBrevoResults(results);
      } catch (e: any) {
        if (reqIdRef.current !== myId) return;
        const st = e?.upstreamStatus || e?.status;
        setBrevoResults([]);
        // 400/404 = genuinely no match; anything else = a failed lookup.
        setBrevoError(!(st === 404 || st === 400));
      } finally {
        if (reqIdRef.current === myId) setBrevoLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
    // EMAIL_RE is a stable literal; token/q/retryTick drive the lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, token, retryTick]);

  // List rows: when searching, two labelled sections; otherwise plain contacts.
  // One merged, flat list: loaded matches first, then Brevo matches appended
  // at the END (deduped), so a row the user is about to tap never shifts up.
  // A single count header sits above the results; the spinner stays in that
  // header row while the Brevo lookup is still running.
  type Row =
    | { kind: "header"; label: string; loading?: boolean }
    | { kind: "contact"; contact: Contact }
    | { kind: "retry" };
  const rows = React.useMemo<Row[]>(() => {
    if (!searching) return contacts.map((c) => ({ kind: "contact", contact: c }));
    const deleted = deletedSet();
    const instantIds = new Set(instant.map((c) => c.id));
    const brevoDeduped = brevoResults.filter((c) => !instantIds.has(c.id) && !deleted.has(c.id));
    const merged = [...instant, ...brevoDeduped];
    // Empty state only when everything is done with 0 results AND no error.
    if (merged.length === 0 && !brevoLoading && !brevoError) return [];
    const out: Row[] = [];
    if (merged.length > 0 || brevoLoading) {
      const n = merged.length;
      const label = n === 0 && brevoLoading ? "Searching…" : `${n} result${n === 1 ? "" : "s"}`;
      out.push({ kind: "header", label, loading: brevoLoading });
    }
    merged.forEach((c) => out.push({ kind: "contact", contact: c }));
    // Failed Brevo lookup -> keep loaded matches + show a small retry line.
    if (brevoError && !brevoLoading) out.push({ kind: "retry" });
    return out;
  }, [searching, contacts, instant, brevoResults, brevoLoading, brevoError]);

  const searchBox = (
    <View style={styles.searchBox}>
      <Feather name="search" size={18} color={colors.onSurfaceSecondary} />
      <TextInput
        testID="contacts-search-input"
        style={styles.searchInput}
        placeholder="Search name, email or phone"
        placeholderTextColor={colors.onSurfaceTertiary}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="default"
        returnKeyType="search"
      />
      {query.length > 0 ? (
        <Pressable onPress={() => setQuery("")} hitSlop={10} testID="contacts-search-clear">
          <Ionicons name="close-circle" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>
      ) : null}
    </View>
  );

  // Fixed header: title + round add button, count underneath, then search.
  const header = (
    <View style={[styles.headerBlock, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.titleRow}>
        <Text style={styles.title} accessibilityRole="header">
          Contacts
        </Text>
        {isConnected ? (
          <Pressable
            testID="add-contact-button"
            onPress={() => router.push("/contact/form")}
            style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.85 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel="Add contact"
          >
            <Feather name="plus" size={22} color={colors.onBrandPrimary} />
          </Pressable>
        ) : null}
      </View>
      {!loading && !error ? (
        <Text style={styles.count} testID="contacts-count">{`${nf(total ?? contacts.length)} contacts`}</Text>
      ) : null}
      {searchBox}
    </View>
  );

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === "header") {
      return (
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>{item.label}</Text>
          {item.loading ? <ActivityIndicator size="small" color={colors.brandPrimary} /> : null}
        </View>
      );
    }
    if (item.kind === "retry") {
      return (
        <Pressable
          style={styles.searchRetry}
          onPress={() => setRetryTick((n) => n + 1)}
          testID="contacts-search-retry"
        >
          <Ionicons name="warning-outline" size={16} color={colors.error} />
          <Text style={styles.footerRetryText}>Couldn&apos;t search all contacts. Tap to retry.</Text>
        </Pressable>
      );
    }
    const c = item.contact;
    const name = contactName(c);
    const a = c.attributes || {};
    const phone = String(a.SMS || a.WHATSAPP || a.LANDLINE_NUMBER || "");
    // First line: name > email > phone
    const firstLine = name || c.email || phone || "No contact";
    // Second line: email only when it's not already the first line
    const secondLine = c.email && c.email !== firstLine ? c.email : null;
    // Channel tags; the unsubscribe tag always sits on its own line below.
    const hasTags = !!(c.email || a.SMS || a.WHATSAPP || a.LANDLINE_NUMBER);
    const unsubscribed = !!(c.emailBlacklisted || c.smsBlacklisted);
    return (
      <Pressable
        testID={`contact-row-${c.id}`}
        onPress={() => router.push(`/contact/${c.id}`)}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.surfaceSecondary : colors.surface }]}
      >
        <Avatar label={name || c.email || phone || "?"} />
        <View style={styles.rowText}>
          <Text style={styles.rowName} numberOfLines={1}>
            {firstLine}
          </Text>
          {secondLine ? (
            <Text style={styles.rowEmail} numberOfLines={1}>
              {secondLine}
            </Text>
          ) : null}
          {hasTags ? (
            <View style={styles.tags}>
              {c.email ? <ChannelTag label="Email" /> : null}
              {a.SMS ? <ChannelTag label="SMS" /> : null}
              {a.WHATSAPP ? <ChannelTag label="WhatsApp" /> : null}
              {a.LANDLINE_NUMBER ? <ChannelTag label="Landline" /> : null}
            </View>
          ) : null}
          {unsubscribed ? (
            <View style={styles.unsubRow}>
              <ChannelTag label="Unsubscribed" variant="unsub" />
            </View>
          ) : null}
        </View>
        <Feather name="chevron-right" size={20} color={colors.onSurfaceSecondary} />
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      {header}
      {loading ? (
        <View style={{ flex: 1, paddingHorizontal: spacing.lg }}>
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <View key={i} style={styles.skRow}>
              <Skeleton style={{ width: 44, height: 44, borderRadius: 22 }} />
              <View style={{ flex: 1, gap: 8 }}>
                <Skeleton style={{ height: 14, width: "70%" }} />
                <Skeleton style={{ height: 12, width: "40%" }} />
              </View>
            </View>
          ))}
        </View>
      ) : error ? (
        <View style={{ flex: 1, paddingHorizontal: spacing.lg }}>
          <StateView
            icon="cloud-offline-outline"
            title="Couldn't load contacts"
            message={error}
            actionLabel="Retry"
            onAction={load}
            testID="contacts-error"
          />
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          testID="contacts-list"
          data={rows}
          keyExtractor={(r: Row) =>
            r.kind === "header" ? `h:${r.label}` : r.kind === "retry" ? "retry" : `c:${r.contact.id}`
          }
          renderItem={renderRow}
          onEndReached={() => {
            if (!loadMoreError) loadMore();
          }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            searching ? undefined : loadMoreError ? (
              <Pressable style={styles.footerRetry} onPress={loadMore} testID="contacts-loadmore-retry">
                <Ionicons name="warning-outline" size={16} color={colors.error} />
                <Text style={styles.footerRetryText}>{"Couldn't load more contacts — Retry"}</Text>
              </Pressable>
            ) : loadingMore ? (
              <View style={styles.footer}>
                <ActivityIndicator color={colors.brandPrimary} />
              </View>
            ) : undefined
          }
          ItemSeparatorComponent={({ leadingItem }: any) =>
            leadingItem?.kind === "contact" ? <View style={styles.separator} /> : null
          }
          ListEmptyComponent={
            searching ? (
              <EmptyState
                illustration="noResults"
                title="We couldn't find what you're looking for."
                description="Try different keyword"
                actionLabel="Clear keyword"
                onAction={() => setQuery("")}
                testID="contacts-empty"
              />
            ) : (
              <EmptyState
                title="No contacts yet"
                description="Add your first contact to get started."
                actionLabel="Add Contact"
                onAction={() => router.push("/contact/form")}
                testID="contacts-empty"
              />
            )
          }
          contentContainerStyle={{
            paddingTop: spacing.xs,
            paddingBottom: tabBarHeight + spacing.lg,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load();
              }}
            />
          }
        />
      )}

    </View>
  );
}

// ---------- Small channel / unsub pill tag ----------
function ChannelTag({ label, variant = "neutral" }: { label: string; variant?: "neutral" | "unsub" }) {
  const isUnsub = variant === "unsub";
  return (
    <View style={[tagStyles.tag, isUnsub && tagStyles.unsubTag]}>
      {isUnsub ? <View style={tagStyles.unsubDot} /> : null}
      <Text style={[tagStyles.tagText, isUnsub && tagStyles.unsubText]}>{label}</Text>
    </View>
  );
}
const tagStyles = StyleSheet.create({
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 24,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: colors.chipBg,
  },
  unsubTag: { backgroundColor: colors.unsubBg },
  unsubDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.unsubText },
  tagText: { fontSize: 12, fontFamily: fonts.semibold, color: colors.chipText },
  unsubText: { color: colors.unsubText },
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  headerBlock: { paddingHorizontal: 16, paddingBottom: spacing.md, backgroundColor: colors.surface },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 32, fontFamily: fonts.bold, color: colors.onSurface, letterSpacing: -0.64 },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  count: { fontSize: 14, color: colors.onSurfaceSecondary, marginTop: 2 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    height: 44,
    marginTop: spacing.md,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.onSurface, paddingVertical: 0 },
  // Contact card
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    marginHorizontal: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.lg,
  },
  rowText: { flex: 1 },
  rowName: { fontSize: 17, fontFamily: fonts.semibold, color: colors.onSurface },
  rowEmail: { fontSize: 15, color: colors.onSurfaceSecondary, marginTop: 2 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10 },
  // Unsubscribed always starts on its own line under the channel tags.
  unsubRow: { flexDirection: "row", marginTop: 8 },
  separator: { height: 12 },
  skRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  footer: { paddingVertical: spacing.lg, alignItems: "center" },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: colors.surface,
  },
  sectionLabel: {
    fontSize: font.sm,
    fontWeight: "700",
    color: colors.onSurfaceTertiary,
  },
  footerRetry: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  footerRetryText: { fontSize: font.base, color: colors.error, fontWeight: "600" },
  searchRetry: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  hintWrap: { paddingTop: spacing.xxl, paddingHorizontal: spacing.xl, alignItems: "center" },
  hint: { fontSize: font.base, color: colors.onSurfaceTertiary, textAlign: "center" },
});
