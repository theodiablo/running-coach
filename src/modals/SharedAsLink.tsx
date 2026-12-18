import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as LinkIcon } from "lucide-react";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { ConfirmButtons } from "../components/ModalPrimitives";
import { cardUrl, cardWhen, listMyCards, removeCard } from "../share/shareLinkPublish";
import type { StoredCard } from "../share/shareLinkPublish";

// Run detail: the public pages made from this run's cards, each with Copy link and Remove (docs/share-link.md, "Stopping it").
// `version` bumps when the share sheet closes, so a card just made shows up.
export function SharedAsLink({ runId, version, showToast }: { runId: string; version: number; showToast?: (msg: string, type?: string) => void }) {
  const { t } = useTranslation();
  const [cards, setCards] = useState<StoredCard[]>([]);
  const [removing, setRemoving] = useState<StoredCard | null>(null);

  useEffect(() => {
    let alive = true;
    void listMyCards().then(all => { if (alive && all) setCards(all.filter(c => c.runId === runId)); });
    return () => { alive = false; };
  }, [runId, version]);

  const copy = useCallback(async (c: StoredCard) => {
    try {
      await navigator.clipboard.writeText(cardUrl(c.token));
      showToast?.(t("shareCard.linkCopied"));
    } catch {
      showToast?.(t("shareCard.linkCopyFailed"), "err");
    }
  }, [showToast, t]);

  const remove = async (c: StoredCard) => {
    setRemoving(null);
    if (await removeCard(c.token)) {
      setCards(list => list.filter(x => x.token !== c.token));
      showToast?.(t("shareCard.linked.removed"));
    } else showToast?.(t("shareCard.linked.removeFailed"), "err");
  };

  if (!cards.length) return null;
  return (
    <section aria-label={t("shareCard.linked.title")} className="bg-surface rounded-2xl p-4 space-y-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-fg-soft">
        <LinkIcon size={15} className="text-accent-fg" aria-hidden />{t("shareCard.linked.title")}
      </p>
      <ul className="space-y-2">
        {cards.map(c => (
          <li key={c.token} className="flex items-center gap-2">
            <span className="flex-1 min-w-0 text-sm text-fg-muted truncate">
              {t("shareCard.linked.meta", { style: t(`shareCard.styles.${c.style}`, { defaultValue: c.style }), date: cardWhen(c) })}
            </span>
            <Button variant="secondary" size="sm" onClick={() => void copy(c)}>{t("shareCard.copyLink")}</Button>
            <Button variant="outline" size="sm" onClick={() => setRemoving(c)}>{t("shareCard.linked.remove")}</Button>
          </li>
        ))}
      </ul>
      {removing && (
        <Modal onClose={() => setRemoving(null)} label={t("shareCard.linked.remove")} padding="lg">
          <p className="text-sm text-fg-soft leading-relaxed">{t("shareCard.linked.confirm")}</p>
          <ConfirmButtons onCancel={() => setRemoving(null)} onAccept={() => void remove(removing)}
            cancelLabel={t("shareCard.linked.keep")} acceptLabel={t("shareCard.linked.stop")} />
        </Modal>
      )}
    </section>
  );
}
