import { createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { LocalUserData } from "@/lib/auth/local-user-data";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const stores = LocalUserData.browser();
  // A sign-out's page can write its data back as it leaves: finish the wipe before anything reads it.
  LocalUserData.settlePending(stores);
  // A locked session can write its project back the same way: fold it into the vault, still hidden.
  LocalUserData.settleLock(stores);
  return createRouter({ routeTree, defaultErrorComponent: AppErrorComponent });
}
