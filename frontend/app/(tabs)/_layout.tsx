import React from "react";
import { Platform, StyleSheet, View, Text, ActivityIndicator, ColorValue } from "react-native";
import { Tabs, Redirect } from "expo-router";
import { BlurView } from "expo-blur";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts } from "@/src/theme";
import { useBrevo } from "@/src/context/BrevoContext";

export default function TabsLayout() {
  const { token, loading, isDemo } = useBrevo();
  const insets = useSafeAreaInsets();
  // Wait for the persisted session to load before mounting the tab screens.
  // Otherwise each screen's first focus-load runs with an empty token, exits
  // early, and never refetches when the token arrives (blank list on reload).
  if (loading) {
    return (
      <View style={[styles.root, styles.center]}>
        <ActivityIndicator size="large" color={colors.brandPrimary} />
      </View>
    );
  }
  if (!token) return <Redirect href="/login" />;

  return (
    <View style={styles.root}>
    <Tabs
      initialRouteName="campaigns"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.onSurfaceSecondary,
        tabBarShowLabel: true,
        tabBarLabelPosition: "below-icon",
        tabBarStyle: {
          position: "absolute",
          height: 64 + (insets.bottom > 0 ? insets.bottom : 8),
          paddingTop: 6,
          paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
          borderTopWidth: 1,
          borderTopColor: colors.borderTabBar,
          backgroundColor: Platform.OS === "ios" ? "rgba(255,255,255,0.85)" : colors.surface,
          elevation: 0,
        },
        tabBarLabelStyle: { fontSize: 11, marginTop: 2 },
        tabBarBackground: () =>
          Platform.OS === "ios" ? (
            <BlurView intensity={80} tint="light" style={StyleSheet.absoluteFill} />
          ) : null,
      }}
    >
      <Tabs.Screen
        name="campaigns"
        options={{
          title: "Campaigns",
          tabBarIcon: ({ color }) => <Feather name="send" color={color} size={26} />,
          tabBarLabel: ({ focused, color }) => <TabLabel text="Campaigns" focused={focused} color={color} />,
        }}
      />
      <Tabs.Screen
        name="contacts"
        options={{
          title: "Contacts",
          tabBarIcon: ({ color }) => <Feather name="users" color={color} size={26} />,
          tabBarLabel: ({ focused, color }) => <TabLabel text="Contacts" focused={focused} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Settings",
          tabBarIcon: ({ color }) => <Feather name="settings" color={color} size={26} />,
          tabBarLabel: ({ focused, color }) => <TabLabel text="Settings" focused={focused} color={color} />,
        }}
      />
    </Tabs>
      {isDemo ? (
        <View
          pointerEvents="none"
          style={[styles.demoPill, { bottom: 64 + (insets.bottom > 0 ? insets.bottom : 8) + 10 }]}
          testID="demo-data-pill"
        >
          <View style={styles.demoDot} />
          <Text style={styles.demoText}>Demo data</Text>
        </View>
      ) : null}
    </View>
  );
}

// Active: semibold accent; inactive: medium grey (colour comes from the tint props).
function TabLabel({ text, focused, color }: { text: string; focused: boolean; color: ColorValue }) {
  return (
    <Text style={[styles.tabLabel, { color, fontFamily: focused ? fonts.semibold : fonts.medium }]} numberOfLines={1}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  tabLabel: { fontSize: 11, marginTop: 2 },
  center: { alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  demoPill: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.onSurface,
  },
  demoDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.warning },
  demoText: { color: colors.surface, fontSize: 12, fontWeight: "700" },
});
