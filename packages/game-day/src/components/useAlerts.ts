"use client";

/** Glue for alerts: loads the Trader's settings, saves edits, checks each Snapshot and shows what fired. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AlertMemory, type AlertPrefs, alertTargets, evaluateAlerts, type Notice, NO_ALERTS, type OpenTarget, openFromSearch } from "~/alerts/alerts";
import type { AccountClient } from "~/auth/account-client";
import type { Snapshot } from "~/screen-model/types";
import type { NotifyPermission } from "./AlertSettings";

const memoryKey = (wallet: string) => `fs:alerts-memory:${wallet}`;
const permissionNow = (): NotifyPermission => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

export function useAlerts(p: { client: AccountClient | null; wallet: string | undefined; snapshot: Snapshot; say: (t: string) => void; onOpen: (t: OpenTarget) => void }) {
  const { client, wallet, snapshot, say, onOpen } = p;
  const [prefs, setPrefs] = useState<AlertPrefs>(NO_ALERTS);
  const [permission, setPermission] = useState<NotifyPermission>("default");
  const memory = useRef<AlertMemory>({});
  const loaded = useRef(false);
  useEffect(() => setPermission(permissionNow()), []);

  useEffect(() => {
    loaded.current = false;
    setPrefs(NO_ALERTS);
    if (!client || !wallet) return;
    memory.current = JSON.parse(window.localStorage.getItem(memoryKey(wallet)) ?? "{}") as AlertMemory;
    void client
      .alerts()
      .then(a => {
        setPrefs(a);
        loaded.current = true;
      })
      .catch(() => {}); // stay off if the settings can't be read
  }, [client, wallet]);

  const change = useCallback(
    (next: AlertPrefs) => {
      const before = prefs;
      setPrefs(next);
      void client?.setAlerts(next).catch(() => {
        setPrefs(before);
        say("Couldn't save your alerts. Try again.");
      });
    },
    [client, prefs, say],
  );

  const allow = useCallback(() => {
    if (typeof Notification === "undefined") return;
    void Notification.requestPermission().then(r => setPermission(r));
  }, []);

  useEffect(() => {
    if (!wallet || !loaded.current) return;
    const r = evaluateAlerts(prefs, snapshot, memory.current);
    memory.current = r.memory;
    window.localStorage.setItem(memoryKey(wallet), JSON.stringify(r.memory));
    for (const n of r.notices) show(n, say, onOpen);
  }, [snapshot, prefs, wallet, say, onOpen]);

  const targets = useMemo(() => alertTargets(snapshot), [snapshot]);
  return { prefs, change, permission, allow, targets };
}

function show(n: Notice, say: (t: string) => void, onOpen: (t: OpenTarget) => void) {
  say(n.title);
  if (permissionNow() !== "granted") return;
  const note = new Notification(n.title, { body: n.body, tag: n.key });
  note.onclick = () => {
    window.focus();
    const t = openFromSearch(n.href.slice(n.href.indexOf("?")));
    if (t) onOpen(t);
    note.close();
  };
}
