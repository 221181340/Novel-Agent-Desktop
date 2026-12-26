/** Shared by initial paint and theme changes, including native non-Windows controls. */
export function windowChrome(dark: boolean) {
  return {
    backgroundColor: dark ? "#121211" : "#f3f2ee",
    overlay: { color: "#00000000", symbolColor: dark ? "#f5f0e8" : "#1f1d1a", height: 44 },
  };
}
