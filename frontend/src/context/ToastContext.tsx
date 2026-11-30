import React, { createContext, useContext, useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View, Animated, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import { colors, spacing, fonts, shadow } from "@/src/theme";

type ToastType = "success" | "error" | "info" | "warning";
// setBottomOffset: lift the toast above a screen's sticky bottom bar (0 = default).
type Ctx = { show: (message: string, type?: ToastType) => void; setBottomOffset: (px: number) => void };

const ToastContext = createContext<Ctx>({ show: () => {}, setBottomOffset: () => {} });

const TYPE_STYLES: Record<ToastType, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  success: { bg: colors.toastSuccessBg, fg: colors.onSurface, icon: "checkmark-circle-outline" },
  error: { bg: colors.errorBg, fg: colors.errorText, icon: "alert-circle" },
  info: { bg: colors.infoBg, fg: colors.infoText, icon: "information-circle" },
  warning: { bg: colors.warningBg, fg: colors.warningText, icon: "warning" },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState("");
  const [type, setType] = useState<ToastType>("info");
  const [visible, setVisible] = useState(false);
  const [bottomOffset, setBottomOffset] = useState(0);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setVisible(false);
    });
  }, [opacity]);

  const show = useCallback(
    (msg: string, t: ToastType = "info") => {
      setMessage(msg);
      setType(t);
      setVisible(true);
      if (timer.current) clearTimeout(timer.current);
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
      // Errors linger longer so they aren't missed.
      const duration = t === "error" ? 6000 : 4000;
      timer.current = setTimeout(hide, duration);
    },
    [opacity, hide]
  );

  const s = TYPE_STYLES[type];

  return (
    <ToastContext.Provider value={{ show, setBottomOffset }}>
      {children}
      {visible ? (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.wrap, { bottom: bottomOffset > 0 ? bottomOffset + spacing.sm : insets.bottom + spacing.lg, opacity }]}
        >
          <View pointerEvents="box-none" style={[styles.toast, { backgroundColor: s.bg }]} testID="app-toast">
            <Ionicons name={s.icon} size={20} color={type === "success" ? colors.toastSuccessIcon : s.fg} />
            <Text style={[styles.text, { color: s.fg }]} numberOfLines={3}>
              {message}
            </Text>
            <Pressable onPress={hide} style={styles.close} accessibilityRole="button" accessibilityLabel="Dismiss" testID="toast-close">
              <Feather name="x" size={18} color={s.fg} />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    zIndex: 9999,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 52,
    paddingVertical: 4,
    paddingLeft: spacing.lg,
    paddingRight: 4,
    borderRadius: 8,
    width: "100%",
    maxWidth: 480,
    ...shadow.card,
  },
  text: { flex: 1, fontSize: 15, fontFamily: fonts.medium },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
