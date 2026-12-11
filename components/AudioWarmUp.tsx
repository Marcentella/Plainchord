"use client";

import { useEffect } from "react";
import { warmUpAudio } from "@/lib/useAudioPlayback";

/** Gets the guitar ready in the background once the first page has settled (lib/useAudioPlayback.ts). */
export default function AudioWarmUp() {
  useEffect(() => {
    // Safari has no requestIdleCallback; a few seconds after load is close enough.
    if ("requestIdleCallback" in window) {
      const id = requestIdleCallback(warmUpAudio, { timeout: 5000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warmUpAudio, 3000);
    return () => clearTimeout(id);
  }, []);
  return null;
}
