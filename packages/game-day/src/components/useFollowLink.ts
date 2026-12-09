"use client";

import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "~/screen-model";
import { followFromLink, type DeepLink } from "~/share/deeplink";

export function useFollowLink(
  link: DeepLink | null,
  snapshot: Snapshot,
  localFollowsLoaded: boolean,
  changeLocalFollow: (key: string, following: boolean) => void,
) {
  const [notice, setNotice] = useState<{ key: string; message: string } | null>(null);
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || !localFollowsLoaded || !link || (link.kind !== "team" && link.kind !== "league") || snapshot.region === "blocked") return;
    const key = link.kind === "team" ? link.slug : link.name;
    if (snapshot.follows.includes(key)) {
      applied.current = true;
      return;
    }
    const followed = followFromLink(snapshot, link);
    if (!followed) return;
    applied.current = true;
    changeLocalFollow(key, true);
    setNotice({ key, message: followed.toast });
  }, [link, snapshot, localFollowsLoaded, changeLocalFollow]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(timeout);
  }, [notice]);

  return notice && {
    message: notice.message,
    undo: () => {
      changeLocalFollow(notice.key, false);
      setNotice(null);
    },
  };
}
