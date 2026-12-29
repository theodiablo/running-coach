// One JSON file per top-level key section (t("plan.…") lives in plan.json).
// Keep en/es/fr structurally identical — a key-parity test enforces it.
import common from "./common.json";
import nav from "./nav.json";
import dashboard from "./dashboard.json";
import plan from "./plan.json";
import styles from "./styles.json";
import races from "./races.json";
import coach from "./coach.json";
import tracker from "./tracker.json";
import log from "./log.json";
import progress from "./progress.json";
import badges from "./badges.json";
import settings from "./settings.json";
import onboarding from "./onboarding.json";
import login from "./login.json";
import app from "./app.json";
import authErrors from "./authErrors.json";
import routeFinder from "./routeFinder.json";
import premium from "./premium.json";
import liveShare from "./liveShare.json";
import bestEfforts from "./bestEfforts.json";
import reminders from "./reminders.json";
import feedback from "./feedback.json";
import celebration from "./celebration.json";
import stretch from "./stretch.json";
import raceDay from "./raceDay.json";
import whatsNext from "./whatsNext.json";
import shareCard from "./shareCard.json";
import groupInvite from "./groupInvite.json";
import cardPage from "./cardPage.json";
import runsWith from "./runsWith.json";
import unsubscribe from "./unsubscribe.json";
import widget from "./widget.json";

export default {
  common, nav, dashboard, plan, styles, races, coach, tracker,
  log, progress, badges, settings, onboarding, login, app, authErrors, routeFinder, premium, liveShare,
  bestEfforts, reminders, feedback, celebration, stretch, raceDay, whatsNext, shareCard, groupInvite, cardPage, runsWith, unsubscribe, widget,
};
