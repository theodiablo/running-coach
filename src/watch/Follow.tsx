// Following a runner from the public watch page: the name prompt, and the one
// control the single-runner page shows. Nothing is stored until the visitor
// confirms (src/live/followList.ts).

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, UserPlus, Users, X } from "lucide-react";
import { useBackdropClose } from "../hooks/useBackdropClose";
import { useDismissable } from "../hooks/useDismissable";
import { FOLLOW_MAX, FOLLOW_NAME_MAX, followRunner, sameNameAs, type FollowedRunner } from "../live/followList";
import { useFollows } from "./useFollows";
import { WATCH_LIST_PATH } from "../live/shareLink";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { INPUT_CLS } from "../constants";

export function FollowSheet(
  { token, list, onDone, onClose }:
  { token: string; list: FollowedRunner[]; onDone: (list: FollowedRunner[]) => void; onClose: () => void },
) {
  const { t } = useTranslation();
  useDismissable(true, onClose);
  const backdrop = useBackdropClose(onClose);
  const [name, setName] = useState("");
  const [replace, setReplace] = useState<FollowedRunner | null>(null);
  const [full, setFull] = useState(false);

  const commit = (replaces: string | null) => {
    const out = followRunner(token, name, replaces);
    if (out.ok) onDone(out.list);
    else setFull(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A runner who replaced their link sends a new one, which looks exactly like
    // someone new: only the viewer can say it's the same person.
    const same = sameNameAs(list, token, name);
    if (same && !replace) { setReplace(same); return; }
    commit(null);
  };

  return (
    <div className="fixed inset-0 z-[2000] flex items-end md:items-center justify-center bg-scrim/70 animate-overlay-fade"
      {...backdrop}>
      <section role="dialog" aria-modal="true" aria-labelledby="follow-title"
        onClick={e => e.stopPropagation()}
        className="w-full md:max-w-md max-h-full overflow-y-auto bg-navy border-t md:border border-line
          rounded-t-3xl md:rounded-3xl px-5 pt-2.5 md:pt-5 flex flex-col gap-4 animate-scale-in"
        style={{ paddingBottom: "calc(1.5rem + var(--safe-bottom))" }}>
        <div className="md:hidden self-center w-10 h-1 rounded-full bg-raised" aria-hidden />
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <h2 id="follow-title" className="text-xl font-extrabold">{t("liveShare.public.follow.title")}</h2>
            <p className="mt-1 text-sm text-fg-muted leading-snug">{t("liveShare.public.follow.body", { max: FOLLOW_MAX })}</p>
          </div>
          {/* oxlint-disable-next-line local/no-raw-button -- 44px round close on the watch page */}
          <button onClick={onClose} aria-label={t("liveShare.public.close")}
            className="shrink-0 grid place-items-center w-11 h-11 rounded-full bg-surface text-fg-muted hover:text-fg-soft">
            <X size={18} />
          </button>
        </div>
        {replace ? (
          <div className="space-y-3">
            <p className="text-sm text-fg-soft">{t("liveShare.public.follow.replaceQ", { name: replace.name })}</p>
            <div className="grid gap-2">
              <Button fullWidth onClick={() => commit(replace.token)} autoFocus>
                {t("liveShare.public.follow.replaceYes")}
              </Button>
              <Button variant="secondary" fullWidth onClick={() => commit(null)}>
                {t("liveShare.public.follow.replaceNo")}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field id="follow-name" label={t("liveShare.public.follow.nameLabel")}>
              <input id="follow-name" value={name} onChange={e => setName(e.target.value)} maxLength={FOLLOW_NAME_MAX}
                autoFocus autoComplete="off" placeholder={t("liveShare.public.follow.namePlaceholder")} className={INPUT_CLS} />
            </Field>
            <Button type="submit" fullWidth>{t("liveShare.public.follow.confirm")}</Button>
          </form>
        )}
        {full && <p role="alert" className="text-xs text-warn-fg-pale">{t("liveShare.public.follow.full", { max: FOLLOW_MAX })}</p>}
        <p className="text-xs text-fg-faint leading-snug">{t("liveShare.public.follow.savedHere")}</p>
      </section>
    </div>
  );
}

// The single-runner page's way into the list. `large` in the idle card, where a
// link shared ahead of a race is most likely being opened.
export function FollowControl({ token, large = false, label }: { token: string; large?: boolean; label?: string }) {
  const { t } = useTranslation();
  const [list, setList] = useFollows();
  const [open, setOpen] = useState(false);
  const followed = list.some(r => r.token === token);
  const pill = "shrink-0 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-sm font-bold";
  const big = "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold";

  if (followed) {
    return (
      <a href={WATCH_LIST_PATH}
        className={(large ? big : pill) + " text-ok-fg bg-ok/10 border border-ok/40"}>
        <Check size={large ? 16 : 14} aria-hidden />
        {large ? t("liveShare.public.follow.seeAll", { count: list.length }) : t("liveShare.public.follow.following")}
      </a>
    );
  }
  return (
    <>
      <span className={large ? "flex flex-col items-center gap-2" : "contents"}>
        {large ? (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <UserPlus size={16} aria-hidden />{label ?? t("liveShare.public.follow.cta")}
          </Button>
        ) : (
          // oxlint-disable-next-line local/no-raw-button -- watch page header pill
          <button type="button" onClick={() => setOpen(true)}
            className={pill + " text-fg-soft border border-line-strong hover:border-line-hover"}>
            <UserPlus size={14} aria-hidden />{label ?? t("liveShare.public.follow.cta")}
          </button>
        )}
        {large && list.length > 0 && (
          <a href={WATCH_LIST_PATH} className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg-soft">
            <Users size={13} aria-hidden />{t("liveShare.public.follow.seeAll", { count: list.length })}
          </a>
        )}
      </span>
      {open && <FollowSheet token={token} list={list}
        onDone={next => { setList(next); setOpen(false); }} onClose={() => setOpen(false)} />}
    </>
  );
}
