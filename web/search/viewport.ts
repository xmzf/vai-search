/** Whether the page has room for the rail beside the results; see the 1024px rule in the stylesheet. */
import { createStore, useStore } from "../store.ts";

const query = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1025px)") : undefined;

export const wide = createStore(query?.matches ?? false);

query?.addEventListener("change", (event) => wide.set(event.matches));

export const useWide = (): boolean => useStore(wide, Boolean);
