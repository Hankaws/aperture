import { createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { LocalUserData } from "@/lib/auth/local-user-data";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // A sign-out's page can write its data back as it leaves: finish the wipe before anything reads it.
  LocalUserData.settlePending(LocalUserData.browser());
  return createRouter({ routeTree, defaultErrorComponent: AppErrorComponent });
}
