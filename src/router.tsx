import { createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { LocalUserData } from "@/lib/auth/local-user-data";
import { nameWhatLeavingStops } from "@/lib/leaving";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // Before anything reads what this browser keeps: the last page may have written to it as it left.
  LocalUserData.open(LocalUserData.browser());
  if (typeof window !== "undefined") nameWhatLeavingStops(window);
  return createRouter({ routeTree, defaultErrorComponent: AppErrorComponent });
}
