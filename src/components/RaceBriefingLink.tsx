import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ClipboardList } from "lucide-react";
import { Button } from "./ui/Button";
import { RaceBriefingSheet } from "../modals/RaceBriefingSheet";
import { raceBriefing, type BriefingInput } from "../utils/raceBriefing";

type Props = Omit<BriefingInput, "today"> & {
  today: string;
  // `row`: a full-width action on the race page; `link`: a quiet inline action on Home.
  variant?: "row" | "link";
};

// The caller owns the premium gate (docs/monetization.md); outside race week this renders nothing.
export function RaceBriefingLink({ variant = "row", ...input }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const briefing = raceBriefing(input);
  if (!briefing) return null;
  return (
    <>
      <Button variant={variant === "row" ? "secondary" : "ghost"} size={variant === "row" ? "md" : "sm"} fullWidth={variant === "row"}
        onClick={() => setOpen(true)}>
        <ClipboardList size={15}/>{t("races.briefing.action")}
      </Button>
      {open && <RaceBriefingSheet briefing={briefing} onClose={() => setOpen(false)}/>}
    </>
  );
}
