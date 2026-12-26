"use client";

import { createContext, useContext } from "react";

export const SettingsAuthorMode = createContext(false);

const chinese = (_english: string, translated: string) => translated;
const english = (original: string) => original;

export function useSettingsCopy() {
  return useContext(SettingsAuthorMode) ? chinese : english;
}
