import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "../../components/ui/Card";
import { Loader } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { ConfirmButtons } from "../../components/ModalPrimitives";
import { cardUrl, cardWhen, listMyCards, removeAllCards, removeCard } from "../../share/shareLinkPublish";
import type { StoredCard } from "../../share/shareLinkPublish";

// Settings › Account › Shared run cards: every public card page the runner has made, each with a way to
// stop it, and all at once (docs/share-link.md, "Stopping it").
export function SharedCardsPage({ showToast, onCount }: { showToast?: ((msg: string, type?: string) => void) | undefined; onCount?: ((n: number) => void) | undefined }) {
  const { t } = useTranslation();
  // undefined = reading; null = the read failed (never shown as "nothing shared").
  const [cards, setCards] = useState<StoredCard[] | null | undefined>(undefined);
  const [removing, setRemoving] = useState<StoredCard | "all" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    void listMyCards().then(all => { if (alive) setCards(all); });
    return () => { alive = false; };
  }, [attempt]);

  const retry = () => { setCards(undefined); setAttempt(n => n + 1); };

  const apply = (next: StoredCard[]) => { setCards(next); onCount?.(next.length); };

  const confirm = async (what: StoredCard | "all") => {
    setRemoving(null);
    const ok = what === "all" ? await removeAllCards() : await removeCard(what.token);
    if (!ok) { showToast?.(t("shareCard.linked.removeFailed"), "err"); return; }
    apply(what === "all" || !cards ? [] : cards.filter(c => c.token !== what.token));
    showToast?.(t(what === "all" ? "settings.sharedCards.removedAll" : "shareCard.linked.removed"));
  };

  const copy = async (c: StoredCard) => {
    try {
      await navigator.clipboard.writeText(cardUrl(c.token));
      showToast?.(t("shareCard.linkCopied"));
    } catch {
      showToast?.(t("shareCard.linkCopyFailed"), "err");
    }
  };

  if (cards === undefined) {
    return <p role="status" className="flex items-center gap-2 text-sm text-fg-muted"><Loader size={14} className="animate-spin" aria-hidden />{t("settings.sharedCards.loading")}</p>;
  }
  if (cards === null) {
    return (
      <Card className="space-y-3">
        <p className="text-sm text-fg-subtle">{t("settings.sharedCards.loadError")}</p>
        <Button variant="secondary" onClick={retry}>{t("settings.publicName.retry")}</Button>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-subtle leading-relaxed">{t("settings.sharedCards.intro")}</p>
      {cards.length === 0 ? (
        <Card><p className="text-sm text-fg-muted">{t("settings.sharedCards.empty")}</p></Card>
      ) : (
        <>
          <ul className="space-y-1.5">
            {cards.map(c => (
              <li key={c.token} className="flex items-center gap-2 rounded-xl bg-surface px-3.5 py-2">
                <span className="flex-1 min-w-0 text-sm text-fg-soft truncate">
                  {t("shareCard.linked.meta", { style: t(`shareCard.styles.${c.style}`, { defaultValue: c.style }), date: cardWhen(c) })}
                </span>
                <Button variant="secondary" size="sm" onClick={() => void copy(c)}>{t("shareCard.copyLink")}</Button>
                <Button variant="outline" size="sm" onClick={() => setRemoving(c)}>{t("shareCard.linked.remove")}</Button>
              </li>
            ))}
          </ul>
          <Button variant="outline" fullWidth onClick={() => setRemoving("all")}>{t("settings.sharedCards.removeAll")}</Button>
        </>
      )}
      {removing && (
        <Modal onClose={() => setRemoving(null)} label={t(removing === "all" ? "settings.sharedCards.removeAll" : "shareCard.linked.remove")} padding="lg">
          <p className="text-sm text-fg-soft leading-relaxed">
            {removing === "all" ? t("settings.sharedCards.confirmAll", { count: cards.length }) : t("shareCard.linked.confirm")}
          </p>
          <ConfirmButtons onCancel={() => setRemoving(null)} onAccept={() => void confirm(removing)}
            cancelLabel={t("shareCard.linked.keep")} acceptLabel={t(removing === "all" ? "settings.sharedCards.removeAll" : "shareCard.linked.stop")} />
        </Modal>
      )}
    </div>
  );
}
