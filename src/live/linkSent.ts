// Whether the standing link has been handed to anyone (docs/live-sharing.md, "The switch and the link").
// Absent `settings.liveLinkSent` means unknown: it never opens the flow and never shows the tag.
export const LINK_SENT_EVENT = "rc-live-link-sent";

// Hosts of the link announce a transition; RunningCoach is the one writer of the synced flag.
export const emitLinkSent = (sent: boolean) => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<boolean>(LINK_SENT_EVENT, { detail: sent }));
};

export const linkSentPatch = (current: boolean | undefined, sent: boolean): { liveLinkSent: boolean } | null =>
  current === sent ? null : { liveLinkSent: sent };

type LinkFacts = { hasLink: boolean; linkSent: boolean | undefined };

// Unsent for certain: no link at all, or one made or replaced and not yet handed off.
const unsent = ({ hasLink, linkSent }: LinkFacts) => !hasLink || linkSent === false;

// Turning the switch on opens create-and-send only when the link has not been handed off.
export const shouldOpenShareFlow = (on: boolean, facts: LinkFacts) => on && unsent(facts);

export const showNotSentTag = (sharing: boolean, facts: LinkFacts) => sharing && unsent(facts);
