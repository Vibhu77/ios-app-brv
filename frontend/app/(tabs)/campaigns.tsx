import React, { useCallback, useMemo, useState } from "react";
import { StyleSheet, Text, View, Pressable, RefreshControl, TextInput, Modal, FlatList } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomTabBarHeight } from "expo-router/js-tabs";
import { useRouter } from "expo-router";
import { Ionicons, Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { colors, spacing, radius, font, fonts } from "@/src/theme";
import { StateView, Skeleton, Card, StatusBadge, EmptyState } from "@/src/components/common";
import { useBrevo } from "@/src/context/BrevoContext";
import { brevo, Campaign } from "@/src/lib/brevo";
import { cache, cacheKeys } from "@/src/lib/cache";
import { useFocusRefetch } from "@/src/hooks/use-focus-refetch";
import { usePrefs } from "@/src/hooks/use-prefs";
import { nf, pct2, rate01, fmtDateTime } from "@/src/lib/format";

const BAR_GREEN = "#0B9A6F"; // Naos positive fill

// Returns the muted sub-line shown on each campaign card:
//   "#id • Sent on <date>"        (sentDate exists)
//   "#id • Scheduled for <date>"  (scheduledAt exists)
//   "#id • Updated on <date>"     (suspended/canceled: modifiedAt)
//   "#id • Created on <date>"     (otherwise)
function campaignMetaLine(c: Campaign): string {
  if (c.sentDate) return `Sent on ${fmtDateTime(c.sentDate)}`;
  if (c.scheduledAt) return `Scheduled for ${fmtDateTime(c.scheduledAt)}`;
  const st = (c.status || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (st === "suspended" || st === "cancelled" || st === "cancelling" || st === "canceled") {
    return `Updated on ${fmtDateTime(c.modifiedAt)}`;
  }
  return `Created on ${fmtDateTime(c.createdAt)}`;
}
// Status selector — labels and order match Brevo web. `match` holds raw Brevo API
// status values (case-insensitive); null = All.
type StatusOpt = { key: string; label: string; match: string[] | null };
const STATUS_OPTS: StatusOpt[] = [
  { key: "all", label: "View all", match: null },
  { key: "draft", label: "Draft", match: ["draft"] },
  { key: "sent", label: "Sent", match: ["sent"] },
  { key: "queued", label: "Scheduled", match: ["queued"] },
  { key: "inProcess", label: "Running", match: ["inProcess"] },
  { key: "suspended", label: "Suspended", match: ["suspended"] },
  { key: "archive", label: "Archived", match: ["archive"] },
  { key: "rejected", label: "Rejected", match: ["rejected"] },
  { key: "cancelled", label: "Canceled", match: ["cancelled", "cancelling"] },
];

// Client-side sort options (no new API calls).
type SortKey = "newest" | "oldest" | "name" | "open";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
  { key: "name", label: "Name A–Z" },
  { key: "open", label: "Highest open rate" },
];

export default function CampaignsScreen() {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const router = useRouter();
  const { token } = useBrevo();
  const { pageSize } = usePrefs();
  const [campaigns, setCampaigns] = useState<Campaign[]>(() => cache.get<Campaign[]>(cacheKeys.campaigns) || []);
  const [loading, setLoading] = useState(!cache.get<Campaign[]>(cacheKeys.campaigns));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusKey, setStatusKey] = useState<string>("all");
  const [statusOpen, setStatusOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>("newest");
  const [sortOpen, setSortOpen] = useState(false);

  // Stale-while-revalidate: cached data paints instantly; we always refetch in
  // the background and only show the full skeleton when there's nothing cached.
  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const res = await brevo.listCampaigns(token, pageSize);
      const list = res?.campaigns || [];
      setCampaigns(list);
      cache.set(cacheKeys.campaigns, list);
    } catch (e: any) {
      if (!cache.get<Campaign[]>(cacheKeys.campaigns)) setError(e?.message || "Failed to load campaigns");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token, pageSize]);

  useFocusRefetch(load);

  // --- Account summary (from the full list, not the filtered view) ---
  const sentCampaigns = campaigns.filter((c) => (c.statistics?.globalStats?.sent || 0) > 0);
  const totalSent = sentCampaigns.reduce((a, c) => a + (c.statistics?.globalStats?.sent || 0), 0);
  const totalDelivered = sentCampaigns.reduce((a, c) => a + (c.statistics?.globalStats?.delivered || 0), 0);
  const totalViews = sentCampaigns.reduce((a, c) => a + (c.statistics?.globalStats?.uniqueViews || 0), 0);
  const totalClicks = sentCampaigns.reduce((a, c) => a + (c.statistics?.globalStats?.uniqueClicks || 0), 0);

  // --- Status counts, computed client-side (case-insensitive) from the loaded
  // list. No per-status API calls. Includes 0 for unmatched statuses. ---
  const statusCount = useCallback(
    (o: StatusOpt) => {
      if (!o.match) return campaigns.length;
      const set = new Set(o.match.map((m) => m.toLowerCase()));
      return campaigns.filter((c) => set.has((c.status || "").toLowerCase())).length;
    },
    [campaigns]
  );

  const selectedStatus = STATUS_OPTS.find((o) => o.key === statusKey) || STATUS_OPTS[0];

  // --- Visible list = status chip + search (name/subject/ID) + sort ---
  // All client-side over the already-loaded list; no new API calls. The
  // summary card above is intentionally computed from the full `campaigns`
  // list, so searching/sorting never changes its numbers.
  const visibleCampaigns = useMemo(() => {
    const rawQ = query.trim().toLowerCase();
    const isHash = rawQ.startsWith("#");
    const q = isHash ? rawQ.slice(1) : rawQ;
    const statusSet = selectedStatus.match
      ? new Set(selectedStatus.match.map((m) => m.toLowerCase()))
      : null;
    const filtered = campaigns.filter((c) => {
      if (statusSet && !statusSet.has((c.status || "").toLowerCase())) return false;
      if (q) {
        const id = String(c.id).toLowerCase();
        if (isHash) {
          // "#25" matches ID 25 exactly, not 250.
          if (id !== q) return false;
        } else {
          const name = (c.name || "").toLowerCase();
          const subject = (c.subject || "").toLowerCase();
          if (!(name.includes(q) || subject.includes(q) || id.includes(q))) return false;
        }
      }
      return true;
    });

    const ts = (c: Campaign) => {
      const d = c.sentDate || c.createdAt;
      const t = d ? Date.parse(d) : NaN;
      return isNaN(t) ? 0 : t;
    };
    const openRate = (c: Campaign) => {
      const g = c.statistics?.globalStats;
      const del = g?.delivered || 0;
      return del > 0 ? (g?.uniqueViews || 0) / del : -1;
    };
    const sorted = [...filtered];
    switch (sort) {
      case "oldest":
        sorted.sort((a, b) => ts(a) - ts(b));
        break;
      case "name":
        sorted.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
        break;
      case "open":
        sorted.sort((a, b) => openRate(b) - openRate(a));
        break;
      default: // newest
        sorted.sort((a, b) => ts(b) - ts(a));
    }
    return sorted;
  }, [campaigns, selectedStatus, query, sort]);

  const searchBox = (
    <View style={styles.controlsRow}>
      <View style={styles.searchBox}>
        <Feather name="search" size={18} color={colors.onSurfaceSecondary} />
        <TextInput
          testID="campaigns-search-input"
          style={styles.searchInput}
          placeholder="Search name or subject"
          placeholderTextColor={colors.onSurfaceTertiary}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {query.length > 0 ? (
          <Pressable onPress={() => setQuery("")} hitSlop={10} testID="campaigns-search-clear">
            <Ionicons name="close-circle" size={18} color={colors.onSurfaceTertiary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );

  // Filter row: status pill (left) + circular sort button (right).
  const statusSelector = (
    <View style={styles.filterRow}>
      <Pressable
        style={styles.statusBtn}
        onPress={() => setStatusOpen(true)}
        testID="campaigns-status-button"
        accessibilityRole="button"
        accessibilityLabel={`Status filter: ${selectedStatus.label}`}
      >
        <Text style={styles.statusBtnLabel} numberOfLines={1}>
          {`Status: ${selectedStatus.label}`}
        </Text>
        <Feather name="chevron-down" size={16} color={colors.onControl} />
      </Pressable>
      <Pressable
        style={styles.sortBtn}
        onPress={() => setSortOpen(true)}
        hitSlop={4}
        testID="campaigns-sort-button"
        accessibilityRole="button"
        accessibilityLabel={`Sort by ${SORTS.find((s) => s.key === sort)?.label}`}
      >
        <View style={styles.sortIcon}>
          <MaterialCommunityIcons name="arrow-up" size={16} color={colors.accent} />
          <MaterialCommunityIcons name="arrow-down" size={16} color={colors.accent} style={{ marginLeft: -6 }} />
        </View>
      </Pressable>
    </View>
  );

  const summaryCard = (
    <View style={styles.summary} testID="campaigns-summary">
      <Text style={styles.summaryEyebrow}>TOTAL SENT · ALL CAMPAIGNS</Text>
      <Text style={styles.summaryFigure}>{nf(totalSent)}</Text>
      <View style={styles.summaryDivider} />
      <View style={styles.summaryStats}>
        <SummaryStat label="Campaigns" value={nf(campaigns.length)} />
        <SummaryStat label="Avg open rate" value={pct2(totalViews, totalDelivered)} />
        <SummaryStat label="Avg click rate" value={pct2(totalClicks, totalDelivered)} />
      </View>
    </View>
  );

  const filtering = statusKey !== "all" || query.trim().length > 0;
  const hideHeading = filtering && visibleCampaigns.length === 0;

  // Fixed header: title + search + filter row stay in place; the list scrolls under it.
  const fixedHeader = (
    <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]} testID="campaigns-fixed-header">
      <Text style={styles.title} accessibilityRole="header">
        Campaigns
      </Text>
      {searchBox}
      {statusSelector}
    </View>
  );

  const listHeader = (
    <View>
      {summaryCard}
      {hideHeading ? null : <Text style={styles.sectionTitle}>Recent campaigns</Text>}
    </View>
  );

  const renderItem = ({ item }: { item: Campaign }) => {
    const g = item.statistics?.globalStats || {};
    const isSent = (g.sent || 0) > 0;
    const metaLine = campaignMetaLine(item);
    return (
      <Pressable
        testID={`campaign-card-${item.id}`}
        onPress={() => router.push(`/campaign/${item.id}`)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      >
        <Card style={styles.campaignCard}>
          {/* Status pill — top of card */}
          <StatusBadge status={item.status} />
          {/* Name — up to 2 lines */}
          <Text style={styles.campaignName} numberOfLines={2}>
            {item.name}
          </Text>
          {/* Muted ID + status-relative date line */}
          <Text style={styles.campaignMeta} numberOfLines={1}>
            {`#${item.id} \u2022 ${metaLine}`}
          </Text>
          {/* Divider + 3 KPI micro-stats */}
          <View style={styles.miniStats}>
            <MiniStat label="Delivered" value={nf(g.delivered)} />
            <View style={styles.miniDivider} />
            <MiniStat
              label="Open rate"
              value={pct2(g.uniqueViews, g.delivered)}
              rate={isSent ? rate01(g.uniqueViews, g.delivered) : undefined}
            />
            <View style={styles.miniDivider} />
            <MiniStat
              label="Click rate"
              value={pct2(g.uniqueClicks, g.delivered)}
              rate={isSent ? rate01(g.uniqueClicks, g.delivered) : undefined}
            />
          </View>
        </Card>
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      {fixedHeader}
      {loading ? (
        <View style={{ flex: 1, paddingHorizontal: spacing.lg }}>
          <Skeleton style={{ height: 118, borderRadius: radius.lg, marginBottom: spacing.md }} />
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ height: 120, borderRadius: radius.md, marginTop: spacing.md }} />
          ))}
        </View>
      ) : error ? (
        <View style={{ flex: 1, paddingHorizontal: spacing.lg }}>
          <StateView
            icon="cloud-offline-outline"
            title="Couldn't load campaigns"
            message={error}
            actionLabel="Retry"
            onAction={load}
            testID="campaigns-error"
          />
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          testID="campaigns-list"
          data={visibleCampaigns}
          extraData={sort}
          keyExtractor={(c: Campaign) => String(c.id)}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            <View style={{ paddingTop: spacing.lg }}>
              {filtering ? (
                <EmptyState
                  illustration="noResults"
                  title="We couldn't find what you're looking for."
                  description="Try different keyword"
                  actionLabel="Clear keyword"
                  onAction={() => {
                    setQuery("");
                    setStatusKey("all");
                  }}
                  testID="campaigns-empty-filtered"
                />
              ) : (
                <EmptyState
                  title="No campaigns yet"
                  description="Create a campaign in Brevo to see its report here."
                  testID="campaigns-empty"
                />
              )}
            </View>
          }
          contentContainerStyle={{
            paddingHorizontal: spacing.lg,
            paddingBottom: tabBarHeight + spacing.lg,
          }}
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

      <Modal visible={sortOpen} transparent animationType="fade" onRequestClose={() => setSortOpen(false)}>
        <Pressable style={styles.sortBackdrop} onPress={() => setSortOpen(false)}>
          <Pressable style={[styles.sortSheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={() => {}}>
            <Text style={styles.sortTitle}>Sort by</Text>
            {SORTS.map((s) => (
              <Pressable
                key={s.key}
                style={styles.sortOption}
                onPress={() => {
                  setSort(s.key);
                  setSortOpen(false);
                }}
                testID={`sort-option-${s.key}`}
              >
                <Text style={[styles.sortOptionText, sort === s.key && styles.sortOptionActive]}>{s.label}</Text>
                {sort === s.key ? <Ionicons name="checkmark" size={18} color={colors.brandPrimary} /> : null}
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={statusOpen} transparent animationType="fade" onRequestClose={() => setStatusOpen(false)}>
        <Pressable style={styles.statusBackdrop} onPress={() => setStatusOpen(false)}>
          <Pressable
            style={[styles.statusSheet, { paddingBottom: 34 + insets.bottom }]}
            onPress={() => {}}
            testID="campaigns-status-sheet"
          >
            <View style={styles.handle} />
            <View style={styles.statusHead}>
              <Text style={styles.statusTitle}>Campaign status</Text>
              <Pressable
                style={styles.statusClose}
                onPress={() => setStatusOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close"
                testID="campaigns-status-close"
              >
                <Feather name="x" size={24} color={colors.ink} />
              </Pressable>
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Campaign status">
              {STATUS_OPTS.map((o) => {
                const active = statusKey === o.key;
                return (
                  <Pressable
                    key={o.key}
                    style={styles.statusOption}
                    onPress={() => {
                      setStatusKey(o.key);
                      setStatusOpen(false);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    aria-checked={active}
                    accessibilityLabel={`${o.label}, ${statusCount(o)}`}
                    testID={`status-option-${o.key}`}
                  >
                    <View style={styles.radio}>{active ? <View style={styles.radioDot} /> : null}</View>
                    <Text style={styles.statusOptLabel}>{o.label}</Text>
                    <Text style={styles.statusOptCount}>{statusCount(o)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryStat}>
      <Text style={styles.summaryStatValue}>{value}</Text>
      <Text style={styles.summaryStatLabel}>{label}</Text>
    </View>
  );
}

function MiniStat({ label, value, rate }: { label: string; value: string; rate?: number }) {
  const fill =
    rate === undefined || rate <= 0 ? null : rate < 1 ? { width: 2 as const } : { width: `${Math.min(rate, 100)}%` as const };
  return (
    <View style={styles.miniStat}>
      <Text style={styles.miniValue}>{value}</Text>
      <Text style={styles.miniLabel}>{label}</Text>
      {rate !== undefined ? (
        <View style={styles.miniBarTrack}>
          {fill ? <View style={[styles.miniBarFill, fill]} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  sectionTitle: {
    fontSize: font.lg,
    fontWeight: "700",
    color: colors.onSurface,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  // --- Fixed header ---
  header: { backgroundColor: colors.surface, paddingHorizontal: 16, paddingBottom: spacing.md, zIndex: 1 },
  title: { fontSize: 32, fontFamily: fonts.bold, color: colors.onSurface, letterSpacing: -0.64, marginBottom: spacing.md },
  // --- Search (full width) ---
  controlsRow: { flexDirection: "row", alignItems: "center" },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.onSurface, paddingVertical: 0 },
  // --- Filter row: status pill + circular sort ---
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 12,
  },
  sortIcon: { flexDirection: "row", alignItems: "center" },
  sortBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderControl,
  },
  sortBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sortSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  sortTitle: { fontSize: font.sm, fontWeight: "700", color: colors.onSurfaceTertiary, letterSpacing: 0.5, marginBottom: spacing.sm },
  sortOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  sortOptionText: { fontSize: font.lg, color: colors.onSurface },
  sortOptionActive: { fontWeight: "700", color: colors.brandPrimary },
  // --- Status selector pill ---
  statusBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderControl,
    backgroundColor: colors.surface,
    flexShrink: 1,
  },
  statusBtnLabel: { fontSize: 14, fontFamily: fonts.medium, color: colors.onControl },
  // --- Status sheet ---
  statusBackdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: "flex-end" },
  statusSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  handle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderControl,
    marginTop: spacing.sm,
  },
  statusHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 24, paddingRight: spacing.sm },
  statusTitle: { fontSize: 16, fontFamily: fonts.semibold, color: colors.onSurfaceSecondary },
  statusClose: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  statusOption: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48, paddingHorizontal: 24 },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  statusOptLabel: { flex: 1, fontSize: 17, color: colors.ink },
  statusOptCount: { fontSize: 16, fontFamily: fonts.semibold, color: colors.onSurfaceSecondary, fontVariant: ["tabular-nums"] },
  // --- Summary card (Brevo mint) ---
  summary: {
    backgroundColor: colors.mint,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  summaryEyebrow: {
    fontSize: font.sm,
    fontWeight: "700",
    letterSpacing: 0.8,
    color: colors.successText,
  },
  summaryFigure: {
    fontSize: font.display,
    fontWeight: "800",
    color: colors.onSurface,
    letterSpacing: -0.5,
    marginTop: 2,
  },
  summaryDivider: {
    height: 1,
    backgroundColor: "rgba(27,27,27,0.12)",
    marginVertical: spacing.md,
  },
  summaryStats: { flexDirection: "row" },
  summaryStat: { flex: 1 },
  summaryStatValue: { fontSize: font.lg, fontWeight: "800", color: colors.onSurface },
  summaryStatLabel: { fontSize: font.sm, color: colors.onSurfaceSecondary, marginTop: 2, fontWeight: "600" },
  // --- Campaign card ---
  campaignCard: { marginBottom: spacing.md },
  // name sits below the status pill, can wrap to 2 lines
  campaignName: { fontSize: font.lg, fontWeight: "700", color: colors.onSurface, marginTop: spacing.sm },
  // muted "#id • Sent on …" line
  campaignMeta: { fontSize: font.sm, color: colors.onSurfaceTertiary, marginTop: spacing.xs },
  miniStats: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  miniStat: { flex: 1, alignItems: "center" },
  miniValue: { fontSize: font.lg, fontWeight: "800", color: colors.onSurface },
  miniLabel: { fontSize: font.sm, color: colors.onSurfaceTertiary, marginTop: 2 },
  miniDivider: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: colors.border },
  miniBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceSecondary,
    width: "70%",
    marginTop: 6,
    overflow: "hidden",
  },
  miniBarFill: { height: 4, borderRadius: 2, backgroundColor: BAR_GREEN },
});
